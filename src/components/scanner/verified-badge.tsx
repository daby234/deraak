"use client";

import { BadgeCheck, CircleHelp, ShieldCheck, TriangleAlert, XCircle } from "lucide-react";
import type { BadgeInfo } from "@/lib/security/badges";
import { MARK_META } from "@/lib/security/scan-types";

/**
 * علامات التوثيق الأربع — الألوان والمواصفة:
 *  ✓ أخضر: تم التحقق بنجاح (الرسمي يحمل شارة الجهة المعتمدة)
 *  ⚠ أصفر: التحقق جزئي أو توجد معلومات غير مكتملة
 *  ✕ أحمر: تم اكتشاف مشكلة أو فشل التحقق
 *  ؟ رمادي: لم يتم التحقق من العنصر بعد
 * التلميح يعرض سجل التوثيق الكامل: سبب المنح، الأدلة، وقت التوثيق، إعادة المراجعة.
 */
export function VerifiedBadge({ badge, compact = false }: { badge: BadgeInfo; compact?: boolean }) {
  const styles: Record<BadgeInfo["mark"], { cls: string; icon: typeof ShieldCheck }> = {
    verified: { cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300", icon: badge.isOfficial ? BadgeCheck : ShieldCheck },
    partial: { cls: "border-amber-400/50 bg-amber-400/10 text-amber-300", icon: TriangleAlert },
    failed: { cls: "border-red-400/50 bg-red-400/10 text-red-300", icon: XCircle },
    unverified: { cls: "border-slate-400/40 bg-slate-400/10 text-slate-300", icon: CircleHelp },
  };
  const { cls, icon: Icon } = styles[badge.mark];
  const meta = MARK_META[badge.mark];

  const record = [
    `سبب المنح: ${badge.description}`,
    badge.evidence ? `الأدلة: ${badge.evidence}` : null,
    badge.verifiedAt ? `وقت التوثيق: ${new Date(badge.verifiedAt).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" })}` : null,
    badge.recheckAfter ? `إعادة المراجعة: ${new Date(badge.recheckAfter).toLocaleDateString("ar")}` : null,
    "علامة التوثيق تعني اجتياز عملية تحقق موثقة — وليست ضماناً مطلقاً للأمان",
  ].filter(Boolean).join("\n");

  return (
    <span
      title={record}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${cls}`}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{badge.label}</span>
      {!compact && badge.isOfficial && <span aria-hidden>✓</span>}
      {!compact && <span aria-hidden className="opacity-70">{meta.symbol}</span>}
    </span>
  );
}
