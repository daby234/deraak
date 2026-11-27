"use client";

/**
 * كاشف التهديدات الذكي — رابط / رقم هاتف / رسالة.
 * يجمع محرك الفحص المحلي الحقيقي (نفسه في تبويبات الفحص) مع قراءة سياقية
 * من النموذج اللغوي، ويعرض الأسباب والمؤشرات بوضوح مع شارة صادقة للوضع.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Bot,
  Loader2,
  MessageSquareText,
  Phone,
  Radar,
  Link2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { getClientId } from "@/lib/client-id";
import { navigateToSection } from "@/lib/ai/handoff";
import { HonestNote, ModeBadge, ResultCard, ScoreBar, VerdictBanner, type AiMode } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
type Kind = "url" | "phone" | "message";

interface DetectResponse {
  mode: AiMode;
  kind: Kind;
  verdict: "safe" | "suspicious" | "dangerous";
  score: number;
  checks: Array<{ id: string; title: string; detail?: string; severity: string; points: number }>;
  positives: string[];
  advice: string[];
  aiSummary: string | null;
  aiTechnique: string | null;
  aiIndicators: string[];
  disclaimer: string;
}

const KINDS: Array<{ id: Kind; label: string; icon: React.ReactNode; placeholder: string }> = [
  { id: "url", label: "رابط", icon: <Link2 className="size-4" aria-hidden />, placeholder: "الصق الرابط هنا — مثال: https://…", },
  { id: "phone", label: "رقم هاتف", icon: <Phone className="size-4" aria-hidden />, placeholder: "الرقم بصيغته الكاملة — مثال: +967…", },
  { id: "message", label: "رسالة نصية", icon: <MessageSquareText className="size-4" aria-hidden />, placeholder: "الصق نص الرسالة المشبوهة هنا…", },
];

const VERDICT_TITLES: Record<DetectResponse["verdict"], string> = {
  safe: "لا مؤشرات خطر جوهرية على الأرجح",
  suspicious: "مشبوه — مؤشرات تحتاج حذراً",
  dangerous: "خطر — تجنب التعامل مع هذا المحتوى",
};

export function AiThreatDetector() {
  const [kind, setKind] = useState<Kind>("message");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DetectResponse | null>(null);

  async function analyze() {
    const c = content.trim();
    if (c.length < 3) {
      setError(kind === "message" ? "الصق نص الرسالة أولاً" : kind === "url" ? "الصق الرابط أولاً" : "اكتب الرقم أولاً");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, content: c, clientId: getClientId(), consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر التحليل — أعد المحاولة");
        return;
      }
      setResult(data as DetectResponse);
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  const current = KINDS.find((k) => k.id === kind)!;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <Radar className="size-4 text-cyan-300" aria-hidden />
          كاشف التهديدات — رابط، رقم، أو رسالة كاملة
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          يدمج محرك الفحص الأساسي للمنصة مع قراءة سياقية بالذكاء الاصطناعي: أسباب الاشتباه، مستوى الخطورة،
          والأسلوب المستخدم (انتحال جهة، جوائز وهمية، ضغط زمني…).
        </p>

        {/* اختيار النوع */}
        <div role="tablist" aria-label="نوع المحتوى المفحوص" className="mt-4 flex gap-1.5">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="tab"
              aria-selected={kind === k.id}
              onClick={() => {
                setKind(k.id);
                setResult(null);
                setError(null);
              }}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${
                kind === k.id ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40" : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {k.icon}
              {k.label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-detect-input" className="text-sm font-bold">
            {kind === "url" ? "الرابط المفحوص" : kind === "phone" ? "الرقم المفحوص" : "الرسالة المفحوصة"}
          </Label>
          {kind === "message" ? (
            <Textarea
              id="ai-detect-input"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={current.placeholder}
              rows={4}
              maxLength={4000}
              className="mt-1.5 text-sm"
            />
          ) : (
            <Input
              id="ai-detect-input"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={current.placeholder}
              dir="ltr"
              maxLength={2000}
              className="mt-1.5 font-mono text-sm"
            />
          )}
        </div>

        <ExternalConsentRow id="consent-detect" checked={consent} onChange={setConsent} />

        <Button
          type="button"
          onClick={() => void analyze()}
          disabled={loading || !content.trim()}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ التحليل…" : "حلل بذكاء اصطناعي"}
        </Button>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* النتيجة */}
      <LocalModeBadge privacyLocal={(result as { privacyLocal?: boolean } | null)?.privacyLocal} />
      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <VerdictBanner
            verdict={result.verdict}
            title={VERDICT_TITLES[result.verdict]}
            note={
              result.kind === "url"
                ? "لا تفتح الرابط ولا تدخل بياناتك فيه قبل حلولك للموضوع — خذ وقتك."
                : result.kind === "phone"
                  ? "لا تشارك أي رمز تحقق مع صاحب الرقم مهما ادّعى."
                  : "لا تنقر أي رابط داخل الرسالة قبل فحصه، ولا ترد ببياناتك."
            }
          />

          <ResultCard title="درجة الخطورة والمؤشرات" icon={<Radar className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ScoreBar
                  score={result.score}
                  barColor={result.verdict === "dangerous" ? "bg-red-400" : result.verdict === "suspicious" ? "bg-amber-400" : "bg-emerald-400"}
                  label="درجة الخطورة الإجمالية"
                />
                <ModeBadge mode={result.mode} className="mt-2" />
              </div>

              {/* قراءة النموذج اللغوي */}
              {result.aiSummary && (
                <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/5 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-cyan-300">
                    <Bot className="size-3.5" aria-hidden />
                    قراءة الذكاء الاصطناعي للسياق
                    {result.aiTechnique && <span className="font-bold text-cyan-200/90"> — الأسلوب: {result.aiTechnique}</span>}
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-foreground/90">{result.aiSummary}</p>
                  {result.aiIndicators.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {result.aiIndicators.map((ind, i) => (
                        <li key={i} className="flex gap-1.5 text-xs text-muted-foreground">
                          <span className="text-cyan-400">•</span>
                          {ind}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* ملاحظات المحرك المحلي */}
              {result.checks.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">فحوصات المحرك الأساسي:</p>
                  <ul className="mt-2 space-y-1.5">
                    {result.checks.map((c, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                            c.severity === "high" || c.severity === "critical"
                              ? "bg-red-500/15 text-red-300"
                              : c.severity === "medium"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-muted text-muted-foreground"
                          }`}
                        >
                          +{c.points}
                        </span>
                        <span className="text-xs font-bold text-foreground">{c.title}</span>
                        {c.detail && <span className="text-xs text-muted-foreground">— {c.detail}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.positives.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-emerald-300">ما يدعم سلامته:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.positives.map((p, i) => (
                      <li key={i} className="flex gap-1.5 text-xs text-muted-foreground">
                        <span className="text-emerald-400">✓</span>
                        {p}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.advice.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">ماذا تفعل الآن؟</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.advice.map((a, i) => (
                      <li key={i} className="flex gap-1.5 text-xs text-foreground/85">
                        <span className="text-cyan-400">→</span>
                        {a}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </ResultCard>

          {/* إجراءات متابعة */}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => navigateToSection("reports")}
              className="gap-1.5 text-xs font-bold"
            >
              أرسل بلاغاً مجتمعياً عن هذا المحتوى
              <ArrowLeft className="size-3.5" aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => toast.info("إن كانت الرسالة تهديد أو ابتزاز، المحلل المتخصص يعطيك مسودة بلاغ كاملة — افتح تبويب «محلل الابتزاز»")}
              className="gap-1.5 text-xs font-bold"
            >
              هل هذا ابتزاز؟ جرّب المحلل المتخصص
              <ArrowLeft className="size-3.5" aria-hidden />
            </Button>
          </div>

          <HonestNote>{result.disclaimer}</HonestNote>
        </motion.div>
      )}
    </div>
  );
}
