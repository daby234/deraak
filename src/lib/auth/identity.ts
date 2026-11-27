import type { User } from "@prisma/client";
import { db } from "@/lib/db";

/**
 * الهوية والصلاحيات — أدوات مشتركة بين كل واجهات المصادقة والإدارة.
 * مبدأ لا يُخرق: هوية المستخدم تُقرأ من جلسة الخادم (كوكي) حصراً؛ أي معرف
 * قادم من العميل يُعامل كبيانات غير موثوقة ولا يعامل أبداً كإثبات ملكية.
 */

// ===== معرف الدخول (username) =====

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const RESERVED = new Set([
  "admin", "administrator", "deraak", "cyberguard", "root", "system", "moderator",
  "support", "security", "official", "team", "help", "api", "null", "undefined",
]);

export interface UsernameCheck {
  ok: boolean;
  normalized?: string;
  error?: string;
}

/** تطبيع معرف الدخول: يُخزَّن بأحرف صغيرة لضمان فريدية غير حساسة للحالة */
export function checkUsername(raw: string): UsernameCheck {
  const v = (raw ?? "").trim();
  if (!USERNAME_RE.test(v)) {
    return { ok: false, error: "المعرف 3-32 محرفاً: حروف لاتينية وأرقام وشرطة سفلية فقط" };
  }
  const normalized = v.toLowerCase();
  if (RESERVED.has(normalized)) {
    return { ok: false, error: "هذا المعرف محجوز — اختر غيره" };
  }
  return { ok: true, normalized };
}

// ===== تطبيع التواصل (هاتف/بريد للاستعادة والعرض) =====

export function normalizeContact(raw: string): { ok: true; contact: string; contactType: "phone" | "email" } | { ok: false; error: string } {
  const v = (raw ?? "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) {
    return { ok: true, contact: v.toLowerCase(), contactType: "email" };
  }
  const digits = v.replace(/[\s()-]/g, "");
  if (/^\+?\d{7,15}$/.test(digits)) {
    return { ok: true, contact: digits, contactType: "phone" };
  }
  return { ok: false, error: "أدخل رقم هاتف صحيح (7 إلى 15 رقماً) أو بريداً إلكترونياً صحيحاً" };
}

// ===== إسقاط المستخدم للعميل — بلا هاشات ولا أي بيانات حساسة =====

export function publicUser(u: User) {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    contact: u.contact,
    contactType: u.contactType,
    avatar: u.avatar ?? null,
    role: u.role,
    status: u.status,
    phoneVerified: u.phoneVerifiedAt != null,
    hasPassword: u.passwordHash != null,
    createdAt: u.createdAt.toISOString(),
  };
}

// ===== البحث عن المستخدم بمعرف الدخول =====

/**
 * الدخول اليدوي يتطلب معرف مستخدم أو هاتف موثق — البريد ليس معرف دخول
 * (يُستخدم لاستعادة كلمة المرور وحسابات Google فقط).
 */
export async function findUserByIdentifier(identifier: string): Promise<User | null> {
  const v = (identifier ?? "").trim();
  if (!v) return null;
  if (USERNAME_RE.test(v)) {
    const byName = await db.user.findUnique({ where: { username: v.toLowerCase() } });
    if (byName) return byName;
  }
  const digits = v.replace(/[\s()-]/g, "");
  if (/^\+?\d{7,15}$/.test(digits)) {
    const byPhone = await db.user.findFirst({
      where: { contact: digits, contactType: "phone", phoneVerifiedAt: { not: null } },
    });
    if (byPhone) return byPhone;
  }
  return null;
}

// ===== حرّاس الصلاحيات لكل واجهة خادمية =====

export function isModeratorOrAdmin(u: User | null | undefined): boolean {
  return u?.role === "admin" || u?.role === "moderator";
}

export function isAdmin(u: User | null | undefined): boolean {
  return u?.role === "admin";
}

/** رسالة موحدة لغير المصرّح — لا تكشف وجود المورد ولا سبب الرفض التفصيلي */
export function forbidden(): { error: string } {
  return { error: "غير مصرّح — هذه الصفحة للمشرفين المدربين حصراً" };
}
