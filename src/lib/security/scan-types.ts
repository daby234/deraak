/**
 * أنواع وثوابت الفحص الشامل المشتركة بين الخادم والواجهة —
 * بلا أي استيرادات Node حتى يمكن استخدامها في مكونات العميل.
 */

export type TestStatus = "pass" | "warn" | "fail" | "error" | "skipped";

/** علامات التوثيق الأربع (المواصفة الرسمية):
 *  verified   ✓ أخضر  — تم التحقق بنجاح
 *  partial    ⚠ أصفر  — التحقق جزئي أو توجد معلومات غير مكتملة
 *  failed     ✕ أحمر  — تم اكتشاف مشكلة أو فشل التحقق
 *  unverified ؟ رمادي — لم يتم التحقق من العنصر بعد
 */
export type VerificationMark = "verified" | "partial" | "failed" | "unverified";

/** خريطة حتماً من حالة الاختبار إلى العلامة — تُستخدم في الخادم والواجهة معاً
 *  حتى لا تُبنى أي علامة على التصميم وحده */
export function markFromStatus(status: TestStatus): VerificationMark {
  switch (status) {
    case "pass":
      return "verified";     // ✓ نجح التحقق
    case "warn":
      return "partial";      // ⚠ جزئي/معلومات غير مكتملة
    case "fail":
      return "failed";       // ✕ مشكلة موثقة
    case "error":
    case "skipped":
      return "unverified";   // ؟ لم يتم التحقق
  }
}

export const MARK_META: Record<
  VerificationMark,
  { label: string; symbol: string; hex: string }
> = {
  verified: { label: "تم التحقق بنجاح", symbol: "✓", hex: "#36b37e" },
  partial: { label: "تحقق جزئي — معلومات غير مكتملة", symbol: "⚠", hex: "#e5c779" },
  failed: { label: "مشكلة موثقة — فشل التحقق", symbol: "✕", hex: "#e5484d" },
  unverified: { label: "لم يتم التحقق بعد", symbol: "؟", hex: "#9299a6" },
};

export interface TestResult {
  id: string;
  label: string;
  status: TestStatus;
  weight: number;       // ما أُضيف فعلاً للدرجة
  maxWeight: number;    // أقصى وزن لهذا الاختبار
  detail: string;       // شرح عربي للنتيجة (سبب العلامة)
  sources: string[];    // معرفات المصادر المستخدمة (مصدر التحقق)
  durationMs: number;
  ageDays?: number | null; // عمر النطاق بالأيام (اختبار domain_age فقط) — يستخدم للتحقق المتقاطع
  evidence?: string;       // نوع الأدلة المستخدمة (سجل التوثيق)
  recheckAfter?: string | null; // موعد إعادة المراجعة/انتهاء صلاحية التوثيق (ISO)
}

export type RiskTier = "low" | "limited" | "medium" | "high" | "critical";

/** الأبعاد الثلاثة لتفصيل الخطورة — من get_final_verdict في محرك المستخدم
 * (structural_risk / content_risk / intel_risk) بمقابل عربي موحد */
export type DimensionId = "structure" | "content" | "intel";

export interface RiskDimension {
  id: DimensionId;
  label: string;      // بنية الرابط / محتوى الصفحة / استخبارات التهديدات
  description: string; // شرح مختصر يظهر تحت العنوان
  score: number;      // ما أضافه هذا البعد فعلاً للدرجة
  max: number;        // أقصى وزن ممكن لهذا البعد
  executed: number;   // عدد اختبارات البعد المنفذة فعلاً
  total: number;      // إجمالي اختبارات البعد
}

export type BadgeLevel = "official" | "verified" | "partial";

export interface ScanReport {
  url: string;
  host: string;
  score: number; // 0-100
  tier: RiskTier;
  verdict: "safe" | "suspicious" | "dangerous";
  overall: string;       // الحالة الأمنية العامة
  recommendation: string; // التوصية النهائية
  tests: TestResult[];
  reasons: string[];     // أسباب الاشتباه
  sources: Array<{ id: string; name: string; url: string; count: number; fetchedAt: string }>;
  badge: BadgeLevel | null;
  badgeBrand?: string;
  scannedAt: string;     // ISO — تاريخ ووقت التوثيق لكل الاختبارات
  durationMs: number;
  coverage: { executed: number; errored: number; skipped: number; total: number };
  dimensions?: RiskDimension[]; // تقسيم الخطورة على الأبعاد الثلاثة (التقارير القديمة بلا هذا الحقل)
  cacheHit?: boolean;
}

export const TIER_META: Record<RiskTier, { label: string; hex: string }> = {
  low: { label: "خطورة منخفضة", hex: "#36b37e" },
  limited: { label: "خطورة محدودة", hex: "#e5c779" },
  medium: { label: "خطورة متوسطة", hex: "#c9a34a" },
  high: { label: "خطورة مرتفعة", hex: "#de8440" },
  critical: { label: "خطورة حرجة", hex: "#e5484d" },
};
