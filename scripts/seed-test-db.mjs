// تهيئة قاعدة بيانات الاختبار المؤقتة — v3.4.1 تكامل
// حسابات اختبار بمفاتيح معروفة داخل DB مؤقتة حصراً — لا علاقة بقاعدة الإنتاج
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { hash as argon2Hash } from "@node-rs/argon2";

const db = new PrismaClient();
const sha = (s) => createHash("sha256").update(s).digest("hex");

async function main() {
  // تنظيف أي بقايا سابقة (قاعدة اختبار حصراً)
  await db.teamInvite.deleteMany();
  await db.userSession.deleteMany();
  await db.ownerSession.deleteMany();
  await db.user.deleteMany();
  await db.ownerAccount.deleteMany();

  const pw = await argon2Hash("TestOwner#341Pass");
  await db.ownerAccount.create({ data: { label: "مالك الاختبار", passwordHash: pw } });

  const mkUser = async (data) =>
    db.user.create({
      data: { name: data.name, username: data.username, passwordHash: await argon2Hash(data.password), ...data.extra },
      select: { id: true, username: true },
    });

  const ali = await mkUser({ name: "علي التجريبي", username: "ali_test", password: "AliUser#341Pass" });
  const mod = await mkUser({
    name: "مشرف التجريبي", username: "mod_test", password: "ModUser#341Pass",
    extra: { role: "moderator", promotedAt: new Date() }, // بلا TOTP — يُقيَّم عبر المسار الحقيقي في الاختبار
  });
  const admin = await mkUser({
    name: "مدير التجريبي", username: "admin_test", password: "AdminUser#341Pass",
    extra: { role: "admin", promotedAt: new Date() },
  });

  // جلسات معروفة: عادية / مشرف بmfa / مشرف بلا mfa / مدير بmfa
  const mkSession = async (userId, raw, mfa) =>
    db.userSession.create({
      data: {
        tokenHash: sha(raw), userId, expiresAt: new Date(Date.now() + 86400_000),
        mfaVerifiedAt: mfa ? new Date() : null,
      },
    });

  await mkSession(ali.id, "ALI_TOKEN_1", false);
  await mkSession(mod.id, "MOD_MFA_TOKEN", true);
  await mkSession(mod.id, "MOD_NOMFA_TOKEN", false);
  await mkSession(admin.id, "ADMIN_MFA_TOKEN", true);

  console.log(JSON.stringify({ ok: true, ali: ali.id, mod: mod.id, admin: admin.id }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
