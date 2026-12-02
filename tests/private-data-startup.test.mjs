import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";
import { runPrivateDataStartup, PRIVATE_DATA_STATE_FILE, PRIVATE_DATA_LIMITS } from "../scripts/private-data-startup.mjs";
import { persistentConfig, startRailway } from "../scripts/start-railway.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const models = Object.keys(JSON.parse(readFileSync(join(root, "src/lib/private-fields.json"), "utf8"))).filter(model => model !== "SubmissionReceipt");
const fieldCounts = (count = 2) => Object.fromEntries(models.map((model, index) => [model, index === 0 ? count : 0]));
const report = (count = 2) => ({ applied: false, sanitized: false, fields: fieldCounts(count), backup: null });
const roomy = () => 4n * 1024n * 1024n * 1024n;

function fixture(t) {
  const mount = mkdtempSync(join(tmpdir(), "deraak-startup-maintenance-"));
  t.after(() => rmSync(mount, { recursive: true, force: true }));
  const databasePath = join(mount, "deraak.db");
  writeFileSync(databasePath, Buffer.alloc(64 * 1024, 1), { mode: 0o600 });
  const env = {
    RAILWAY_VOLUME_MOUNT_PATH: mount, DATABASE_URL: `file:${databasePath}`,
    EVIDENCE_ENCRYPTION_KEY: randomBytes(32).toString("hex"), EVIDENCE_ENCRYPTION_KEY_VERSION: "1",
  };
  const logs = [];
  return { mount, databasePath, env, logs, statePath: join(mount, PRIVATE_DATA_STATE_FILE),
    options: { env, expectedMount: mount, availableBytes: roomy, log: entry => logs.push(entry) } };
}

function completedBackup(options, count = 2) {
  mkdirSync(options.backupDir, { recursive: true, mode: 0o700 });
  const backup = join(options.backupDir, `deraak-before-fields-${Date.now()}-${randomBytes(6).toString("hex")}.enc`);
  writeFileSync(backup, "synthetic encrypted backup fixture", { mode: 0o600 });
  return { applied: true, sanitized: true, fields: fieldCounts(count), backup };
}

test("default off neither queries nor mutates an ordinary database", async t => {
  const f = fixture(t);
  const before = readFileSync(f.databasePath);
  let calls = 0;
  const result = await runPrivateDataStartup({ ...f.options,
    backfill: async () => { calls++; throw new Error("must not query"); },
    availableBytes: () => { throw new Error("must not inspect disk"); },
  });
  assert.equal(result.status, "off");
  assert.equal(calls, 0);
  assert.deepEqual(readFileSync(f.databasePath), before);
  assert.deepEqual(readdirSync(f.mount), ["deraak.db"]);
  assert.equal(f.logs.length, 0);
  assert.deepEqual(await runPrivateDataStartup({ env: {} }), { status: "off" });
});

test("report logs field counts and actual disk sizes without a marker, key, or backup", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "report";
  delete f.env.EVIDENCE_ENCRYPTION_KEY;
  writeFileSync(f.databasePath + "-wal", Buffer.alloc(8 * 1024));
  const before = readFileSync(f.databasePath);
  const result = await runPrivateDataStartup({ ...f.options, backfill: async options => {
    assert.equal(options.apply, false);
    assert.equal(options.backupDir, undefined);
    return report();
  } });
  assert.equal(result.status, "reported");
  assert.equal(result.report.totalFields, 2);
  assert.equal(result.report.databaseBytes, String(64 * 1024));
  assert.equal(result.report.journalBytes, String(8 * 1024));
  assert.equal(result.report.availableBytes, String(roomy()));
  assert.equal(result.report.requiredFreeBytes, String(6n * 72n * 1024n + 2n * 1024n + 64n * 1024n * 1024n));
  assert.equal(result.report.eligible, true);
  assert.deepEqual(readFileSync(f.databasePath), before);
  assert.equal(existsSync(f.statePath), false);
  assert.equal(existsSync(join(f.mount, "private-backups")), false);
});

test("successful apply publishes a private durable marker and never backs up again", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  let applies = 0;
  const originalKey = f.env.EVIDENCE_ENCRYPTION_KEY;
  const backfill = async options => {
    assert.equal(options.env.EVIDENCE_ENCRYPTION_KEY, originalKey);
    if (!options.apply) return report();
    applies++;
    assert.equal(options.offline, true);
    assert.equal(options.backupDir, join(f.mount, "private-backups"));
    assert.equal(JSON.parse(readFileSync(f.statePath)).status, "running");
    assert.equal(statSync(f.statePath).mode & 0o777, 0o600);
    return completedBackup(options);
  };
  assert.equal((await runPrivateDataStartup({ ...f.options, backfill })).status, "succeeded");
  const saved = readFileSync(f.statePath);
  assert.equal(JSON.parse(saved).status, "succeeded");
  assert.equal(statSync(f.statePath).mode & 0o777, 0o600);
  assert.equal((await runPrivateDataStartup({ ...f.options, backfill })).status, "already-succeeded");
  assert.equal(applies, 1);
  assert.equal(readdirSync(join(f.mount, "private-backups")).length, 1);
  assert.deepEqual(readFileSync(f.statePath), saved);
  assert.equal(JSON.stringify(f.logs).includes(originalKey), false);
  assert.equal(readdirSync(f.mount).some(name => name.endsWith(".tmp")), false);
});

