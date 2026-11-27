"use client";

/**
 * التحليل الأمني الشامل — تقرير استشاري لنظام أو شبكة يصفها المستخدم.
 * مبني على سيناريو خبير الأمن السيبراني: نقاط الضعف، التهديدات، التوصيات،
 * أدوات الفحص، أساسيات الاستجابة، ومعايير الامتثال الملائمة.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookLock,
  ClipboardList,
  Loader2,
  ScanSearch,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { HonestNote, ModeBadge, ResultCard, type AiMode, type EngineChoice, type EngineUsedUI } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
interface AnalysisResponse {
  mode: AiMode;
  engine?: EngineUsedUI;
  note?: string;
  executive_summary: string;
  weaknesses: Array<{ title: string; detail: string; severity: "low" | "medium" | "high" }>;
  threats: Array<{ title: string; detail: string }>;
  recommendations: Array<{ title: string; detail: string }>;
  tools: Array<{ name: string; purpose: string }>;
  response_basics: string[];
  compliance: Array<{ standard: string; why: string }>;
  caveats: string[];
  disclaimer: string;
}

const SEVERITY_LABELS: Record<string, { text: string; cls: string }> = {
  high: { text: "مرتفعة", cls: "border-red-500/40 bg-red-500/10 text-red-300" },
  medium: { text: "متوسطة", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  low: { text: "منخفضة", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
};

const QUICK_TARGETS = [
  "موقع ويب لعرض خدماتي مع لوحة تحكم إدارية",
  "شبكة واي فاي في مكتب صغير مع راوتر واحد و5 أجهزة",
  "حساباتي على منصات التواصل (انستغرام وواتساب وتيليجرام)",
  "متجر إلكتروني صغير يستقبل مدفوعات",
];

export function AiSecurityAnalysis({ engine = "auto" }: { engine?: EngineChoice }) {
  const [target, setTarget] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResponse | null>(null);

  async function getAnalysis(t?: string) {
    const desc = (t ?? target).trim();
    if (desc.length < 10) {
      setError("صف نظامك أو بيئتك بجملة على الأقل (10 أحرف فأكثر)");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: desc, engine, consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر إعداد التحليل — أعد المحاولة");
        return;
      }
      setResult(data as AnalysisResponse);
      toast.success("تقرير التحليل الأمني جاهز");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <ScanSearch className="size-4 text-cyan-300" aria-hidden />
          التحليل الأمني الشامل — نقاط ضعفك قبل أن يجدها غيرك
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          صف نظامك أو شبكتك أو بيئتك الرقمية بلغة عادية، وستحصل على تقرير استشاري يشمل: نقاط الضعف المحتملة بدرجات
          خطورتها، التهديدات الأكثر احتمالاً، توصيات مرتبة بالأولوية، أدوات الفحص المناسبة، أساسيات الاستجابة
          للحوادث، ومعايير الامتثال الملائمة لحالتك.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="أمثلة جاهزة">
          {QUICK_TARGETS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setTarget(q)}
              disabled={loading}
              className="rounded-full border border-border bg-background/60 px-3 py-1.5 text-[11px] font-bold text-muted-foreground transition-colors hover:border-cyan-500/40 hover:text-foreground disabled:opacity-60"
            >
              {q}
            </button>
          ))}
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-sa-target" className="text-sm font-bold">صف نظامك أو بيئتك</Label>
          <Textarea
            id="ai-sa-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="مثال: خادم ويب عليه موقع شركتي ومتجر صغير، قاعدة بيانات، ولوحة تحكم — المستخدمون حوالي 200 شخص شهرياً…"
            rows={4}
            maxLength={3000}
            className="mt-1.5 text-sm"
          />
        </div>

        <ExternalConsentRow id="consent-analysis" checked={consent} onChange={setConsent} />

        <Button
          type="button"
          onClick={() => void getAnalysis()}
          disabled={loading || target.trim().length < 10}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ إعداد التقرير…" : "أعد التحليل الأمني"}
        </Button>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
      </div>

      <LocalModeBadge privacyLocal={(result as { privacyLocal?: boolean } | null)?.privacyLocal} />
      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <ResultCard title="الملخص التنفيذي" icon={<ScanSearch className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <ModeBadge mode={result.mode} engine={result.engine} />
              </div>
              {result.note && <HonestNote>{result.note}</HonestNote>}
              <p className="text-sm leading-relaxed text-foreground/90">{result.executive_summary}</p>

              {/* نقاط الضعف */}
              {result.weaknesses.length > 0 && (
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground">
                    <AlertTriangle className="size-3.5 text-amber-400" aria-hidden />
                    نقاط الضعف المحتملة
                  </p>
                  <ul className="mt-2 space-y-2">
                    {result.weaknesses.map((w, i) => {
                      const sev = SEVERITY_LABELS[w.severity] ?? SEVERITY_LABELS.low;
                      return (
                        <li key={i} className="rounded-lg border border-border/60 bg-background/50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-extrabold text-foreground">{w.title}</p>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${sev.cls}`}>
                              خطورة {sev.text}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{w.detail}</p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* التهديدات */}
              {result.threats.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">التهديدات الأكثر احتمالاً</p>
                  <ul className="mt-2 space-y-2">
                    {result.threats.map((t, i) => (
                      <li key={i} className="rounded-lg border border-border/60 bg-background/50 p-3">
                        <p className="text-sm font-extrabold text-foreground">{t.title}</p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.detail}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* التوصيات */}
              {result.recommendations.length > 0 && (
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground">
                    <ClipboardList className="size-3.5 text-cyan-400" aria-hidden />
                    توصيات مرتبة بالأولوية
                  </p>
                  <ol className="mt-2 space-y-2">
                    {result.recommendations.map((r, i) => (
                      <li key={i} className="flex gap-3 rounded-lg border border-border/60 bg-background/50 p-3">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-[11px] font-extrabold text-cyan-300">
                          {i + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-foreground">{r.title}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{r.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* أدوات الفحص */}
              {result.tools.length > 0 && (
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground">
                    <Wrench className="size-3.5 text-cyan-400" aria-hidden />
                    أدوات فحص مناسبة لحالتك
                  </p>
                  <ul className="mt-2 space-y-2">
                    {result.tools.map((t, i) => (
                      <li key={i} className="rounded-lg border border-border/60 bg-background/50 p-3">
                        <p className="text-sm font-extrabold text-cyan-300" dir="auto">{t.name}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t.purpose}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* أساسيات الاستجابة */}
              {result.response_basics.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">إذا وقع حادث — أولويات الاستجابة:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.response_basics.map((b, i) => (
                      <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-foreground/85">
                        <span className="text-cyan-400">→</span>
                        {b}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* الامتثال */}
              {result.compliance.length > 0 && (
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground">
                    <BookLock className="size-3.5 text-cyan-400" aria-hidden />
                    معايير ملائمة لحالتك
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {result.compliance.map((c, i) => (
                      <li key={i} className="rounded-lg border border-border/60 bg-background/50 p-2.5">
                        <span className="text-xs font-extrabold text-amber-200" dir="auto">{c.standard}</span>
                        <span className="text-xs leading-relaxed text-muted-foreground"> — {c.why}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </ResultCard>

          {result.caveats.length > 0 && <HonestNote>{result.caveats.join(" ")}</HonestNote>}
          <HonestNote>{result.disclaimer}</HonestNote>
        </motion.div>
      )}
    </div>
  );
}
