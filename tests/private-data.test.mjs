import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { createTsLoader } from "./helpers/load-ts.mjs";
import { backfill, restoreEncryptedBackup, PrivateDataMigrationError } from "../scripts/backfill-private-fields.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(resolve(tmpdir(), "deraak-private-data-test-"));
const databaseUrl = "file:" + resolve(dir, "scratch.db");
writeFileSync(resolve(dir, "scratch.db"), "");
process.env.DATABASE_URL = databaseUrl;
process.env.EVIDENCE_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.EVIDENCE_ENCRYPTION_KEY_VERSION = "1";
process.env.BLACKMAIL_SALT = randomBytes(32).toString("hex");
execFileSync(process.execPath, [resolve(root, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", resolve(root, "prisma/schema.prisma")], { env: process.env, stdio: "pipe" });
const load = createTsLoader(root);
const { db } = load("src/lib/db.ts");
const raw = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const { FIELD_PREFIX, encryptPrivateField, decryptPrivateField } = load("src/lib/blackmail/field-crypto.ts");
const { submissionIdentity, recoverSubmission, saveSubmission } = load("src/lib/blackmail/submissions.ts");
after(async () => { await db.$disconnect(); await raw.$disconnect(); rmSync(dir, { recursive: true, force: true }); });

function report(reference, description = "Synthetic private report description") {
  return { reference, description, accessHash: "synthetic-hash", category: "test", platform: "test", timelineJson: '[{"label":"private timeline"}]', messagesJson: '[{"text":"private support"}]' };
}

test("private fields use randomized authenticated envelopes and separate contexts", () => {
  const a = encryptPrivateField("synthetic secret", "BlackmailReport.description");
  const b = encryptPrivateField("synthetic secret", "BlackmailReport.description");
  assert.notEqual(a, b);
  assert.ok(a.startsWith(FIELD_PREFIX));
  assert.equal(decryptPrivateField(a, "BlackmailReport.description"), "synthetic secret");
  assert.throws(() => decryptPrivateField(a, "BlackmailReport.contactValue"), /AUTHENTICATION_FAILED/);
  const parts = a.split(":"); const bytes = Buffer.from(parts.at(-1), "base64url"); bytes[13] ^= 1; parts[parts.length - 1] = bytes.toString("base64url");
  assert.throws(() => decryptPrivateField(parts.join(":"), "BlackmailReport.description"), /AUTHENTICATION_FAILED/);
  assert.equal(decryptPrivateField("legacy plaintext", "BlackmailReport.description"), "legacy plaintext");
});

test("key rotation reads the previous version and authenticates recognized envelopes", () => {
  const previous = { version: 1, key: randomBytes(32) };
  const current = { version: 2, key: randomBytes(32) };
  const encoded = encryptPrivateField("synthetic", "test", { current: previous, previous: null });
  assert.equal(decryptPrivateField(encoded, "test", { current, previous }), "synthetic");
  assert.throws(() => decryptPrivateField(encoded, "test", { current, previous: null }), /VERSION_MISSING/);
  assert.throws(() => encryptPrivateField("x", "test", { current: null, previous: null }), /KEY_MISSING/);
});

test("application writes are ciphertext at rest and plaintext to authorized callers", async () => {
  const created = await db.blackmailReport.create({ data: { ...report("AB-CRYPT1"), contactValue: "synthetic@example.invalid" } });
  assert.equal(created.description, "Synthetic private report description");
  const stored = await raw.blackmailReport.findUnique({ where: { id: created.id } });
  for (const field of ["description", "timelineJson", "messagesJson", "contactValue"]) assert.ok(stored[field].startsWith(FIELD_PREFIX), field);
  assert.equal(stored.reference, "AB-CRYPT1");
  assert.ok(!JSON.stringify(stored).includes("synthetic@example.invalid"));
  await db.blackmailReport.update({ where: { id: created.id }, data: { description: { set: "changed confidential description" } } });
  assert.equal((await db.blackmailReport.findUnique({ where: { id: created.id }, select: { description: true } })).description, "changed confidential description");
});

test("legacy rows, transactions and nested relation reads/writes remain compatible", async () => {
  await raw.blackmailReport.create({ data: report("AB-LEGACY", "old plaintext") });
  assert.equal((await db.blackmailReport.findUnique({ where: { reference: "AB-LEGACY" } })).description, "old plaintext");
  const owner = await db.user.create({ data: { name: "Synthetic user", blackmailReports: { create: report("AB-NESTED", "nested private description") } }, include: { blackmailReports: true } });
  assert.equal(owner.blackmailReports[0].description, "nested private description");
  assert.ok((await raw.blackmailReport.findUnique({ where: { reference: "AB-NESTED" } })).description.startsWith(FIELD_PREFIX));
  await db.$transaction(async tx => {
    const row = await tx.blackmailReport.findUnique({ where: { reference: "AB-NESTED" } });
    assert.equal(row.description, "nested private description");
    await tx.blackmailReport.update({ where: { id: row.id }, data: { messagesJson: '[{"text":"transaction private text"}]' } });
  });
  assert.ok((await raw.blackmailReport.findUnique({ where: { reference: "AB-NESTED" } })).messagesJson.startsWith(FIELD_PREFIX));
});

test("one submission capability returns identical secret receipt under concurrent retries", async () => {
  const identity = submissionIdentity("report", { description: "synthetic content" }, null, randomBytes(32).toString("hex"));
  let creates = 0;
  const create = async tx => {
    creates++;
    const row = await tx.blackmailReport.create({ data: report("AB-IDEMP1") });
    return { reference: row.reference, accessCode: "SYNTHETIC-CODE", deletionPin: "SYNTHETIC-PIN", createdAt: row.createdAt };
  };
  const results = await Promise.all([saveSubmission(identity, create), saveSubmission(identity, create), saveSubmission(identity, create)]);
  assert.equal(creates, 1);
  assert.equal(await raw.blackmailReport.count({ where: { reference: "AB-IDEMP1" } }), 1);
  assert.ok(results.every(r => r.accessCode === "SYNTHETIC-CODE" && r.deletionPin === "SYNTHETIC-PIN"));
  const receipt = await raw.submissionReceipt.findUnique({ where: { keyHash: identity.keyHash } });
  assert.ok(receipt.receiptJson.startsWith(FIELD_PREFIX));
  assert.ok(!receipt.receiptJson.includes("SYNTHETIC-CODE"));
  assert.equal((await recoverSubmission(identity)).accessCode, "SYNTHETIC-CODE");
  await assert.rejects(recoverSubmission({ ...identity, payloadHash: "changed" }), error => error.status === 409);
  assert.equal(await recoverSubmission({ ...identity, keyHash: "unrelated-secret-key" }), null);
  await raw.submissionReceipt.update({ where: { keyHash: identity.keyHash }, data: { expiresAt: new Date(0) } });
  await assert.rejects(recoverSubmission(identity), error => error.status === 410);
  const originalKey = process.env.EVIDENCE_ENCRYPTION_KEY;
  delete process.env.EVIDENCE_ENCRYPTION_KEY;
  try { await assert.rejects(recoverSubmission(identity), error => error.status === 410); }
  finally { process.env.EVIDENCE_ENCRYPTION_KEY = originalKey; }
});

test("concurrent receipt retries wait for one writer while expired-secret cleanup stays atomic", { timeout: 20_000 }, async (t) => {
  const expiredKey = randomBytes(32).toString("hex");
  const expiredPayload = randomBytes(32).toString("hex");
  await db.submissionReceipt.create({ data: {
    keyHash: expiredKey, payloadHash: expiredPayload, kind: "report", reference: "AB-EXPIRED",
    expiresAt: new Date(0), receiptJson: JSON.stringify({ accessCode: "SYNTHETIC-EXPIRED-SECRET" }),
  } });
  assert.ok((await raw.submissionReceipt.findUnique({ where: { keyHash: expiredKey } })).receiptJson.startsWith(FIELD_PREFIX));

  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const writerEntered = deferred();
  const retriesEntered = deferred();
  const releaseWriter = deferred();
  // Observe both retry reads being requested, not completed: with SQLite's
  // single-connection pool these reads correctly queue behind the open writer.
  // Requiring their completion here would create a test-only circular wait.
  let retryReads = 0;
  let observeRetries = false;
  const observedReceipts = new Proxy(db.submissionReceipt, {
    get(target, property, receiver) {
      if (property === "findUnique") return (...args) => {
        const pending = target.findUnique(...args).then(result => result);
        if (observeRetries && ++retryReads === 2) retriesEntered.resolve();
        return pending;
      };
      return Reflect.get(target, property, receiver);
    },
  });
  const observedDb = new Proxy(db, {
    get(target, property, receiver) {
      if (property === "submissionReceipt") return observedReceipts;
      return Reflect.get(target, property, receiver);
    },
  });
  const { saveSubmission: concurrentSave } = createTsLoader(root, { "@/lib/db": { db: observedDb } })("src/lib/blackmail/submissions.ts");
  const identity = submissionIdentity("report", { description: "controlled concurrency fixture" }, null, randomBytes(32).toString("hex"));
  let creates = 0;
  const create = async tx => {
    creates++;
    const row = await tx.blackmailReport.create({ data: report("AB-LATCH1") });
    writerEntered.resolve();
    await releaseWriter.promise;
    return { reference: row.reference, accessCode: "SYNTHETIC-LATCH-CODE", deletionPin: "SYNTHETIC-LATCH-PIN", createdAt: row.createdAt };
  };
  const cancel = () => {
    releaseWriter.resolve();
    writerEntered.reject(t.signal.reason);
    retriesEntered.reject(t.signal.reason);
  };
  t.signal.addEventListener("abort", cancel, { once: true });
  t.after(() => { releaseWriter.resolve(); t.signal.removeEventListener("abort", cancel); });
  const first = concurrentSave(identity, create);
  void first.catch(writerEntered.reject);
  await writerEntered.promise;
  observeRetries = true;
  const all = Promise.all([first, concurrentSave(identity, create), concurrentSave(identity, create)]);
  void all.catch(retriesEntered.reject);
  try { await retriesEntered.promise; }
  finally { observeRetries = false; releaseWriter.resolve(); }
  const results = await all;
  assert.equal(retryReads, 2);
  assert.equal(creates, 1);
  assert.equal(await raw.blackmailReport.count({ where: { reference: "AB-LATCH1" } }), 1);
  const expected = JSON.parse(JSON.stringify(results[0]));
  assert.equal(expected.accessCode, "SYNTHETIC-LATCH-CODE");
  assert.equal(expected.deletionPin, "SYNTHETIC-LATCH-PIN");
  for (const result of results) assert.deepEqual(JSON.parse(JSON.stringify(result)), expected);
  const expired = await raw.submissionReceipt.findUnique({ where: { keyHash: expiredKey } });
  assert.equal(expired.receiptJson, null);
  assert.equal(expired.payloadHash, expiredPayload);
  assert.equal(expired.expiresAt.getTime(), 0);
  assert.equal(expired.reference, "AB-EXPIRED", "The expired capability's tombstone must remain");
});

test("failed dependent creation rolls back both report and receipt", async () => {
  const identity = submissionIdentity("report", { description: "rollback" }, null, randomBytes(32).toString("hex"));
  await assert.rejects(saveSubmission(identity, async tx => {
    await tx.blackmailReport.create({ data: report("AB-ROLLBACK") });
    throw new Error("Synthetic referral failure");
  }), /Synthetic/);
  assert.equal(await raw.blackmailReport.count({ where: { reference: "AB-ROLLBACK" } }), 0);
  assert.equal(await raw.submissionReceipt.count({ where: { keyHash: identity.keyHash } }), 0);
});

test("offline backfill is read-only by default, encrypted-backed-up, atomic and readable by the application", async () => {
  const dryRun = await backfill({ databaseUrl });
  assert.equal(dryRun.applied, false);
  assert.ok(dryRun.fields.BlackmailReport > 0);
  assert.equal((await raw.blackmailReport.findUnique({ where: { reference: "AB-LEGACY" } })).description, "old plaintext");
  await assert.rejects(backfill({ databaseUrl, apply: true }), /offline/);
  const result = await backfill({ databaseUrl, apply: true, offline: true, backupDir: resolve(dir, "backups") });
  assert.equal(result.applied, true);
  assert.equal(result.sanitized, true);
  assert.ok((await raw.blackmailReport.findUnique({ where: { reference: "AB-LEGACY" } })).description.startsWith(FIELD_PREFIX));
  assert.equal((await db.blackmailReport.findUnique({ where: { reference: "AB-LEGACY" } })).description, "old plaintext");
  assert.equal(readdirSync(resolve(dir, "backups")).filter(name => name.endsWith(".sqlite")).length, 0);
  assert.equal(statSync(result.backup).mode & 0o777, 0o600);
  assert.ok(!readFileSync(result.backup).includes(Buffer.from("old plaintext")));
  const restoredPath = resolve(dir, "restored.db");
  await restoreEncryptedBackup(result.backup, restoredPath);
  const restored = new PrismaClient({ datasources: { db: { url: "file:" + restoredPath } } });
  try { assert.equal((await restored.blackmailReport.findUnique({ where: { reference: "AB-LEGACY" } })).description, "old plaintext"); }
  finally { await restored.$disconnect(); }
  const originalBytes = readFileSync(restoredPath);
  await assert.rejects(restoreEncryptedBackup(result.backup, restoredPath));
  assert.deepEqual(readFileSync(restoredPath), originalBytes);
  const repeated = await backfill({ databaseUrl });
  assert.ok(Object.values(repeated.fields).every(count => count === 0));
});

async function maintenanceFixture() {
  const directory = mkdtempSync(resolve(dir, "maintenance-"));
  const path = resolve(directory, "fixture.db");
  const url = "file:" + path + "?connection_limit=1";
  writeFileSync(path, "");
  execFileSync(process.execPath, [resolve(root, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", resolve(root, "prisma/schema.prisma")], {
    env: { ...process.env, DATABASE_URL: url }, stdio: "pipe",
  });
  return {
    path, url, directory,
    client: new PrismaClient({ datasources: { db: { url } } }),
    options: { databaseUrl: url, apply: true, offline: true, backupDir: resolve(directory, "backups") },
  };
}

function assertNoMarker(path, marker) {
  for (const suffix of ["", "-wal", "-journal", "-shm"]) {
    if (existsSync(path + suffix)) {
      assert.ok(!readFileSync(path + suffix).includes(Buffer.from(marker)), `Plaintext remains in database${suffix}`);
    }
  }
}

test("offline migration removes live and already-deleted plaintext from database and journal bytes", async (t) => {
  for (const mode of ["DELETE", "WAL"]) {
    await t.test(mode, async () => {
      const fixture = await maintenanceFixture();
      const liveMarker = "SYNTHETIC_LIVE_PRIVATE_MARKER_";
      const deletedMarker = "SYNTHETIC_DELETED_PRIVATE_MARKER_";
      try {
        await fixture.client.$queryRawUnsafe(`PRAGMA main.journal_mode=${mode}`);
        await fixture.client.$queryRawUnsafe("PRAGMA main.secure_delete=OFF");
        await fixture.client.blackmailReport.createMany({ data: Array.from({ length: 30 }, (_, index) => report(`AB-LIVE${index}`, liveMarker.repeat(35))) });
        await fixture.client.blackmailReport.createMany({ data: Array.from({ length: 30 }, (_, index) => report(`AB-DROP${index}`, deletedMarker.repeat(35))) });
        await fixture.client.blackmailReport.deleteMany({ where: { reference: { startsWith: "AB-DROP" } } });
        await fixture.client.$disconnect();
        // Establish real residual plaintext before checking the corrected script.
        assert.ok(readFileSync(fixture.path).includes(Buffer.from(liveMarker)));
        assert.ok(readFileSync(fixture.path).includes(Buffer.from(deletedMarker)));
        const migrated = await backfill(fixture.options);
        assert.equal(migrated.sanitized, true);
        assertNoMarker(fixture.path, liveMarker);
        assertNoMarker(fixture.path, deletedMarker);
        assert.ok(!readFileSync(migrated.backup).includes(Buffer.from(liveMarker)));
        const stored = await fixture.client.blackmailReport.findUnique({ where: { reference: "AB-LIVE0" } });
        assert.equal(decryptPrivateField(stored.description, "BlackmailReport.description"), liveMarker.repeat(35));
        assert.equal(await fixture.client.blackmailReport.count(), 30);
        const [journal] = await fixture.client.$queryRawUnsafe("PRAGMA main.journal_mode");
        assert.equal(journal.journal_mode, mode.toLowerCase(), "Maintenance must preserve the database's journal mode");
      } finally { await fixture.client.$disconnect(); }
    });
  }
});

test("compaction failure reports a committed but incomplete migration and retry finishes without re-encrypting", async (t) => {
  const fixture = await maintenanceFixture();
  const originalExecute = PrismaClient.prototype.$executeRawUnsafe;
  let failure;
  try {
    await fixture.client.blackmailReport.create({ data: report("AB-RETRY", "SYNTHETIC_RETRY_PRIVATE_MARKER") });
    await fixture.client.$disconnect();
    const brokenVacuum = t.mock.method(PrismaClient.prototype, "$executeRawUnsafe", function (query, ...values) {
      if (query === "VACUUM") return Promise.reject(new Error("Synthetic compaction failure"));
      return originalExecute.call(this, query, ...values);
    });
    await assert.rejects(backfill(fixture.options), error => {
      failure = error;
      return error instanceof PrivateDataMigrationError && error.phase === "SQLite compaction" && error.fieldsCommitted === true;
    });
    brokenVacuum.mock.restore();
    assert.ok(failure.backup && existsSync(failure.backup));
    assert.match(failure.message, /Keep the application stopped/);
    const beforeRetry = await fixture.client.blackmailReport.findUnique({ where: { reference: "AB-RETRY" } });
    assert.ok(beforeRetry.description.startsWith(FIELD_PREFIX));
    await fixture.client.$disconnect();
    const retried = await backfill(fixture.options);
    assert.equal(retried.sanitized, true);
    assert.ok(Object.values(retried.fields).every(count => count === 0));
    assertNoMarker(fixture.path, "SYNTHETIC_RETRY_PRIVATE_MARKER");
    assert.equal((await fixture.client.blackmailReport.findUnique({ where: { reference: "AB-RETRY" } })).description, beforeRetry.description);
    const restoredPath = resolve(fixture.directory, "pre-migration.db");
    await restoreEncryptedBackup(failure.backup, restoredPath);
    const restored = new PrismaClient({ datasources: { db: { url: "file:" + restoredPath } } });
    try { assert.equal((await restored.blackmailReport.findUnique({ where: { reference: "AB-RETRY" } })).description, "SYNTHETIC_RETRY_PRIVATE_MARKER"); }
    finally { await restored.$disconnect(); }
  } finally { t.mock.restoreAll(); await fixture.client.$disconnect(); }
});

test("a blocked final WAL checkpoint never reports sanitized success", async (t) => {
  const fixture = await maintenanceFixture();
  const originalQuery = PrismaClient.prototype.$queryRawUnsafe;
  try {
    await fixture.client.$queryRawUnsafe("PRAGMA main.journal_mode=WAL");
    await fixture.client.blackmailReport.create({ data: report("AB-WALFAIL") });
    await fixture.client.$disconnect();
    let checkpoints = 0;
    t.mock.method(PrismaClient.prototype, "$queryRawUnsafe", function (query, ...values) {
      if (query === "PRAGMA main.wal_checkpoint(TRUNCATE)" && ++checkpoints === 3) {
        return Promise.resolve([{ busy: 1n, log: 2n, checkpointed: 1n }]);
      }
      return originalQuery.call(this, query, ...values);
    });
    await assert.rejects(backfill(fixture.options), error => error instanceof PrivateDataMigrationError
      && error.fieldsCommitted && error.phase === "SQLite compaction" && existsSync(error.backup));
  } finally { t.mock.restoreAll(); await fixture.client.$disconnect(); }
});

test("an active SQLite reader blocks maintenance before field changes or backup", async () => {
  const fixture = await maintenanceFixture();
  try {
    await fixture.client.blackmailReport.create({ data: report("AB-OFFLINE", "SYNTHETIC_UNCHANGED_PRIVATE_MARKER") });
    await fixture.client.$executeRawUnsafe("BEGIN");
    await fixture.client.blackmailReport.findMany();
    try {
      await assert.rejects(backfill(fixture.options), error => error instanceof PrivateDataMigrationError
        && !error.fieldsCommitted && error.phase === "offline lock" && error.backup === null);
    } finally { await fixture.client.$executeRawUnsafe("ROLLBACK"); }
    assert.equal((await fixture.client.blackmailReport.findUnique({ where: { reference: "AB-OFFLINE" } })).description, "SYNTHETIC_UNCHANGED_PRIVATE_MARKER");
  } finally { await fixture.client.$disconnect(); }
});
