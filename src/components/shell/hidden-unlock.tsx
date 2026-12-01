"use client";

/**
 * حالة الوحدات الإشرافية — v3.3.6 (إصلاح أمني):
 * أُزيلت نهائياً كلمات الفتح الصلبة العميلية (كانت سابقاً TRIGGER_KEYWORD و
 * ABUSE_TRIGGER_KEYWORD في حزمة المتصفح) وجلسة sessionStorage للفتح.
 * رؤية اللوحات الآن مشتقة من الخادم حصراً عبر /api/me/role: دور صريح
 * (admin/moderator/authority) + تحقق بخطوتين مفعّل + حالة نشطة.
 * هذه الرؤية اتجاهية فقط — الإذن الحقيقي يتحقق خادمياً في كل مسار، فحتى
 * من يستدعي الـAPI مباشرة بلا جلسة إشرافية يُرفض (401) بغضّ النظر عن الواجهة.
 */

const ACCESS_EVENT = "deraak:access-changed";

export interface SupervisorAccess {
  authenticated: boolean;
  role: string | null;
  /** لوحة إدارة التوثيق + إحصاءات المنصة */
  canAdmin: boolean;
  /** لوحة بلاغات الابتزاز */
  canAbuse: boolean;
  /** بوابة الجهة التجريبية */
  canAuthority: boolean;
  /** v3.3.7 — دور إشرافي بجلسة بلا ضمان عامل ثانٍ (دخول Google مثلاً):
   *  الواجهة توجه صاحبه لتفعيل التحقق بخطوتين من الإعدادات بدل إخفاء صامت —
   *  لا حبس بلا طريق: يكمل التفعيل فيُرفع مؤشر الجلسة الخادمي وتعود اللوحات. */
  needsTotpEnrollment: boolean;
}

const ANON: SupervisorAccess = {
  authenticated: false,
  role: null,
  canAdmin: false,
  canAbuse: false,
  canAuthority: false,
  needsTotpEnrollment: false,
};

let cached: SupervisorAccess | null = null;
let inflight: Promise<SupervisorAccess> | null = null;

/** الجولة الأخيرة المعروفة (ذاكرة فقط — لا sessionStorage للصلاحيات) */
export function getSupervisorAccess(): SupervisorAccess {
  return cached ?? ANON;
}

/** جلب الدور من الخادم وتحديث الذاكرة + بث الحدث لإعادة رسم أي واجهة معنية */
export async function refreshSupervisorAccess(): Promise<SupervisorAccess> {
  if (typeof window === "undefined") return ANON;
  if (!inflight) {
    inflight = fetch("/api/me/role", { cache: "no-store", signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.json() : ANON))
      .then((j: SupervisorAccess) => {
        cached = {
          authenticated: !!j.authenticated,
          role: j.role ?? null,
          canAdmin: !!j.canAdmin,
          canAbuse: !!j.canAbuse,
          canAuthority: !!j.canAuthority,
          needsTotpEnrollment: !!j.needsTotpEnrollment,
        };
        window.dispatchEvent(new CustomEvent(ACCESS_EVENT));
        return cached;
      })
      .catch(() => {
        cached = ANON;
        window.dispatchEvent(new CustomEvent(ACCESS_EVENT));
        return ANON;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** الاشتراك بتغيّر حالة الوصول (أي واجهة تعرض عناصر محمية) */
export function subscribeUnlock(cb: () => void): () => void {
  window.addEventListener(ACCESS_EVENT, cb);
  window.addEventListener("focus", cb);
  return () => {
    window.removeEventListener(ACCESS_EVENT, cb);
    window.removeEventListener("focus", cb);
  };
}