test("failed cleanup retains its marker and backup and refuses every automatic restart", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  let applies = 0;
  const backfill = async options => {
    if (!options.apply) return report();
    applies++;
    const completed = completedBackup(options);
    const error = new Error("SYNTHETIC_PRIVATE_CAUSE_MUST_NOT_BE_LOGGED");
    Object.assign(error, { phase: "SQLite compaction", fieldsCommitted: true, backup: completed.backup });
    throw error;
  };
  await assert.rejects(runPrivateDataStartup({ ...f.options, backfill }), /startup is blocked/);
  const state = JSON.parse(readFileSync(f.statePath));
  assert.equal(state.status, "failed");
  assert.equal(state.fieldsCommitted, true);
  assert.equal(state.phase, "SQLite compaction");
  for (const mode of ["apply", "report", "off"]) {
    f.env.PRIVATE_FIELDS_MAINTENANCE = mode;
    await assert.rejects(runPrivateDataStartup({ ...f.options, backfill }), /previous run failed or was interrupted/);
  }
  assert.equal(applies, 1);
  assert.equal(readdirSync(join(f.mount, "private-backups")).length, 1);
  assert.equal(JSON.stringify(f.logs).includes("SYNTHETIC_PRIVATE_CAUSE"), false);
});

test("an actual process interruption leaves a running claim that cannot create another backup", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  const moduleUrl = pathToFileURL(join(root, "scripts/private-data-startup.mjs")).href;
  const script = `import { runPrivateDataStartup } from ${JSON.stringify(moduleUrl)};
    await runPrivateDataStartup({ env: process.env, expectedMount: process.env.RAILWAY_VOLUME_MOUNT_PATH,
      availableBytes: () => 4294967296n, log: () => {},
      backfill: async options => { if (options.apply) process.exit(23); return ${JSON.stringify(report())}; }
    });`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, ...f.env }, encoding: "utf8", timeout: 5_000,
  });
  assert.equal(child.status, 23, child.stderr);
  assert.equal(JSON.parse(readFileSync(f.statePath)).status, "running");
  let calls = 0;
  await assert.rejects(runPrivateDataStartup({ ...f.options, backfill: async () => { calls++; return report(); } }), /interrupted/);
  assert.equal(calls, 0);
  assert.equal(existsSync(join(f.mount, "private-backups")), false);
});

test("only one concurrent startup can claim an apply run", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  let applies = 0;
  const backfill = async options => {
    if (!options.apply) return report();
    applies++;
    await new Promise(resolveDone => setTimeout(resolveDone, 10));
    return completedBackup(options);
  };
  const outcomes = await Promise.allSettled([
    runPrivateDataStartup({ ...f.options, backfill }),
    runPrivateDataStartup({ ...f.options, backfill }),
  ]);
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(outcome => outcome.status === "rejected").length, 1);
  assert.equal(applies, 1);
  assert.equal(JSON.parse(readFileSync(f.statePath)).status, "succeeded");
  assert.equal(readdirSync(join(f.mount, "private-backups")).length, 1);
});

test("insufficient space and excessive field counts refuse apply before a marker or backup", async t => {
  for (const issue of ["space", "fields", "database-size"]) {
    await t.test(issue, async t => {
      const f = fixture(t);
      f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
      if (issue === "database-size") {
        writeFileSync(f.databasePath + "-journal", "");
        truncateSync(f.databasePath + "-journal", Number(PRIVATE_DATA_LIMITS.maxFootprintBytes));
      }
      let applies = 0;
      const options = { ...f.options,
        availableBytes: issue === "space" ? () => 1n : roomy,
        backfill: async options => { if (options.apply) applies++; return report(issue === "fields" ? PRIVATE_DATA_LIMITS.maxFields + 1 : 2); },
      };
      await assert.rejects(runPrivateDataStartup(options), /apply preflight refused/);
      assert.equal(applies, 0);
      assert.equal(existsSync(f.statePath), false);
      assert.equal(existsSync(join(f.mount, "private-backups")), false);
      assert.equal(f.logs[0].eligible, false);
    });
  }
});

