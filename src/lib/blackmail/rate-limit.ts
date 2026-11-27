/**
 * محدد معدل خاص بمركز مكافحة الابتزاز — v3.4.6: خلايا مشتركة ذرية عبر القاعدة.
 *
 * التغيير الجوهري عن v3.4.5-: كانت كل الحدود خرائط داخل الذاكرة — في نشر
 * متعدد العمليات يُتجاوز السقف بالتوازي وينهار عند تعطل القاعدة بلا صدق.
 * الآن:
 * - المفاتيح بصمات HMAC للعنوان حصراً — لا IP خام في القاعدة أو المفاتيح.
 * - المسارات الحرجة أمنياً صارمة fail-closed: تعطل الخلفية المشتركة = رفض 503
 *   مؤقت (بلا محاولات غير محدودة أبداً) — تقديم البلاغ وتخمين رموز الحذف/التتبع.
 * - القرائات المتسامحة (تتبع/خزانة) تخفض للذاكرة بشكل موثق عند التعطل — لا حجب
 *   عشوائي للضحايا في القراءة.
 * - معالجة الإدارة (رموز الحذف) تظل fail-closed بالكامل حتى في فحص الحجب.
 */
import type { RateVerdict } from "@/lib/security/rate-limit";
import { limitKeyedShared, limitKeyedSharedStrict, peekKeyedSharedStrict, type StrictRateVerdict } from "@/lib/auth/rate-limit";
import { ipHash } from "@/lib/auth/ip";

/** دمج نافذتين — التعطل يغلب، والتجاوز يرفع أطول انتظار */
function combine(a: StrictRateVerdict, b: StrictRateVerdict): StrictRateVerdict {
  if (a.unavailable || b.unavailable) return a.unavailable ? a : b;
  if (!a.allowed || !b.allowed) {
    return { allowed: false, retryAfterSec: Math.max(a.retryAfterSec ?? 60, b.retryAfterSec ?? 60) };
  }
  return { allowed: true };
}

/** بصمة العنوان — unknown للبلا هوية يُتجمع في سقف واسع منفصل (واقع NAT) */
async function keyOf(ip: string, prefix: string): Promise<string> {
  const h = await ipHash(ip);
  return `${prefix}:${h ?? "deployment-unknown"}`;
}

/**
 * تقديم بلاغ أو طلب مساندة: 3 خلال الدقيقة و6 خلال 10 دقائق لكل عنوان —
 * v3.4.6: خلية مشتركة صارمة — تعطل القاعدة يرفض آمناً (بلا سقف مفتوح).
 */
export async function checkSubmitRate(ip: string): Promise<StrictRateVerdict> {
  const minute = await limitKeyedSharedStrict(await keyOf(ip, "bm-submit:m1"), 3, 60_000);
  const window = await limitKeyedSharedStrict(await keyOf(ip, "bm-submit:w10"), 6, 10 * 60_000);
  return combine(minute, window);
}

/**
 * تتبع البلاغ: 15 خلال الدقيقة و60 خلال 10 دقائق — أرحم من التقديم؛ خلية
 * مشتركة متسامحة (تعطل الخلفية يخفض للذاكرة — قراءة لا تُحجب عشوائياً).
 */
export async function checkTrackRate(ip: string): Promise<StrictRateVerdict> {
  const minute = await limitKeyedShared(await keyOf(ip, "bm-track:m1"), 15, 60_000);
  const window = await limitKeyedShared(await keyOf(ip, "bm-track:w10"), 60, 10 * 60_000);
  return combine(minute, window);
}

/**
 * عمليات خزانة الأدلة (رفع/قراءة/حذف): 30 خلال الدقيقة — متسامحة كالقرائات.
 */
export async function checkVaultRate(ip: string): Promise<StrictRateVerdict> {
  return limitKeyedShared(await keyOf(ip, "bm-vault:m1"), 30, 60_000);
}

/** محاولات إدارة البلاغ: 8 خلال الدقيقة و30 خلال 10 دقائق — صارمة (رموز حساسة) */
export async function checkManageRate(ip: string): Promise<StrictRateVerdict> {
  const minute = await limitKeyedSharedStrict(await keyOf(ip, "bm-manage:m1"), 8, 60_000);
  const window = await limitKeyedSharedStrict(await keyOf(ip, "bm-manage:w10"), 30, 10 * 60_000);
  return combine(minute, window);
}

/**
 * تسجيل فشل تحقق (رمز خاطئ/مرجع غير موجود) — 8 فشلات خلال 15 دقيقة تحجب
 * الخدمة: خلية مشتركة صارمة — تخمين رموز الحذف لا يقبل عدّاداً لكل عملية.
 */
export async function recordManageFailure(ip: string): Promise<void> {
  await limitKeyedSharedStrict(await keyOf(ip, "bm-manage-fail:m15"), 8, 15 * 60_000);
}

/**
 * هل صاحب هذا العنوان محجوب بسبب تخمين متكرر؟ fail-closed: تعطل الخلفية
 * المشتركة يعني رفض المحاولات مؤقتاً — لا فتح سقف تخمين عند العطل.
 */
export async function manageGuessBlocked(ip: string): Promise<boolean> {
  const v = await peekKeyedSharedStrict(await keyOf(ip, "bm-manage-fail:m15"), 8, 15 * 60_000);
  if (v.unavailable) {
    console.warn("[rate-limit] manage guess-check unavailable — failing CLOSED (temporary refusal)");
    return true;
  }
  return !v.allowed;
}
