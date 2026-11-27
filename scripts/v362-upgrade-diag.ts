#!/usr/bin/env bun
/** تشخيص ترقية قاعدة قديمة — v3.6.1 */
import { db } from "@/lib/db";

const migs = await db.$queryRawUnsafe<Array<{ migration_name: string }>>(
  "SELECT migration_name FROM _prisma_migrations ORDER BY started_at"
);
console.log("registered:", migs.map((m) => m.migration_name).join(", "));

const raw = await db.$queryRawUnsafe<Array<{ reportJson: string }>>(
  'SELECT reportJson FROM UrlScan WHERE host = \'old-upgrade.web\' LIMIT 1'
);
console.log("raw-json-head:", raw[0]?.reportJson.slice(0, 90));

try {
  const t = await db.$queryRawUnsafe<Array<{ r: string }>>(
    'SELECT json_set(?, \'$.privacySweep\', \'pending\') AS r',
    raw[0]?.reportJson ?? "{}"
  );
  console.log("json_set ok:", t[0]?.r.slice(0, 80));
} catch (e) {
  console.log("json_set FAILED:", String(e).slice(0, 160));
}

// ═══ وضع الإدخال — صفوف قديمة خام كما كانت قبل ترحيل v3.4.6 (لترقية واقعية) ═══
if (process.argv.includes("--insert")) {
  const urlScanCount = await db.urlScan.count();
  if (urlScanCount === 0) {
    await db.urlScan.create({
      data: {
        url: "http://alice:pw123@old-upgrade.web/campaign?id=ACC-77",
        host: "old-upgrade.web", score: 60, verdict: "suspicious", tier: "medium",
        reportJson: JSON.stringify({
          url: "http://alice:pw123@old-upgrade.web/campaign?id=ACC-77",
          host: "old-upgrade.web",
          tests: [{ id: "content_scan", detail: "جلب الصفحة من https://old-upgrade.web/path?q=card-4111" }],
        }),
      },
    });
    await db.checkLog.create({ data: { kind: "url", value: "http://old-upgrade.web/x?y=z", verdict: "safe", score: 4 } });
  }
  const evidenceCount = await db.evidenceFile.count({ where: { fileName: "upgrade-legacy.bin" } });
  if (evidenceCount === 0) {
    const { createHash } = await import("node:crypto");
    const bytes = Buffer.from("upgrade-evidence-plaintext-361");
    const { lookupHashes } = await import("@/lib/blackmail/crypto");
    const key = createHash("sha256").update("upgrade-vault-key").digest("hex");
    const vk = lookupHashes(key)[lookupHashes(key).length - 1];
    await db.evidenceFile.create({
      data: {
        vaultKeyHash: vk, fileName: "upgrade-legacy.bin", mimeType: "application/octet-stream",
        sizeBytes: bytes.length, category: "أخرى", data: new Uint8Array(bytes), sha256: createHash("sha256").update(bytes).digest("hex"),
        encVersion: 0,
      },
    });
  }
  console.log("after-insert:", await db.urlScan.count(), "urlScan /", await db.checkLog.count(), "checkLog /", await db.evidenceFile.count({ where: { fileName: "upgrade-legacy.bin" } }), "evidence-legacy");
}
process.exit(0);
