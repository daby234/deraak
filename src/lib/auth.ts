import { createHash, randomBytes } from "node:crypto";
import type { User } from "@prisma/client";
import { db } from "@/lib/db";

/**
 * أدوات جلسات المستخدمين — مشتركة بين واجهات /api/auth.
 * مبدأ الأمان: الرمز الخام يُولَّد عشوائياً ويُسلَّم للمتصفح مرة واحدة،
 * وقاعدة البيانات تخزن تجزئة sha256 فقط — تسريب القاعدة لا يكشف الرموز.
 */

/** توليد رمز جلسة عشوائي عالي العشوائية (256 بت) */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** تجزئة الرمز قبل التخزين أو المطابقة */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** الحد الأقصى لحجم الصورة الشخصية (data URL) — الصورة تُضغط في العميل إلى 256px */
const MAX_AVATAR_LENGTH = 300_000;

/** التحقق من الصورة الاختيارية: data:image فقط ودون تجاوز الحد */
export function validateAvatar(avatar: string | null | undefined): string | null | "invalid" {
  if (avatar == null || avatar === "") return null;
  if (typeof avatar !== "string" || !avatar.startsWith("data:image/") || avatar.length > MAX_AVATAR_LENGTH) {
    return "invalid";
  }
  return avatar;
}

/** تطبيع التواصل: بريد → أحرف صغيرة، رقم هاتف → أرقام و+ فقط — مع كشف النوع */
export function normalizeContact(
  raw: string
): { ok: true; contact: string; contactType: "phone" | "email" } | { ok: false; error: string } {
  const v = (raw ?? "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) {
    return { ok: true, contact: v.toLowerCase(), contactType: "email" };
  }
  const digits = v.replace(/[\s()-]/g, "");
  if (/^\+?\d{7,15}$/.test(digits)) {
    return { ok: true, contact: digits, contactType: "phone" };
  }
  return {
    ok: false,
    error: "أدخل رقم هاتف صحيح (7 إلى 15 رقماً) أو بريداً إلكترونياً صحيحاً",
  };
}

/** إسقاط المستخدم للعميل — الحقول العامة فقط */
export function publicUser(u: User) {
  return {
    id: u.id,
    name: u.name,
    contact: u.contact,
    contactType: u.contactType,
    avatar: u.avatar ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

/** قراءة الجلسة من الترويسة x-session-token → المستخدم أو null (وتحديث آخر ظهور) */
export async function userFromRequest(req: Request): Promise<User | null> {
  const token = req.headers.get("x-session-token") ?? "";
  if (!token) return null;
  const session = await db.userSession.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session) return null;
  db.userSession
    .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined); // آخر ظهور تحسيني — تعثره لا يؤثر على الجلسة
  return session.user;
}

/** إنشاء جلسة جديدة لمستخدم وإرجاع الرمز الخام */
export async function createSession(userId: string): Promise<string> {
  const token = generateSessionToken();
  await db.userSession.create({ data: { tokenHash: hashToken(token), userId } });
  return token;
}
