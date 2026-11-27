#!/usr/bin/env bun
/**
 * ترقية مستخدم إلى دور إشرافي — أداة تشغيلية بلا واجهة.
 * الاستخدام:
 *   bun scripts/promote-admin.mjs <username> [admin|moderator]
 * المثال:
 *   bun scripts/promote-admin.mjs deraak-admin admin
 * الحساب يجب أن يكون مسجلاً مسبقاً من الواجهة (حساب جديد بالمعرف وكلمة المرور).
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const [username, role = "admin"] = process.argv.slice(2);

if (!username || !["admin", "moderator", "user"].includes(role)) {
  console.error("الاستخدام: bun scripts/promote-admin.mjs <username> [admin|moderator|user]");
  process.exit(1);
}

const user = await db.user.findUnique({ where: { username: username.toLowerCase() } });
if (!user) {
  console.error(`لا مستخدم بالمعرف «${username}» — سجّل الحساب من الواجهة أولاً.`);
  process.exit(1);
}

await db.user.update({ where: { id: user.id }, data: { role } });
// v3.3.7 — أي تغيير دور يبطل كل الجلسات القائمة: الجلسة القديمة صدرت قبل الدور
// الجديد وبلا ضمان MFA للدور الإشرافي، فلا ترقية صامتة ولا تظل جلسة ديمotion فعالة.
await db.userSession.updateMany({
  where: { userId: user.id, revokedAt: null },
  data: { revokedAt: new Date() },
});
console.log(`تم: ${username} أصبح ${role === "user" ? "مستخدماً عادياً" : role === "admin" ? "مديراً (admin)" : "مشرفاً (moderator)"}.`);
console.log("أُبطلت كل جلساته القائمة — سيدخل من جديد وسيُطلب منه التحقق بخطوتين.");
console.log("الخطوة التالية: سجّل دخوله من واجهة التطبيق (كلمة مرور → تحدٍّ TOTP) ثم افتح #security-admin للوحة الأمن والإشراف.");
await db.$disconnect();
