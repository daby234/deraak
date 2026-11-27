import type { ScanKind, Verdict } from "@/lib/scanner";

/** أنواع الاحتيال المتاحة في نموذج الإبلاغ */
export const CATEGORIES = [
  "انتحال جهة حكومية",
  "انتحال بنك أو محفظة",
  "انتحال شركة اتصالات أو شركة",
  "جوائز وسحوبات وهمية",
  "شحن ورسوم وهمية",
  "استرداد مبالغ كاذب",
  "عروض وخصومات مزيفة",
  "أخرى",
] as const;

export const KIND_LABELS: Record<ScanKind, string> = {
  url: "رابط",
  phone: "رقم هاتف",
  message: "رسالة",
};

export const VERDICT_META: Record<
  Verdict,
  { label: string; emoji: string; className: string; textClassName: string; barClassName: string; hex: string }
> = {
  safe: {
    label: "آمن نسبياً",
    emoji: "✅",
    className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    textClassName: "text-emerald-400",
    barClassName: "bg-emerald-500",
    hex: "#36b37e",
  },
  suspicious: {
    label: "مشبوه",
    emoji: "⚠️",
    className: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    textClassName: "text-amber-400",
    barClassName: "bg-amber-500",
    hex: "#c9a34a",
  },
  dangerous: {
    label: "خطر",
    emoji: "🚨",
    className: "bg-red-500/15 text-red-400 border-red-500/30",
    textClassName: "text-red-400",
    barClassName: "bg-red-500",
    hex: "#e5484d",
  },
};

/** أمثلة جاهزة لتجربة سريعة */
export const SAMPLES: Record<ScanKind, { value: string; label: string }> = {
  url: { value: "http://absher-verify.tk/update-info", label: "رابط ينتحل أبشر" },
  phone: { value: "+966500000000", label: "رقم بلُغ عنه مسبقاً" },
  message: {
    value:
      "مبروك! فزت بجائزة 25000 ريال من سحب stc السنوي. لإستلام الجائزة أدخل بياناتك البنكية ورقم الهوية خلال 24 ساعة عبر الرابط: http://stc-prizes.win/claim",
    label: "رسالة جائزة وهمية",
  },
};
