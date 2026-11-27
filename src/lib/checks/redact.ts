/**
 * v3.4.6 — خصوصية سجل الفحوصات: لا محتوى خام للحساس في القاعدة.
 *
 * القاعدة المطبقة:
 * - الرسائل: لا يُخزَّن أي حرف من محتواها إطلاقاً — خلاصة بنائية فقط (عدد
 *   الروابط/الأرقام/الطول). تاريخ المستخدم للمحادثات يعيش محلياً في جهازه
 *   (localStorage) ويتمايز بوضوح عن المخزن الخادمي.
 * - الروابط: يُخزَّن المضيف (host) حصراً — المسار/الاستعلام قد يحمل رموز
 *   جلسات أو معرفات، فلا يدخل القاعدة أبداً.
 * - الأرقام: تُقنَّع — آخر 4 أرقام ظاهرة فقط.
 * - موافقة التخزين التفصيلي اختيارية غير مفعلة في هذه الإصدار: الطريق متاح
 *   (قيمة opt-in مستقبلية) لكن الافتراضي تنقية كاملة — الخيار الأكثر خصوصية
 *   والأبعد عن أي كشف.
 * - احتفاظ: صفوف CheckLog تحمل expiresAt — أي صف ينتهي يُحذف خاملًا عند أول
 *   لمسة على السجل (نقطة الفحص/القائمة) وبمسح دوري خفيف — حذف حقيقي لا وسم.
 */

export interface StoredCheck {
  /** القيمة النقية القابلة للتخزين — بلا أي محتوى رسالة خام */
  value: string;
  /** خلاصة بنائية آمنة (JSON) — null لغير الرسائل */
  summary: string | null;
}

/** عدد أيام الاحتفاظ الافتراضي — env يعدّله، السقف 365 والسقف الأدنى 1 */
export function checkLogRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const n = Math.floor(Number(env.CHECKLOG_RETENTION_DAYS ?? "30"));
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(365, n);
}

export function checkLogExpiryFrom(env: NodeJS.ProcessEnv = process.env): Date {
  return new Date(Date.now() + checkLogRetentionDays(env) * 86_400_000);
}

/** استخراج المضيف من نص رابط/قيمة url — بلا مسار ولا استعلام ولا بيانات دخول */
export function hostOnlyOf(value: string): string {
  let v = value.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `http://${v}`;
  try {
    const u = new URL(v);
    return u.host.toLowerCase();
  } catch {
    return "مضيف-غير-صالح";
  }
}

/**
 * v3.6.1 — منقّي عميق لتقرير الفحص الشامل قبل تخزينه: كل نص رابط داخل الحقل
 * أو التفاصيل (سلاسل التوجيه، أدلة الاختبارات...) ينزل إلى مضيفه حصراً —
 * لا مسار ولا استعلام ولا بيانات دخول تدخل القاعدة (نفس سياسة CheckLog).
 */
export function sanitizeReportForStorage<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(/https?:\/\/[^\s"'<>）)】]+/gi, (m) => hostOnlyOf(m)) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeReportForStorage(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = sanitizeReportForStorage(v);
    return out as unknown as T;
  }
  return value;
}

/** قناع رقم: آخر 4 أرقام ظاهرة فقط — كفاية للتعرف الذاتي بلا كشف كامل */
export function maskedPhoneOf(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 4 ? `••••••${digits.slice(-4)}` : "••••••••••";
}

/** خلاصة بنائية للرسالة — لا نص إطلاقاً */
export function messageSummaryOf(value: string): string {
  const urls = (value.match(/https?:\/\/\S+/gi) ?? []).length;
  const phones = (value.match(/(?:\+?\d[\d\s-]{7,}\d)/g) ?? []).length;
  return JSON.stringify({ type: "message", chars: value.length, urls, phones });
}

/**
 * التنقية الموحّدة قبل أي كتابة في CheckLog — الرسالة لا تدخل نصاً مهما كان
 * طولها، والرابط يدخل بمضيفه حصراً، والرقم مقنّعاً.
 */
export function redactForStorage(kind: "url" | "phone" | "message", value: string): StoredCheck {
  if (kind === "message") {
    return { value: "رسالة محلَّلة — المحتوى محفوظ محلياً على جهازك حصراً", summary: messageSummaryOf(value) };
  }
  if (kind === "phone") {
    return { value: maskedPhoneOf(value), summary: null };
  }
  return { value: hostOnlyOf(value), summary: null };
}
