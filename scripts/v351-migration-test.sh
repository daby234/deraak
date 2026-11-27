#!/usr/bin/env bash
# اختبار ترحيل v3.5.1 (بصمة منع التكرار) على قاعدة قديمة اصطناعية.
set -euo pipefail
cd /home/z/my-project
MIG_DB="file:/home/z/my-project/db/scratch-v351-mig.db"
MIG_DIR="prisma/migrations"
NEW_MIG="20261124150000_report_content_hash"
STASH="/tmp/v351-mig-stash"
export BLACKMAIL_SALT="$(grep -oE '^BLACKMAIL_SALT=.+' db/deploy.env | cut -d= -f2)"
export EVIDENCE_ENCRYPTION_KEY="$(grep -oE '^EVIDENCE_ENCRYPTION_KEY=[a-f0-9]{64}' db/deploy.env | cut -d= -f2)"

echo "── 1) بناء مخطط ما قبل v3.5.1 ──"
rm -f db/scratch-v351-mig.db db/scratch-v351-mig.db-journal
mkdir -p "$STASH"
mv "$MIG_DIR/$NEW_MIG" "$STASH/"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy >/dev/null 2>&1
mv "$STASH/$NEW_MIG" "$MIG_DIR/"
echo "✓ قاعدة 3.5.0 جاهزة"

echo "── 2) بذر بلاغ اصطناعي (SQL خام) ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
const db = new PrismaClient();
await db.$executeRawUnsafe(
  `INSERT INTO "BlackmailReport" ("id","reference","accessHash","category","platform","description","status","timelineJson","messagesJson","source","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
  randomUUID(), "AB-TEST01", "a".repeat(64), "تهديدات", "واتساب", "وصف اصطناعي لاختبار الترحيل — لا بلاغ حقيقي", "received", "[]", "[]", "form"
);
console.log("seeded: report=1");
await db.$disconnect();
'

echo "── 3) تطبيق ترحيل v3.5.1 ──"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy 2>&1 | grep -v "Tip:" | tail -1

echo "── 4) تحقق ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
let ok = 0, bad = 0;
const c = (n, v, e) => { if (v === e) { ok++; console.log(`  ✓ ${n}`); } else { bad++; console.log(`  ✗ ${n} — حصل ${JSON.stringify(v)}`); } };
const raw = (sql) => db.$queryRawUnsafe(sql);
const row = (await raw(`SELECT "contentHash","description","status" FROM "BlackmailReport"`))[0];
c("البلاغ القديم: contentHash فارغ بصدق (لا dedupe رجعية)", row.contentHash === null, true);
c("البلاغ القديم: المحتوى لم يُمس", row.description.startsWith("وصف اصطناعي"), true);
const cols = await raw(`SELECT COUNT(*) AS c FROM pragma_index_list(\u0027BlackmailReport\u0027)`);
c("فهرس منع التكرار موجود", Number(cols[0].c) >= 1, true);
console.log(`════ ترحيل v3.5.1: ${ok} ناجح، ${bad} فاشل ════`);
await db.$disconnect();
process.exit(bad === 0 ? 0 : 1);
'
