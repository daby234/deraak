/**
 * نظام التوثيق والعلامة الخضراء ✓ — Verified Badge System
 * ------------------------------------------------------------
 * العلامة تُمنح فقط بعد تحقق فعلي من مصدر حقيقي، بأربعة ألوان وفق المواصفة:
 *  - verified  ✓ أخضر : تم التحقق بنجاح (يشمل النطاقات/الأرقام الرسمية)
 *  - partial   ⚠ أصفر : التحقق جزئي أو توجد معلومات غير مكتملة
 *  - failed    ✕ أحمر : تم اكتشاف مشكلة أو فشل التحقق
 *  - unverified ؟ رمادي: لم يتم التحقق من العنصر بعد
 *
 * شرط أساسي: كل علامة مرتبطة بنتيجة تحقق حقيقية من الخادم —
 * تحمل سجلها (المصدر/الأدلة/الوقت/إعادة المراجعة) ولا تُعرض من التصميم وحده.
 */
import { BRANDS } from "@/lib/scanner";
import { markFromStatus, type ScanReport, type VerificationMark } from "@/lib/security/scan-types";

export interface BadgeInfo {
  mark: VerificationMark;
  label: string;
  description: string;       // سبب منح العلامة
  evidence?: string;         // نوع الأدلة المستخدمة
  verifiedAt?: string;       // تاريخ ووقت التوثيق (ISO)
  recheckAfter?: string | null; // موعد إعادة المراجعة/انتهاء الصلاحية
  brand?: string;
  isOfficial?: boolean;      // النطاق/الرقم في سجل الجهات الرسمية المعتمدة
}

/** أرقام رسمية معلنة من جهات سعودية (مصدر: قنوات الجهات الرسمية) */
export const OFFICIAL_PHONES: Array<{ key: string; label: string; note: string }> = [
  { key: "196", label: "أبشر", note: "الخدمة الآلية لأبشر" },
  { key: "911", label: "الطوارئ السعودية", note: "المركز الموحد — الرياض والشرقية" },
  { key: "999", label: "الشرطة", note: "رقم الطوارئ الرسمي" },
  { key: "998", label: "الهلال الأحمر", note: "الإسعاف الوطني" },
  { key: "900", label: "STC", note: "خدمة العملاء الرسمية" },
  { key: "1100", label: "موبايلي", note: "خدمة العملاء الرسمية" },
  { key: "959", label: "زين", note: "خدمة العملاء الرسمية" },
];

