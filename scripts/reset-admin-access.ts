/**
 * reset-admin-access.ts — إعادة تعيين وصول الحساب الإشرافي deraak_admin تسليمًا نظيفًا:
 * - كلمة مرور جديدة مولدة عشوائيًا، مُشفّرة بأسلوب التطبيق الرسمي حصراً (argon2 عبر hashPassword).
 * - totpEnabledAt=null: أول دخول يفرض تهيئة التحقق بخطوتين (QR + تأكيد) ثم الجلسة بعلامة mfaVerified.
 * - إبطال كل الجلسات القديمة إن وجدت (إعادة تعيين اعتماد = إبطال جلسات، سياسة التطبيق نفسها).
 * لا يطبع إلا الكلمة الجديدة — لا يلمس أي حساب آخر ولا أي بيانات بلاغات.
 */
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { randomBytes } from "node:crypto";

const username = "deraak_admin";
const password = `Deraak-${randomBytes(9).toString("base64url")}`;
const hash = await hashPassword(password);

const u = await db.user.update({
  where: { username },
  data: { passwordHash: hash, totpEnabledAt: null },
  select: { id: true, username: true, role: true },
});
const revoked = await db.userSession.updateMany({
  where: { userId: u.id, revokedAt: null },
  data: { revokedAt: new Date() },
});

console.log(`ACCOUNT:${u.username} ROLE:${u.role}`);
console.log(`SESSIONS_REVOKED:${revoked.count}`);
console.log(`PASSWORD:${password}`);
await db.$disconnect();
