#!/usr/bin/env bun
/**
 * v3.4.6 — هجرة الأدلة النصية القديمة إلى تشفير at-rest (AES-256-GCM).
 *
 * الاستخدام:
 *   bun scripts/v346-migrate-evidence.ts            # فحص جاف (dry-run) — إحصاءات بلا كتابة
 *   bun scripts/v346-migrate-evidence.ts --apply    # تنفيذ على قاعدة scratch حصراً
 *   bun scripts/v346-migrate-evidence.ts --apply --i-have-backup   # تنفيذ على أي قاعدة بعد نسخة احتياطية موثقة
 *
 * الضمانات:
 * - لا يحول أي بايت إلا بعد نسخة احتياطية (على قاعدة غير scratch: يستوجب
 *   --i-have-backup كإقرار موثق) — وكل صف يتحقق منه: فك التشفير بعد الكتابة
 *   يعيد بصمة sha256 مطابقة للأصل — الحفظ الكامل للبايتات والبيانات الوصفية.
 * - لا يطبع أي محتوى — إحصاءات وأرقام حصراً.
 * - التراجع: استعادة قاعدة النسخة الاحتياطية (الصفوف غير المشفرة كما كانت).
 */
import { db } from "@/lib/db";
import { evidenceKeyRing, encryptEvidence, decryptEvidence, evidenceFingerprint } from "@/lib/blackmail/evidence-crypto";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const HAVE_BACKUP = args.includes("--i-have-backup");
const dbUrl = process.env.DATABASE_URL ?? "";

if (!/scratch/i.test(dbUrl)) {
  if (!HAVE_BACKUP) {
    console.error("❌ قاعدة غير scratch — الهجرة على بيانات حقيقية تستوجب نسخة احتياطية موثقة أولاً");
    console.error("   نفّذ النسخ الاحتياطي (SQLite backup API) ثم أعد التشغيل مع --i-have-backup");
    process.exit(1);
  }
  console.warn("⚠ تنفيذ على قاعدة إنتاجية بإقرار نسخة احتياطية موثقة — راجع السجل بعد الانتهاء");
}

const ring = evidenceKeyRing();
if (!ring.current) {
  console.error("❌ EVIDENCE_ENCRYPTION_KEY غير مُجهز — لا هجرة بلا مفتاح (لا تحويل لنص صريح ولا عكسه)");
  process.exit(1);
}

const legacy = await db.evidenceFile.findMany({
  where: { encVersion: 0, mimeType: { not: "text/x-link" } },
  select: { id: true, data: true, sizeBytes: true, mimeType: true },
});
const withData = legacy.filter((r) => r.data !== null);

console.log(`صفوف قديمة نصية (encVersion=0): ${withData.length} — الوضع: ${APPLY ? "تنفيذ" : "فحص جاف"}`);

if (!APPLY) {
  console.log("✓ فحص جاف انتهى — أعد التشغيل مع --apply للتنفيذ");
  process.exit(0);
}

let ok = 0;
let failed = 0;
for (const row of withData) {
  const plaintext = Buffer.from(row.data as Buffer);
  try {
    const { blob, encVersion } = encryptEvidence(plaintext, ring);
    const round = decryptEvidence(blob, encVersion, ring);
    if (evidenceFingerprint(round) !== evidenceFingerprint(plaintext)) {
      throw new Error("fingerprint-mismatch");
    }
    await db.evidenceFile.update({
      where: { id: row.id },
      data: { data: new Uint8Array(blob), encVersion },
    });
    ok++;
  } catch (e) {
    failed++;
    console.error(`✗ صف ${row.id}: فشل التشفير/التحقق (${e instanceof Error ? e.message : "unknown"}) — الصف تُرك نصياً كما هو، لا فقدان`);
  }
}

console.log(`════ الهجرة: ${ok} شُفّر وتحقق، ${failed} فشل (تُركت كما هي) ════`);
process.exit(failed === 0 ? 0 : 1);