/** آخر أرقام الهاتف للمقارنة (نفس منطق مطابقة المحرك) */
function phoneKey(v: string): string {
  const digits = v.replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

/** هل هذا رقم رسمي موثق؟ */
export function officialPhoneBadge(value: string): BadgeInfo | null {
  const key = phoneKey(value);
  for (const p of OFFICIAL_PHONES) {
    if (phoneKey(p.key) === key || p.key === key) {
      return {
        mark: "verified",
        isOfficial: true,
        label: `رقم رسمي موثق — ${p.label}`,
        description: `${p.key} هو الرقم الرسمي المعلن لـ${p.label} (${p.note})`,
        evidence: "مطابقة رقمية مباشرة في سجل الأرقام الرسمية المعلنة للجهات السعودية",
        brand: p.label,
      };
    }
  }
  return null;
}

/** هل هذا نطاق رسمي معتمد لعلامة معروفة؟ */
export function officialDomainBadge(host: string): BadgeInfo | null {
  const h = host.replace(/^www\./, "");
  const parts = h.split(".");
  const candidates = new Set<string>([h]);
  if (parts.length > 2) candidates.add(parts.slice(-2).join("."));
  if (parts.length > 3) candidates.add(parts.slice(-3).join("."));
  for (const brand of BRANDS) {
    for (const d of brand.official) {
      if (candidates.has(d) || h === d || h.endsWith("." + d)) {
        return {
          mark: "verified",
          isOfficial: true,
          label: `نطاق رسمي معتمد — ${brand.name}`,
          description: `${d} هو النطاق الرسمي المسجل لعلامة «${brand.name}» في سجل درعك للجهات المعتمدة`,
          evidence: `مطابقة مباشرة في سجل النطاقات الرسمية المعتمدة لدرعك (${brand.official.join("، ")})`,
          brand: brand.name,
        };
      }
    }
  }
  return null;
}

/**
 * استخرج العلامة المناسبة من تقرير الفحص الشامل — بكل سجل التوثيق.
 * الخريطة الكاملة للألوان الأربعة على مستوى التقرير:
 *  - علامة رسمية → ✓ أخضر (نطاق رسمي)
 *  - badge verified → ✓ أخضر (اجتياز كامل)
 *  - badge partial → ⚠ أصفر (تحقق جزئي)
 *  - حكم dangerous بلا علامة → ✕ أحمر (مشاكل موثقة)
 *  - حكم suspicious بلا علامة → ⚠ أصفر (مؤشرات غير مكتملة)
 *  - حكم safe بلا علامة → ؟ رمادي (التغطية غير مكتملة — لا توثيق)
 */
export function badgeFromReport(report: ScanReport): BadgeInfo | null {
  const impersonation = report.tests.find((t) => t.id === "impersonation");
  const recheck = report.tests
    .map((t) => t.recheckAfter)
    .filter((x): x is string => Boolean(x))
    .sort()[0] ?? null;

  if (report.badge === "official") {
    return {
      mark: "verified",
      isOfficial: true,
      label: `نطاق رسمي معتمد${report.badgeBrand ? ` — ${report.badgeBrand}` : ""}`,
      description:
        impersonation?.detail ?? "النطاق مسجل في سجل الجهات الرسمية المعتمدة لدرعك",
      evidence: impersonation?.evidence ?? "مطابقة في سجل النطاقات الرسمية لدرعك",
      verifiedAt: report.scannedAt,
      recheckAfter: recheck,
      brand: report.badgeBrand,
    };
  }
  if (report.badge === "verified") {
    return {
      mark: "verified",
      label: "تم التحقق من سلامته ✓",
      description: "اجتاز الفحص الشامل بكل اختباراته التسعة دون أي مؤشر خطر ودون اختبار متعذر",
      evidence: `اجتياز ${report.coverage.executed}/${report.coverage.total} اختباراً بدرجة ${report.score}/100 بلا أي مؤشر خطر`,
      verifiedAt: report.scannedAt,
      recheckAfter: recheck,
    };
  }
  if (report.badge === "partial") {
    return {
      mark: "partial",
      label: "تحقق جزئي ⚠",
      description: "لا مؤشرات خطر، لكن بعض الاختبارات لم تكتمل — لا يُعد توثيقاً كاملاً",
      evidence: `اجتياز ${report.coverage.executed}/${report.coverage.total} اختباراً — تغطية جزئية`,
      verifiedAt: report.scannedAt,
      recheckAfter: recheck,
    };
  }
  // بلا علامة من المحرك — الحكم يحدد اللون
  if (report.verdict === "dangerous") {
    return {
      mark: "failed",
      label: "لم يجتز التحقق ✕",
      description: "رُصدت مؤشرات خطورة موثقة أثناء الفحص — راجع أسباب الاشتباه بالتفصيل",
      evidence: `فشل ${report.tests.filter((t) => markFromStatus(t.status) === "failed").length} اختباراً من أصل ${report.coverage.total} (الدرجة ${report.score}/100)`,
      verifiedAt: report.scannedAt,
    };
  }
  if (report.verdict === "suspicious") {
    return {
      mark: "partial",
      label: "مؤشرات تحتاج حذر ⚠",
      description: "توجد مؤشرات خطر أو معلومات غير مكتملة — التوثيق جزئي ولا يمنح علامة نجاح",
      evidence: `درجة ${report.score}/100 مع تغطية ${report.coverage.executed}/${report.coverage.total}`,
      verifiedAt: report.scannedAt,
    };
  }
  // safe لكن التغطية غير مكتملة → لا توثيق
  return {
    mark: "unverified",
    label: "لم يتم التحقق كاملاً ؟",
    description: "النتيجة إيجابية لكن بعض الاختبارات لم تُنفَّذ — لا تُمنح علامة توثيق حتى تكتمل التغطية",
    evidence: `تغطية ${report.coverage.executed}/${report.coverage.total} فقط`,
    verifiedAt: report.scannedAt,
  };
}
