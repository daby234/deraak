/**
 * v3.4.4 — ربط المستخدم بحدث اتصاله بصدق موثق:
 *
 * - الأحداث الجديدة تحمل userId مباشرة (رابط قوي).
 * - الأحداث القديمة (قبل الترحيل) بلا userId — الربط عبر بصمة المعرف فقط
 *   يُعلَّم legacy-identifier: قد يخطئ إن تغير اسم المستخدم أو تعددت المعرفات،
 *   فلا يُقدَّم كيقين أبداً — وسم صريح في الواجهة والتدقيق.
 * - التحقق من ملكية الحدث للمستخدم المختار (ضد IDOR) خادمي حصراً — العميل
 *   لا يحدد أي ربط حساس.
 * - لا محاولة أبداً لإعادة بناء عنوان خام من بصمة HMAC أو قناع — تعذر
 *   فك التشفير يعني «غير قابل للاستعادة» بلا تجاوز.
 */
import { db } from "@/lib/db";
import { identifierHash } from "./rate-limit";

export type IpLinkage = "user-id" | "legacy-identifier" | "none";

export interface UserIpEvent {
  id: string;
  createdAt: Date;
  success: boolean;
  kind: string;
  linkage: IpLinkage;
  ipHash: string | null;
  ipEnc: boolean; // هل توجد نسخة مشفرة قابلة للاستعادة؟
  ipMask: string | null;
}

/**
 * آخر حدث اتصال قابل للعرض لمستخدم — الأحداث المربوطة بـ userId أولاً؛
 * وعند غيابها نهائياً يُقبل حدث قديم عبر بصمة المعرف مع وسم الإرث.
 */
export async function findLatestUserIpEvent(userId: string, username: string | null): Promise<UserIpEvent | null> {
  const linked = await db.loginAttempt.findFirst({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  let legacy: Awaited<ReturnType<typeof db.loginAttempt.findFirst>> = null;
  if (username) {
    const identH = await identifierHash(username);
    legacy = await db.loginAttempt.findFirst({
      where: { identifierHash: identH },
      orderBy: { createdAt: "desc" },
    });
  }

  const pick = linked ?? legacy;
  if (!pick) return null;
  const linkage: IpLinkage = linked ? "user-id" : "legacy-identifier";
  return {
    id: pick.id,
    createdAt: pick.createdAt,
    success: pick.success,
    kind: pick.kind,
    linkage,
    ipHash: pick.ipHash,
    ipEnc: Boolean(pick.ipEnc),
    ipMask: pick.ipMask,
  };
}

/**
 * التحقق الخادمي من أن حدث الدخول يخص فعلاً المستخدم المختار — بوابة
 * كل كشف/حظر من الحدث: userId المباشر أولاً، والإرث عبر بصمة المعرف
 * (بوسم legacy) — أي حدث لا يثبت ربطه يُرفض بلا كشف.
 */
export async function verifyAttemptOwnership(
  userId: string,
  username: string | null,
  attemptId: string
): Promise<{ ok: true; linkage: IpLinkage; attempt: Awaited<ReturnType<typeof db.loginAttempt.findUnique>> } | { ok: false; reason: string }> {
  const attempt = await db.loginAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) return { ok: false, reason: "حدث الاتصال غير موجود" };

  if (attempt.userId === userId) return { ok: true, linkage: "user-id", attempt };

  if (attempt.userId === null && username) {
    const identH = await identifierHash(username);
    if (attempt.identifierHash === identH) return { ok: true, linkage: "legacy-identifier", attempt };
  }

  return { ok: false, reason: "حدث الاتصال لا يخص هذا المستخدم — رُفض الكشف (ضد IDOR)" };
}

/** خريطة حالة الحظر للعرض الصادق — نشط / منتهي / لا حظر */
export function mapBanState(
  ban: { expiresAt: Date | null } | null
): "banned-active" | "banned-expired" | "not-banned" {
  if (!ban) return "not-banned";
  return !ban.expiresAt || ban.expiresAt.getTime() > Date.now() ? "banned-active" : "banned-expired";
}
