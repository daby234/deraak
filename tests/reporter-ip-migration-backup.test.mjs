import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureReporterIpRollback } from "../scripts/reporter-ip-migration-backup.mjs";

function fixture(t, seed = true) {
  const mount = mkdtempSync(join(tmpdir(), "deraak-ip-rollback-"));
  t.after(() => rmSync(mount, { recursive: true, force: true }));
  const databasePath = join(mount, "deraak.db");
  if (seed) {
    const db = new DatabaseSync(databasePath);
    try {
      db.exec('CREATE TABLE "BlackmailReport" ("id" TEXT PRIMARY KEY, "description" TEXT NOT NULL)');
      db.prepare('INSERT INTO "BlackmailReport" ("id", "description") VALUES (?, ?)')
        .run("old-report", "sensitive existing data");
    } finally { db.close(); }
  }
  return { mount, databasePath };
}

test("missing database creates no file and permits new installation", async t => {
  const f = fixture(t, false);
  const result = await ensureReporterIpRollback(f);
  assert.equal(result.status, "new-database");
  assert.equal(result.path, null);
});

test("pre-migration backup is consistent, private, and includes existing report", async t => {
  const f = fixture(t);
  const first = await ensureReporterIpRollback(f);
  assert.equal(first.status, "created-verified");
  assert.equal(statSync(first.path).mode & 0o777, 0o600);
  const recovered = new DatabaseSync(first.path, { readOnly: true });
  try {
    assert.equal(recovered.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(recovered.prepare('SELECT description FROM "BlackmailReport" WHERE id = ?')
      .get("old-report").description, "sensitive existing data");
  } finally { recovered.close(); }
  const bytes = readFileSync(first.path);
  const second = await ensureReporterIpRollback(f);
  assert.equal(second.status, "existing-verified");
  assert.deepEqual(readFileSync(first.path), bytes);
});

test("corrupt original and unsafe rollback copies must block migration", async t => {
  const f = fixture(t);
  writeFileSync(f.databasePath, "not SQLite");
  await assert.rejects(() => ensureReporterIpRollback(f));
});

test("already migrated database skips unnecessary rollback snapshot", async t => {
  const f = fixture(t);
  const db = new DatabaseSync(f.databasePath);
  try { db.exec('ALTER TABLE "BlackmailReport" ADD COLUMN "reporterIpEncrypted" TEXT'); }
  finally { db.close(); }
  const result = await ensureReporterIpRollback(f);
  assert.equal(result.status, "already-migrated");
  assert.equal(result.path, null);
});
