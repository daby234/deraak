import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const launcher = join(projectRoot, "scripts", "start-server.mjs");
const captureEnvironment = `
process.stdout.write(JSON.stringify({
  cwd: process.cwd(),
  root: process.env.DERAAK_PROJECT_ROOT,
  nodeEnv: process.env.NODE_ENV,
  port: process.env.PORT,
  hostname: process.env.HOSTNAME,
  database: process.env.DATABASE_URL,
  quoted: process.env.FIXTURE_QUOTED,
  literal: process.env.FIXTURE_LITERAL,
  deployFile: process.env.DEPLOY_ENV_FILE,
}));
`;

function fixture(t, server = captureEnvironment) {
  const root = mkdtempSync(join(tmpdir(), "deraak startup "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  copyFileSync(launcher, join(root, "scripts", "start-server.mjs"));
  if (server !== null) {
    mkdirSync(join(root, ".next", "standalone"), { recursive: true });
    writeFileSync(join(root, ".next", "standalone", "server.js"), server);
  }
  return root;
}

function fixtureEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of [
    "NODE_ENV", "PORT", "HOSTNAME", "DATABASE_URL", "DERAAK_PROJECT_ROOT",
    "DEPLOY_ENV_FILE", "FIXTURE_QUOTED", "FIXTURE_LITERAL", "NODE_OPTIONS",
  ]) delete env[key];
  return { ...env, ...overrides };
}

function run(root, overrides = {}) {
  return spawnSync(process.execPath, [join(root, "scripts", "start-server.mjs")], {
    // Launch from elsewhere to verify that .env and database paths use the
    // project root, not the caller's working directory.
    cwd: tmpdir(),
    env: fixtureEnv(overrides),
    encoding: "utf8",
    timeout: 5_000,
  });
}

test("loads root .env with CRLF before defaults without executing its contents", (t) => {
  const root = fixture(t);
  const marker = join(root, "must-not-be-created");
  const literal = `$(touch '${marker}')`;
  writeFileSync(join(root, ".env"), [
    "PORT=4317",
    "HOSTNAME=127.0.0.1",
    'FIXTURE_QUOTED="fixture=value # still quoted"',
    `FIXTURE_LITERAL=${literal}`,
    "DEPLOY_ENV_FILE=config/deploy.env",
    "DERAAK_PROJECT_ROOT=/not-the-project",
    "",
  ].join("\r\n"));

  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const output = JSON.parse(result.stdout);
  assert.equal(output.port, "4317");
  assert.equal(output.hostname, "127.0.0.1");
  assert.equal(output.quoted, "fixture=value # still quoted");
  assert.equal(output.literal, literal);
  assert.equal(output.deployFile, "config/deploy.env");
  assert.equal(output.root, root);
  assert.equal(output.cwd, join(root, ".next", "standalone"));
  assert.equal(output.nodeEnv, "production");
  assert.equal(existsSync(marker), false);
});

test("external deployment values override .env values", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, ".env"), "PORT=3001\nHOSTNAME=0.0.0.0\nDATABASE_URL=file:ignored.db\n");
  const externalDatabase = `file:${join(root, "existing-data.db")}`;
  const result = run(root, {
    PORT: "4321", HOSTNAME: "127.0.0.2", DATABASE_URL: externalDatabase,
  });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.port, "4321");
  assert.equal(output.hostname, "127.0.0.2");
  assert.equal(output.database, externalDatabase);
});

test("uses production defaults and an absolute database path without .env", (t) => {
  const root = fixture(t);
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.port, "3000");
  assert.equal(output.hostname, "0.0.0.0");
  assert.equal(output.database, `file:${join(root, "db", "custom.db")}`);
  assert.equal(output.nodeEnv, "production");
});

test("relative SQLite URLs select the same database as Prisma CLI", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, ".env"), "DATABASE_URL=file:../db/custom.db?connection_limit=1\n");
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).database, `file:${join(root, "db", "custom.db")}?connection_limit=1`);

  // Existing configurations using ./db also retain their schema-relative
  // location; changing launchers must not silently select a different file.
  const legacy = run(root, { DATABASE_URL: "file:./db/custom.db" });
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.equal(JSON.parse(legacy.stdout).database, `file:${join(root, "prisma", "db", "custom.db")}`);
});

test("preserves absolute SQLite paths and in-memory connections", (t) => {
  const root = fixture(t);
  for (const database of [
    `file:${join(root, "data", "custom.db")}`,
    "file:C:\\deraak-data\\custom.db",
    "file::memory:",
    ":memory:",
  ]) {
    const result = run(root, { DATABASE_URL: database });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).database, database);
  }
});

test("fails clearly when the standalone production build is missing", (t) => {
  const root = fixture(t, null);
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Standalone build is missing/);
  assert.match(result.stderr, /npm run build/);
  assert.equal(result.stdout, "");
});

test("preserves a standalone server's nonzero exit code", (t) => {
  const root = fixture(t, "process.exit(17);");
  const result = run(root);
  assert.equal(result.status, 17);
});

test("reports an uncaught startup failure as failure", (t) => {
  const root = fixture(t, 'throw new Error("fixture-startup-failure");');
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /fixture-startup-failure/);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  test(`delivers ${signal} to the standalone process`, {
    timeout: 5_000,
    skip: process.platform === "win32" ? "POSIX signal delivery" : false,
  }, async (t) => {
    const root = fixture(t, `
      process.on(${JSON.stringify(signal)}, () => {
        process.stdout.write("received:${signal}\\n");
        process.exit(29);
      });
      setInterval(() => {}, 1000);
      process.stdout.write("ready\\n");
    `);
    const child = spawn(process.execPath, [join(root, "scripts", "start-server.mjs")], {
      env: fixtureEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
    const closed = once(child, "close");
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    await new Promise((resolveReady, reject) => {
      child.once("error", reject);
      child.once("exit", () => reject(new Error("fixture exited before it was ready")));
      child.stdout.on("data", () => {
        if (stdout.includes("ready\n")) resolveReady();
      });
    });
    assert.equal(child.kill(signal), true);
    const [code, exitSignal] = await closed;
    assert.equal(code, 29);
    assert.equal(exitSignal, null);
    assert.match(stdout, new RegExp(`received:${signal}`));
  });
}
