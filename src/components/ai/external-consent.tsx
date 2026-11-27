"use client";

import { Info } from "lucide-react";

/**
 * v3.4.6 — صف موافقة المعالجة الخارجية — نمط موحّد لكل أدوات الذكاء الاصطناعي.
 * الافتراضي غير مفعّل: التحليل محلي حصراً داخل خادم درعك بلا أي إرسال.
 * التفعيل = إذن صريح يشرح أن المحتوى سيُعالج خارجياً — ويتمايز تماماً عن
 * أي موافقة تخزين أو إحالة (كل موافقة قرار مستقل).
 */
export function ExternalConsentRow({
  checked,
  onChange,
  id,
  label = "أسمح بإرسال المحتوى الذي أُدخله إلى مزود ذكاء اصطناعي خارجي للمعالجة الاختيارية — دون تفعيل يبقى التحليل محلياً على خادم درعك بالكامل",
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  id: string;
  label?: string;
}) {
  return (
    <label htmlFor={id} className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-amber-400"
      />
      <span className="text-[11px] font-bold leading-relaxed text-foreground">
        <Info className="ml-1 inline size-3.5 text-primary" aria-hidden />
        {label}
      </span>
    </label>
  );
}

/** شريط حالة صادق — يظهر فوق النتيجة لبيان مصدر التحليل الفعلي */
export function LocalModeBadge({ privacyLocal }: { privacyLocal?: boolean }) {
  if (!privacyLocal) return null;
  return (
    <div className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold text-emerald-300">
      🔒 وضع الخصوصية المحلي: لم يُرسل أي جزء من محتواك لأي خدمة خارجية — التحليل بقواعد درعك الداخلية.
    </div>
  );
}
