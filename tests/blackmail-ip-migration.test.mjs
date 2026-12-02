import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// This test runs on a disposable in-memory SQLite DB, never on production.
test("encrypted reporter IP migration preserves existing reports and does not require backfill", () => {
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const model = schema.match(/model BlackmailReport\\s*\\{([\\s\\S]*?)\\n\\}/)?.[1];
  assert.ok(model, "BlackmailReport model must exist");
  assert.match(model, /reporterIpEncrypted\\s+String\\?/);
  const migration = readFileSync(
    new URL("../prisma/migrations/20261202210000_reporter_ip_encrypted/migration.sql", import.meta.url),
    "utf8"
  );

  const db = new DatabaseSync(":memory:");
  try {
    db.exec('CREATE TABLE "BlackmailReport" ("id" TEXT PRIMARY KEY NOT NULL, "reference" TEXT NOT NULL UNIQUE, "description" TEXT NOT NULL)');
    db.prepare('INSERT INTO "BlackmailReport" (id, reference, description) VALUES (?, ?, ?)')
      .run("original-id", "AB-EXISTING", "existing sensitive report");
    db.exec(migration);
    const previous = db.prepare('SELECT * FROM "BlackmailReport" WHERE id = ?').get("original-id");
    assert.equal(previous.reference, "AB-EXISTING");
    assert.equal(previous.description, "existing sensitive report");
    assert.equal(previous.reporterIpEncrypted, null);
    db.prepare('INSERT INTO "BlackmailReport" (id, reference, description, reporterIpEncrypted) VALUES (?, ?, ?, ?)')
      .run("guest-id", "AB-GUEST", "new report", "v1:encrypted-nonplaintext");
    assert.equal(db.prepare('SELECT reporterIpEncrypted FROM "BlackmailReport" WHERE id = ?').get("guest-id").reporterIpEncrypted,
      "v1:encrypted-nonplaintext");
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM "BlackmailReport"').get().n, 2);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, "ok");
  } finally {
    db.close();
  }
});