test("apply requires the original key and refuses malformed existing state", async t => {
  const f = fixture(t);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  delete f.env.EVIDENCE_ENCRYPTION_KEY;
  let calls = 0;
  const backfill = async () => { calls++; return report(); };
  await assert.rejects(runPrivateDataStartup({ ...f.options, backfill }), /original EVIDENCE_ENCRYPTION_KEY/);
  assert.equal(calls, 0);
  assert.equal(f.env.EVIDENCE_ENCRYPTION_KEY, undefined);
  assert.equal(existsSync(f.statePath), false);
  writeFileSync(f.statePath, "{incomplete", { mode: 0o600 });
  await assert.rejects(runPrivateDataStartup({ ...f.options, backfill }), /state is unreadable/);
  assert.equal(calls, 0);
});

test("real SQLite report leaves bytes untouched; apply encrypts and records one verified backup", async t => {
  const f = fixture(t);
  writeFileSync(f.databasePath, "");
  execFileSync(process.execPath, [join(root, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", join(root, "prisma/schema.prisma")], {
    cwd: root, env: { ...process.env, DATABASE_URL: f.env.DATABASE_URL }, stdio: "pipe",
  });
  const raw = new PrismaClient({ datasources: { db: { url: f.env.DATABASE_URL } } });
  const narrative = "SYNTHETIC_STARTUP_PRIVATE_NARRATIVE";
  await raw.blackmailReport.create({ data: {
    reference: "AB-START1", accessHash: "fixture", category: "fixture", platform: "fixture",
    description: narrative, timelineJson: "[]", messagesJson: "[]",
  } });
  await raw.$disconnect();
  const before = readFileSync(f.databasePath);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "report";
  const counted = await runPrivateDataStartup(f.options);
  assert.ok(counted.report.fields.BlackmailReport >= 3);
  assert.deepEqual(readFileSync(f.databasePath), before);
  assert.equal(existsSync(f.statePath), false);
  assert.equal(existsSync(join(f.mount, "private-backups")), false);
  assert.equal(JSON.stringify(f.logs).includes(narrative), false);
  f.env.PRIVATE_FIELDS_MAINTENANCE = "apply";
  assert.equal((await runPrivateDataStartup(f.options)).status, "succeeded");
  assert.equal(readFileSync(f.databasePath).includes(Buffer.from(narrative)), false);
  assert.equal(JSON.parse(readFileSync(f.statePath)).sanitized, true);
  const backups = readdirSync(join(f.mount, "private-backups"));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(f.mount, "private-backups", backups[0])).includes(Buffer.from(narrative)), false);
  assert.equal((await runPrivateDataStartup(f.options)).status, "already-succeeded");
  assert.deepEqual(readdirSync(join(f.mount, "private-backups")), backups);
});

function startupFixture(t) {
  const projectRoot = mkdtempSync(join(tmpdir(), "deraak-startup-order-"));
  t.after(() => rmSync(projectRoot, { recursive: true, force: true }));
  const mount = join(projectRoot, "data");
  mkdirSync(mount, { mode: 0o700 });
  mkdirSync(join(projectRoot, ".next/standalone"), { recursive: true });
  writeFileSync(join(projectRoot, ".next/standalone/server.js"), "// fixture");
  const env = { RAILWAY_VOLUME_MOUNT_PATH: mount, DATABASE_URL: `file:${join(mount, "deraak.db")}`, RATE_LIMIT_BACKEND: "db" };
  persistentConfig(env, mount);
  writeFileSync(join(mount, "deraak.db"), "synthetic existing database");
  return { env, projectRoot, expectedMount: mount,
    // Migration guard is independently tested against real SQLite. This fixture
    // deliberately uses a non-SQLite marker file to test startup sequencing.
    backupBeforeMigrate: async () => ({ status: "test-only" }),
  };
}

test("Railway startup runs maintenance only after migrations and before importing the server", async t => {
  const options = startupFixture(t);
  const events = [];
  await startRailway({ ...options,
    migrate: (_node, args, config) => {
      assert.deepEqual(args.slice(-2), ["migrate", "deploy"]);
      assert.equal(config.env.EVIDENCE_ENCRYPTION_KEY, options.env.EVIDENCE_ENCRYPTION_KEY);
      events.push("migrate"); return { status: 0 };
    },
    maintain: async config => { assert.equal(config.env, options.env); events.push("maintenance-start"); await Promise.resolve(); events.push("maintenance-finished"); },
    startServer: async () => { events.push("server"); },
  });
  assert.deepEqual(events, ["migrate", "maintenance-start", "maintenance-finished", "server"]);
});

test("migration or maintenance failure never imports the application", async t => {
  for (const stage of ["migration", "maintenance"]) {
    await t.test(stage, async t => {
      const options = startupFixture(t);
      const events = [];
      await assert.rejects(startRailway({ ...options,
        migrate: () => { events.push("migrate"); return { status: stage === "migration" ? 1 : 0 }; },
        maintain: async () => { events.push("maintain"); throw new Error("synthetic maintenance failure"); },
        startServer: async () => { events.push("server"); },
      }));
      assert.equal(events.includes("server"), false);
      assert.equal(events.includes("maintain"), stage === "maintenance");
    });
  }
});
