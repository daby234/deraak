#!/usr/bin/env bash
# اختبار ترحيل v3.4.5 على قاعدة قديمة اصطناعية غير فارغة (scratch حصراً).
# 1) يبني قاعدة بمخطط ما قبل v3.4.5 (كل الترحيلات إلا الأخير).
# 2) يبذر بيانات قديمة اصطناعية عبر SQL خام (عميل Prisma الجديد يتوقع العمود
#    الجديد فلا يصلح للبذر على المخطط القديم).
# 3) يطبق الترحيل الجديد ثم يتحقق من النتائج الموثقة عبر SQL خام أيضاً.
# الاستخدام: bash scripts/v345-migration-test.sh
set -euo pipefail
cd /home/z/my-project

MIG_DB="file:/home/z/my-project/db/scratch-v345-mig.db"
MIG_DIR="prisma/migrations"
NEW_MIG="20261124100000_add_team_invite_target_user"
STASH="/tmp/v345-mig-stash"

echo "── 1) إخفاء ترحيل v3.4.5 مؤقتاً وبناء مخطط قديم ──"
rm -f db/scratch-v345-mig.db db/scratch-v345-mig.db-journal
mkdir -p "$STASH"
mv "$MIG_DIR/$NEW_MIG" "$STASH/"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy >/dev/null 2>&1
mv "$STASH/$NEW_MIG" "$MIG_DIR/"
echo "✓ قاعدة قديمة جاهزة (بدون ترحيل v3.4.5)"

echo "── 2) بذر بيانات قديمة اصطناعية (SQL خام) ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
const db = new PrismaClient();
const h = (t) => createHash("sha256").update(`deraak-invite:${t}`).digest("hex");
const tok = () => randomBytes(32).toString("base64url");
const px = "x".repeat(60);
const inv = (role, uname, status, exp) => db.$executeRawUnsafe(
  `INSERT INTO "TeamInvite" ("id","tokenHash","role","targetUsername","status","createdAt","expiresAt") VALUES (?,?,?,?,?,CURRENT_TIMESTAMP,?)`,
  randomUUID(), h(tok()), role, uname, status, exp
);
await db.$executeRawUnsafe(`INSERT INTO "User" ("id","name","username","contact","contactType","passwordHash","role","status","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, randomUUID(), "قديم-أ", "old_alice", "a@t.invalid", "email", px, "user", "active");
await db.$executeRawUnsafe(`INSERT INTO "User" ("id","name","username","contact","contactType","passwordHash","role","status","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, randomUUID(), "قديم-ب", "old_bob", "b@t.invalid", "email", px, "user", "active");
const future = new Date(Date.now() + 864e5).toISOString();
const past = new Date(Date.now() - 864e5).toISOString();
await inv("moderator", "old_alice", "pending", future);            // موجود → ربط
await inv("admin", "ghost_old_member", "pending", future);          // غير موجود → إلغاء
await inv("admin", "old_bob", "accepted", future);                  // مستهلكة → تُرك
await inv("moderator", "old_bob", "cancelled", future);             // ملغاة → تُرك
await inv("moderator", "old_bob", "pending", past);                 // منتهية معلقة لحساب موجود → ربط ثم expire خامل
console.log("seeded invites = " + await db.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "TeamInvite"`).then(r => Number(r[0].c)));
await db.$disconnect();
'

echo "── 3) تطبيق ترحيل v3.4.5 ──"
DATABASE_URL="$MIG_DB" bunx prisma migrate deploy 2>&1 | grep -v "Tip:" | tail -2

echo "── 4) تحقق النتائج (SQL خام) ──"
DATABASE_URL="$MIG_DB" bun -e '
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
let ok = 0, bad = 0;
const c = (n, v, e) => { if (v === e) { ok++; console.log(`  ✓ ${n}`); } else { bad++; console.log(`  ✗ ${n} — حصل ${JSON.stringify(v)} توقع ${JSON.stringify(e)}`); } };
const q = async (sql) => (await db.$queryRawUnsafe(sql))[0];
const alice = await q(`SELECT "targetUserId","status" FROM "TeamInvite" WHERE "targetUsername"=\u0027old_alice\u0027 AND "status"=\u0027pending\u0027`);
const ghost = await q(`SELECT "status","resolvedAt" FROM "TeamInvite" WHERE "targetUsername"=\u0027ghost_old_member\u0027`);
const acc = await q(`SELECT "targetUserId" FROM "TeamInvite" WHERE "targetUsername"=\u0027old_bob\u0027 AND "status"=\u0027accepted\u0027`);
const can = await q(`SELECT "targetUserId","resolvedAt" FROM "TeamInvite" WHERE "targetUsername"=\u0027old_bob\u0027 AND "status"=\u0027cancelled\u0027 AND "resolvedAt" IS NULL`);
const exp = await q(`SELECT "targetUserId","status" FROM "TeamInvite" WHERE "targetUsername"=\u0027old_bob\u0027 AND "expiresAt" < CURRENT_TIMESTAMP`);
c("دعوة المعلقة لحساب موجود ارتبطت targetUserId", alice?.targetUserId != null, true);
c("دعوة الحساب غير الموجود أُلغيت صراحةً مع زمن فصل", ghost?.status === "cancelled" && ghost?.resolvedAt != null, true);
c("دعوة المستهلكة بقيت بلا ربط جديد (توثيق كما هي)", acc?.targetUserId ?? null, null);
c("الدعوات الملغاة سابقاً لم تُلمس", can?.targetUserId ?? null, null);
c("المنتهية المعلقة لحساب موجود ارتبطت أيضاً (expire خامل لاحقاً)", exp?.targetUserId != null, true);
const idx = await q(`SELECT COUNT(*) AS c FROM sqlite_master WHERE type=\u0027index\u0027 AND name=\u0027TeamInvite_targetUserId_idx\u0027`);
c("فهرس targetUserId أُنشئ", Number(idx.c) === 1, true);
const nullPending = Number((await db.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "TeamInvite" WHERE "status"=\u0027pending\u0027 AND "targetUserId" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP`))[0].c);
c("لا دعوة معلقة نشطة بلا ربط متبقية", nullPending, 0);
console.log(`════ ترحيل: ${ok} ناجح، ${bad} فاشل ════`);
await db.$disconnect();
process.exit(bad === 0 ? 0 : 1);
'
