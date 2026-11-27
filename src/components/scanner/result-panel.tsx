"use client";

import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Info,
  Lightbulb,
  Loader2,
  Share2,
  ShieldAlert,
  Users,
} from "lucide-react";
import type { ScanResult, CheckSeverity } from "@/lib/scanner";
import { extractHost } from "@/lib/scanner";
import { VERDICT_META, KIND_LABELS } from "@/lib/constants";
import { officialDomainBadge, officialPhoneBadge } from "@/lib/security/badges";
import { VerifiedBadge } from "@/components/scanner/verified-badge";
import { WarningCardButton } from "@/components/scanner/warning-card";
import type { WarningCardData } from "@/lib/warning-card";

const SEVERITY_STYLES: Record<CheckSeverity, { icon: typeof AlertTriangle; className: string }> = {
  high: { icon: Ban, className: "text-red-400 bg-red-500/10 ring-red-500/25" },
  medium: { icon: AlertTriangle, className: "text-amber-400 bg-amber-500/10 ring-amber-500/25" },
  low: { icon: Info, className: "text-zinc-400 bg-zinc-500/10 ring-zinc-500/25" },
  info: { icon: Info, className: "text-teal-400 bg-teal-500/10 ring-teal-500/25" },
};

export function ResultPanel({ result, loading }: { result: ScanResult | null; loading: boolean }) {
  function buildSummary(r: ScanResult): string {
    const meta = VERDICT_META[r.verdict];
    const top = r.checks.slice(0, 2).map((c) => c.title).join(" + ");
    return [
      `🛡️ تقرير فحص «درعك»`,
      `النوع: ${KIND_LABELS[r.kind]} — الحكم: ${meta.label} (${r.score}/100)`,
      top ? `أهم المؤشرات: ${top}` : "لا توجد مؤشرات خطورة",
    ].join("\n");
  }

  async function copySummary(r: ScanResult) {
    try {
      await navigator.clipboard.writeText(buildSummary(r));
      toast.success("تم نسخ ملخص الفحص 📋");
    } catch {
      toast.error("تعذر النسخ — جرب زر المشاركة");
    }
  }

  async function shareSummary(r: ScanResult) {
    const text = buildSummary(r);
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "تقرير فحص درعك 🛡️", text });
        return;
      } catch {
        return; // المستخدم ألغى المشاركة
      }
    }
    await copySummary(r);
  }

  if (loading) {
    return (
      <div
        className="mt-6 flex items-center justify-center gap-3 rounded-xl border border-border bg-card/60 p-8 text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
        <span className="font-semibold">جارٍ تحليل المؤشرات الأمنية…</span>
      </div>
    );
  }
  if (!result) return null;

  const meta = VERDICT_META[result.verdict];

  // بطاقة التحذير القابلة للمشاركة — للنتائج الخطيرة فقط (طلب الميزة)
  const warningCard: WarningCardData | null =
    result.verdict === "dangerous"
      ? {
          kindLabel: KIND_LABELS[result.kind],
          value: result.input,
          verdictLabel: meta.label,
          verdictEmoji: meta.emoji,
          hex: meta.hex,
          score: result.score,
          reasons: (() => {
            const serious = result.checks.filter((c) => c.severity === "high" || c.severity === "medium");
            return (serious.length ? serious : result.checks).slice(0, 3).map((c) => c.title);
          })(),
          advice: result.advice[0],
          scannedAt: new Date(),
        }
      : null;

  // العلامة الخضراء الرسمية — نطاق/رقم مسجل في سجل الجهات المعتمدة
  const officialBadge = (() => {
    if (result.kind === "url") {
      const h = extractHost(result.input);
      return h ? officialDomainBadge(h) : null;
    }
    if (result.kind === "phone") return officialPhoneBadge(result.input);
    return null;
  })();

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="mt-6 rounded-xl border border-border bg-card p-4 sm:p-6"
      aria-live="polite"
    >
      {/* الحكم النهائي */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-4xl" aria-hidden>{meta.emoji}</span>
          <div>
            <p className={`text-xl font-extrabold ${meta.textClassName}`}>{meta.label}</p>
            <p className="text-sm text-muted-foreground">
              نتيجة فحص {KIND_LABELS[result.kind]}
              {result.community && result.community.count > 0
                ? ` • ${result.community.count} بلاغ مجتمعي`
                : ""}
            </p>
          </div>
        </div>
        <div className="text-left" dir="ltr">
          <p className="text-3xl font-extrabold tabular-nums text-foreground">
            {result.score}
            <span className="text-sm font-medium text-muted-foreground">/100</span>
          </p>
          <p className="text-xs text-muted-foreground">درجة الخطر</p>
        </div>
      </div>

      {/* مقياس الخطر */}
      <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-muted" role="img"
        aria-label={`درجة الخطر ${result.score} من 100 — ${meta.label}`}>
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(4, result.score)}%` }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className={`h-full rounded-full ${meta.barClassName}`}
        />
      </div>

      {/* تنبيه البلاغات المجتمعية */}
      {officialBadge && (
        <div className="mt-4">
          <VerifiedBadge badge={officialBadge} />
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
            {officialBadge.description}
            {officialBadge.evidence ? ` • الأدلة: ${officialBadge.evidence}` : ""}
            <br />
            ⚖️ علامة التوثيق تعني اجتياز عملية تحقق موثقة — وليست ضماناً مطلقاً للأمان
          </p>
        </div>
      )}
      {result.community && result.community.count > 0 && (
        <div className="mt-4 flex items-start gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
          <Users className="mt-0.5 size-5 shrink-0 text-red-400" aria-hidden />
          <p className="text-sm leading-relaxed text-red-200">
            <span className="font-bold">تحذير مجتمعي:</span> تلقّينا{" "}
            <span className="font-extrabold">{result.community.count}</span> بلاغاً عن هذا العنصر —
            الأنواع: {result.community.categories.join("، ")}
          </p>
        </div>
      )}

      {/* المؤشرات المكتشفة */}
      {result.checks.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-foreground">
            <ShieldAlert className="size-4 text-amber-400" aria-hidden />
            المؤشرات المكتشفة ({result.checks.length})
          </h3>
          <ul className="space-y-2">
            {result.checks.map((check) => {
              const style = SEVERITY_STYLES[check.severity];
              const Icon = style.icon;
              return (
                <li
                  key={check.id}
                  className="flex items-start gap-3 rounded-lg border border-border/70 bg-background/40 p-3"
                >
                  <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ring-1 ${style.className}`}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-foreground">
                      {check.title}
                      {check.points > 0 && (
                        <span className="mr-2 text-xs font-semibold text-muted-foreground" dir="ltr">
                          +{check.points}
                        </span>
                      )}
                    </p>
                    {check.detail && (
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{check.detail}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* النقاط الإيجابية */}
      {result.positives.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-bold text-foreground">✦ ما يصلح لصالحه</h3>
          <ul className="space-y-1.5">
            {result.positives.map((p, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* التوصيات */}
      <div className="mt-5 rounded-lg border border-primary/25 bg-primary/5 p-4">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-primary">
          <Lightbulb className="size-4" aria-hidden />
          ماذا تفعل الآن؟
        </h3>
        <ul className="list-inside space-y-1.5">
          {result.advice.map((a, i) => (
            <li key={i} className="text-sm leading-relaxed text-foreground/90">
              • {a}
            </li>
          ))}
        </ul>
      </div>

      {/* مشاركة النتيجة */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {warningCard && (
          <WarningCardButton
            data={warningCard}
            className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-extrabold text-red-300 transition-colors hover:bg-red-500/20"
          />
        )}
        <button
          type="button"
          onClick={() => shareSummary(result)}
          className="flex items-center gap-1.5 rounded-lg bg-primary/15 px-4 py-2 text-xs font-extrabold text-primary ring-1 ring-primary/30 transition-colors hover:bg-primary/25"
        >
          <Share2 className="size-4" aria-hidden />
          شارك التحذير
        </button>
        <button
          type="button"
          onClick={() => copySummary(result)}
          className="flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-4 py-2 text-xs font-bold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
        >
          نسخ الملخص
        </button>
        <span className="text-[11px] text-muted-foreground">حذّر من حولك بملخص جاهز للإرسال</span>
      </div>
    </motion.section>
  );
}
