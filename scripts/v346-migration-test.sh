#!/usr/bin/env bash
# اختبار ترحيل v3.4.6 على قاعدة قديمة اصطناعية غير فارغة (scratch حصراً).
# 1) قاعدة بمخطط ما قبل v3.4.6 + صفوف CheckLog بمحتوى رسائل/روابط/أرقام خام + دليل نصي قديم.
# 2) تطبيق الترحيل الجديد → تحقق التنقية والحفظ (بلا أي فقدان صفوف أو بلاغات).
# 3) هجرة الأدلة النصية → تشفير موثق مع تحقق البايتات.
set -euo pipefail
cd /home/z/my-project

MIG_DB="file:/home/z/my-project/db/scratch-v346-mig.db"
MIG_DIR="prisma/migrations"
NEW_MIG="20261124120000_privacy_checklog_redact_evidence_enc"
STASH="/tmp/v346-mig-stash"
export EVIDENCE_ENCRYPTION_KEY="$(grep -oE '^EVIDENCE_ENCRYPTION_KEY=[a-f0-9]{64}' db/deploy.env | cut -d= -f2)"
export BLACKMAIL_SALT="$(grep -oE '^BLACKMAIL_SALT=.+' db/deploy.env | cut -d= -f2)"

echo "── 1) إخفاء ترحيل v3.4.6 مؤقتاً وبناء مخطط قديم ──"
rm -f db/scratch-v346-mig.db db/scratch-v346-mig.db-journal
mkdir -p "$STASH"
mv "$MIG_DIR/$NEW_MIG" "$STASH/"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy >/dev/null 2>&1
mv "$STASH/$NEW_MIG" "$MIG_DIR/"
echo "✓ قاعدة قديمة جاهزة"

echo "── 2) بذر بيانات قديمة حساسة اصطناعية (SQL خام) ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
import { randomUUID, randomBytes } from "node:crypto";
const db = new PrismaClient();
await db.$executeRawUnsafe(`INSERT INTO "CheckLog" ("id","kind","value","verdict","score","createdAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "message", "ابتزاز من فاعل اختبار 0501112222 — ادفع فوراً", "dangerous", 90);
await db.$executeRawUnsafe(`INSERT INTO "CheckLog" ("id","kind","value","verdict","score","createdAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "url", "https://phish.example.com/session?token=SECRET99", "dangerous", 85);
await db.$executeRawUnsafe(`INSERT INTO "CheckLog" ("id","kind","value","verdict","score","createdAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "phone", "0509876543", "suspicious", 55);
await db.$executeRawUnsafe(`INSERT INTO "CheckLog" ("id","kind","value","verdict","score","createdAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "url", "safe-site.example", "safe", 5);
// بلاغ ابتزاز اصطناعي — يجب أن يبقى كاملاً بلا أي تحويل (لا حذف أدلة ولا بلاغات)
await db.$executeRawUnsafe(`INSERT INTO "BlackmailReport" ("id","reference","accessHash","category","platform","description","status","createdAt") VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "AB-T346XT", "hash-fixture", "ابتزاز مالي", "واتساب", "وصف بلاغ اصطناعي للتحقق من الحفظ الكامل عبر الترحيل — لا حذف ولا تحويل", "received");
// دليل نصي قديم نصي (encVersion=0 conceptually — العمود غير موجود بعد)
const png = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4,5,6,7,8]);
await db.$executeRawUnsafe(`INSERT INTO "EvidenceFile" ("id","vaultKeyHash","fileName","mimeType","sizeBytes","category","data","uploadedAt") VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "a".repeat(64), "old-synthetic.png", "image/png", png.length, "صورة", png);
console.log("seeded: checkLog=4 report=1 evidence=1");
await db.$disconnect();
'

echo "── 3) تطبيق ترحيل v3.4.6 ──"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy 2>&1 | grep -v "Tip:" | tail -2

echo "── 4) تحقق التنقية والحفظ ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
let ok = 0, bad = 0;
const c = (n, v, e) => { if (v === e) { ok++; console.log(`  ✓ ${n}`); } else { bad++; console.log(`  ✗ ${n} — حصل ${JSON.stringify(v)}`); } };
const raw = async (sql) => db.$queryRawUnsafe(sql);
const msg = (await raw(`SELECT "value","summary" FROM "CheckLog" WHERE kind=\u0027message\u0027`))[0];
c("الرسالة: لا أي حرف من الخام", !msg.value.includes("فاعل") && !msg.value.includes("0501112222") && !msg.value.includes("ادفع"), true);
c("الرسالة: خلاصة طولية بنائية", (msg.summary ?? "").includes(`"chars"`), true);
const phish = (await raw(`SELECT "value" FROM "CheckLog" WHERE kind=\u0027url\u0027 AND "value" LIKE \u0027%phish%\u0027`));
c("الرابط: المضيف حصراً — الرمز المسرب اختفى", phish.length === 1 && phish[0].value === "phish.example.com", true);
const ph = (await raw(`SELECT "value" FROM "CheckLog" WHERE kind=\u0027phone\u0027`))[0];
c("الرقم: مقنّع بآخر 4", ph.value === "••••••6543", true);
const safe = (await raw(`SELECT "value" FROM "CheckLog" WHERE kind=\u0027url\u0027 AND "value"=\u0027safe-site.example\u0027`));
c("الرابط النظيف بلا مسار لم يُمس", safe.length === 1, true);
const exp = (await raw(`SELECT COUNT(*) AS c FROM "CheckLog" WHERE "expiresAt" IS NOT NULL`))[0];
c("كل الصفوف أصبحت بانتهاء احتفاظ", Number(exp.c) === 4, true);
const rep = (await raw(`SELECT "description","status" FROM "BlackmailReport" WHERE "reference"=\u0027AB-T346XT\u0027`))[0];
c("البلاغ: وصفه وحاله كاملان (لا حذف لا تحويل)", rep.description.includes("الحفظ الكامل") && rep.status === "received", true);
const cnt = (await raw(`SELECT COUNT(*) AS c FROM "CheckLog"`))[0];
c("صفر صفوف محذوفة (تنقية لا حذف)", Number(cnt.c) === 4, true);
console.log(`════ ترحيل v346: ${ok} ناجح، ${bad} فاشل ════`);
await db.$disconnect();
process.exit(bad === 0 ? 0 : 1);
'

echo "── 5) هجرة الدليل النصي إلى التشفير (dry-run ثم apply) ──"
DATABASE_URL="$MIG_DB" bun scripts/v346-migrate-evidence.ts 2>&1 | tail -2
DATABASE_URL="$MIG_DB" bun scripts/v346-migrate-evidence.ts --apply 2>&1 | tail -2
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
import { decryptEvidence, evidenceKeyRing } from "@/lib/blackmail/evidence-crypto";
const db = new PrismaClient();
const row = await db.evidenceFile.findFirst();
const okRow = row && row.encVersion >= 1;
const ring = evidenceKeyRing();
const plain = okRow ? decryptEvidence(Buffer.from(row.data), row.encVersion, ring) : null;
const expected = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4,5,6,7,8]);
console.log(okRow && plain?.equals(expected) ? "  ✓ الدليل المشفر يعيد البايتات الأصلية بالضبط (حفظ كامل)" : "  ✗ فشل تحقق البايتات");
await db.$disconnect();
process.exit(okRow && plain?.equals(expected) ? 0 : 1);
'
