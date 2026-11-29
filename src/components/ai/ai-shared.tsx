"use client";

/**
 * عناصر مشتركة لقسم CYBER AI — شارات الوضع، أشرطة الدرجات، شارات المستويات.
 * الهوية الذهبية الموحدة: النموذج الحقيقي بالذهبي، والمحرك المحلي بحيادي رمادي —
 * وكلها تحافظ على صدق العرض: كل درجة موضحة كمؤشر.
 */
import { AlertTriangle, BadgeCheck, FlaskConical, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

export type AiMode = "ai" | "local";
export type EngineUsedUI = "zai" | "openai" | "local" | "deraak-private" | null | undefined;

/** شارة وضع التشغيل — تصرح بأمانة بمصدر النتيجة والمحرك الذي أجاب فعلاً */
export function ModeBadge({ mode, engine, className }: { mode: AiMode | undefined; engine?: EngineUsedUI; className?: string }) {
  if (!mode) return null;
  if (mode === "ai") {
    const isOpenai = engine === "openai";
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold", isOpenai ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" : "border-primary/40 bg-primary/10 text-amber-300", className)}>
        <BadgeCheck className="size-3.5" aria-hidden />
        {engine === "deraak-private" ? "DERAAK AI — نموذج توليدي خاص" : isOpenai ? "تحليل بنموذج OpenAI GPT حقيقي" : "تحليل بنموذج ذكاء اصطناعي حقيقي"}
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border border-zinc-500/40 bg-zinc-500/10 px-2.5 py-0.5 text-[11px] font-extrabold text-zinc-300", className)}>
      <FlaskConical className="size-3.5" aria-hidden />
      وضع تجريبي — محرك قواعد محلي
    </span>
  );
}

export const ENGINE_STORAGE_KEY = "deraak-ai-engine";
export type EngineChoice = "auto" | "openai";

/** محدد محرك الذكاء الاصطناعي — اختيار صادق يُحفظ محلياً على جهاز المستخدم */
export function EngineSelector({ value, onChange }: { value: EngineChoice; onChange: (v: EngineChoice) => void }) {
  const opts: Array<{ id: EngineChoice; label: string; hint: string }> = [
    { id: "auto", label: "محلي — مجاني", hint: "قواعد درعك المحلية، دون استدعاء خارجي" },
    { id: "openai", label: "OpenAI GPT", hint: "يتطلب مفتاحاً مضبوطاً على الخادم" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="اختيار محرك الذكاء الاصطناعي">
      <span className="text-xs font-bold text-muted-foreground">محرك الذكاء الاصطناعي:</span>
      <div className="inline-flex overflow-hidden rounded-lg border border-primary/30">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            title={o.hint}
            onClick={() => onChange(o.id)}
            className={cn(
              "px-3 py-1.5 text-xs font-extrabold transition-colors duration-200",
              value === o.id ? "bg-primary/20 text-amber-200" : "bg-transparent text-muted-foreground hover:bg-primary/10 hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export const LEVEL_COLORS: Record<string, { text: string; bg: string; border: string; bar: string }> = {
  low: { text: "text-emerald-300", bg: "bg-emerald-500/10", border: "border-emerald-500/40", bar: "bg-emerald-400" },
  medium: { text: "text-amber-300", bg: "bg-amber-500/10", border: "border-amber-500/40", bar: "bg-amber-400" },
  high: { text: "text-orange-300", bg: "bg-orange-500/10", border: "border-orange-500/40", bar: "bg-orange-400" },
  urgent: { text: "text-red-300", bg: "bg-red-500/10", border: "border-red-500/40", bar: "bg-red-400" },
};

export const LEVEL_LABELS_AR: Record<string, string> = {
  low: "منخفضة",
  medium: "متوسطة",
  high: "مرتفعة",
  urgent: "عاجلة",
};

/** شارة مستوى الخطورة بألوان دلالية */
export function LevelBadge({ level, label }: { level: string; label?: string }) {
  const c = LEVEL_COLORS[level] ?? LEVEL_COLORS.low;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold", c.border, c.bg, c.text)}>
      <AlertTriangle className="size-3.5" aria-hidden />
      {label ?? LEVEL_LABELS_AR[level] ?? level}
    </span>
  );
}

/** شريط درجة 0-100 */
export function ScoreBar({ score, barColor, label }: { score: number; barColor?: string; label?: string }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground">
        <span>{label ?? "درجة المؤشر"}</span>
        <span className="font-mono" dir="ltr">
          {score}/100
        </span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full transition-all duration-700", barColor ?? "bg-primary")} style={{ width: `${Math.max(2, Math.min(100, score))}%` }} />
      </div>
    </div>
  );
}

/** لافتة الحكم المبدئي */
export function VerdictBanner({ verdict, title, note }: { verdict: "safe" | "suspicious" | "dangerous"; title: string; note?: string }) {
  const map = {
    safe: { cls: "border-emerald-500/40 bg-emerald-500/10", icon: ShieldCheck, text: "text-emerald-300", sub: "text-emerald-200/80" },
    suspicious: { cls: "border-amber-500/40 bg-amber-500/10", icon: AlertTriangle, text: "text-amber-300", sub: "text-amber-200/80" },
    dangerous: { cls: "border-red-500/40 bg-red-500/10", icon: AlertTriangle, text: "text-red-300", sub: "text-red-200/80" },
  } as const;
  const v = map[verdict];
  const Icon = v.icon;
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border p-4", v.cls)} role="status">
      <Icon className={cn("mt-0.5 size-6 shrink-0", v.text)} aria-hidden />
      <div className="min-w-0">
        <p className={cn("text-base font-extrabold", v.text)}>{title}</p>
        {note && <p className={cn("mt-1 text-xs leading-relaxed", v.sub)}>{note}</p>}
      </div>
    </div>
  );
}

/** حاوية قسم نتيجة موحدة */
export function ResultCard({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
        {icon}
        {title}
      </p>
      <div className="mt-3">{children}</div>
    </div>
  );
}

/** ملاحظة الحدود والصدق — تظهر مع كل نتيجة */
export function HonestNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-border/60 bg-background/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}
