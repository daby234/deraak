#!/usr/bin/env bash
# اختبار ترحيل v3.5.0 (الجنائية الرقمية) على قاعدة قديمة اصطناعية غير فارغة.
# 1) قاعدة بمخطط ما قبل v3.5.0 (مع ترحيلات حتى v3.4.6) + أدلة وبلاغات اصطناعية.
# 2) تطبيق ترحيل 20261124140000 → تحقق: جداول جديدة + أعمدة فارغة بصدق + صفر فقدان.
set -euo pipefail
cd /home/z/my-project

MIG_DB="file:/home/z/my-project/db/scratch-v350-mig.db"
MIG_DIR="prisma/migrations"
NEW_MIG="20261124140000_forensics_v350"
STASH="/tmp/v350-mig-stash"
export BLACKMAIL_SALT="$(grep -oE '^BLACKMAIL_SALT=.+' db/deploy.env | cut -d= -f2)"
export EVIDENCE_ENCRYPTION_KEY="$(grep -oE '^EVIDENCE_ENCRYPTION_KEY=[a-f0-9]{64}' db/deploy.env | cut -d= -f2)"

echo "── 1) إخفاء ترحيل v3.5.0 مؤقتاً وبناء مخطط v3.4.6 ──"
rm -f db/scratch-v350-mig.db db/scratch-v350-mig.db-journal
mkdir -p "$STASH"
mv "$MIG_DIR/$NEW_MIG" "$STASH/"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy >/dev/null 2>&1
mv "$STASH/$NEW_MIG" "$MIG_DIR/"
echo "✓ قاعدة v3.4.6 جاهزة"

echo "── 2) بذر بيانات v3.4.6 اصطناعية (بما فيها دليل مشفر ببصمة محسوبة يدوياً) ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
import { randomUUID, createHash } from "node:crypto";
const db = new PrismaClient();
import { createCipheriv, randomBytes, getAuthTag } from "node:crypto";
// SQL خام حصراً — العميل الحالي يعرف أعمدة v3.5.0 الغائبة في المخطط القديم
const key = Buffer.from(process.env.EVIDENCE_ENCRYPTION_KEY, "hex");
const plain = Buffer.from("PNG-like synthetic evidence payload v350", "utf8");
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, iv);
cipher.setAAD(Buffer.from("deraak-evidence-v1"));
const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
const blob = Buffer.concat([iv, ct, cipher.getAuthTag()]);
const sha = createHash("sha256").update(plain).digest("hex");
await db.$executeRawUnsafe(
  `INSERT INTO "EvidenceFile" ("id","vaultKeyHash","fileName","mimeType","sizeBytes","category","data","encVersion","uploadedAt") VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
  randomUUID(), "b".repeat(64), "synthetic-v346.png", "image/png", plain.length, "صورة", blob, 1
);
await db.$executeRawUnsafe(`INSERT INTO "CheckLog" ("id","kind","value","verdict","score","createdAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`, randomUUID(), "message", "رسالة محلَّلة — المحتوى محفوظ محلياً على جهاز صاحبه حصراً", "safe", 3);
console.log(`seeded(raw-sql): evidence=1 مشفر وبصمة ${sha.slice(0, 8)}… checkLog=1`);
await db.$disconnect();
'


echo "── 3) تطبيق ترحيل v3.5.0 ──"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy 2>&1 | grep -v "Tip:" | tail -2

echo "── 4) تحقق الإضافية والحفظ ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
let ok = 0, bad = 0;
const c = (n, v, e) => { if (v === e) { ok++; console.log(`  ✓ ${n}`); } else { bad++; console.log(`  ✗ ${n} — حصل ${JSON.stringify(v)}`); } };
const raw = async (sql) => db.$queryRawUnsafe(sql);
const tbl = (await raw(`SELECT COUNT(*) AS c FROM sqlite_master WHERE type=\u0027table\u0027 AND name IN (\u0027EvidenceCustodyEvent\u0027,\u0027ForensicTimelineEvent\u0027)`))[0];
c("الجدولان الجديدان أنشئا", Number(tbl.c) === 2, true);
const row = (await raw(`SELECT "sha256","metaJson","encVersion" FROM "EvidenceFile"`))[0];
c("الدليل القديم: البصمة فارغة بصدق (لم تُقس وقت الاستلام — لا إعادة حساب زائفة)", row.sha256 === null && row.metaJson === null, true);
c("الدليل القديم: التشفير لم يُمس", row.encVersion === 1, true);
const cl = (await raw(`SELECT COUNT(*) AS c FROM "CheckLog"`))[0];
c("صفر فقدان في CheckLog", Number(cl.c) === 1, true);
const cu = (await raw(`SELECT COUNT(*) AS c FROM "EvidenceCustodyEvent"`))[0];
c("سلسلة العهدة تبدأ فارغة (لا أحداث مختلقة خلفياً)", Number(cu.c) === 0, true);
console.log(`════ ترحيل v3.5.0: ${ok} ناجح، ${bad} فاشل ════`);
await db.$disconnect();
process.exit(bad === 0 ? 0 : 1);
'
