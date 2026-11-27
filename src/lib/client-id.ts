/**
 * معرّف مجهول ثابت لكل متصفح — أساس مزامنة سجل الفحوصات مع قاعدة بيانات درعك.
 * رقم عشوائي بلا أي بيانات شخصية: لا اسم، لا بريد، لا رقم جهاز —
 * وظيفته الوحيدة أن يستطيع الخادم إعادة «فحوصاتك أنت» دون حسابات تسجيل.
 */
const CID_KEY = "deraak-cid-v1";

function isValidCid(v: string | null): v is string {
  return Boolean(v && v.length >= 8 && v.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(v));
}

export function getClientId(): string {
  if (typeof window === "undefined") return "";
  try {
    const existing = window.localStorage.getItem(CID_KEY);
    if (isValidCid(existing)) return existing;
    const fresh =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "")
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(CID_KEY, fresh);
    return fresh;
  } catch {
    // التخزين محجوب — نولّد معرّفاً مؤقتاً للجلسة فقط (لن يتزامن السجل، والفحص يعمل)
    return `tmp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * تجديد الهوية المجهولة بالكامل — يفصل هذا المتصفح عن كل فحوصاته السابقة
 * على الخادم (فحوصات الهوية القديمة تصبح يتيمة بلا رابط بهذا المتصفح).
 */
export function resetClientId(): void {
  if (typeof window === "undefined") return;
  try {
    const fresh =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "")
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(CID_KEY, fresh);
  } catch {
    /* التخزين محجوب — المعرف المؤقت للجلسة يكفي */
  }
}
