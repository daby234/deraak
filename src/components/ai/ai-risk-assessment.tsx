"use client";

/**
 * تقييم الخطورة الذكي — تصنيف آلي مبدئي للحالات.
 * نمطان: تحليل وصف حر، أو إعادة تقييم بلاغ موجود (بالمرجع + رمز التتبع)
 * ويُحدَّث التصنيف على البلاغ ويظهر في دفتر أحداثه وصفحة التتبع.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import { Bot, Gauge, Loader2, Save, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { BLACKMAIL_CATEGORIES, BLACKMAIL_PLATFORMS } from "@/lib/blackmail/constants";
import { HonestNote, LevelBadge, ModeBadge, ResultCard, ScoreBar, type AiMode } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
interface AssessResponse {
  mode: AiMode;
  level: string;
  score: number;
  summary: string;
  factors: Array<{ label: string; note: string; weight: number }>;
  advice: string[];
  saved?: boolean;
  savedError?: string | null;
  disclaimer: string;
}

type Mode = "free" | "report";

export function AiRiskAssessment() {
  const [mode, setMode] = useState<Mode>("free");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("");
  const [platform, setPlatform] = useState<string>("");
  const [reference, setReference] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssessResponse | null>(null);

  async function assess() {
    if (description.trim().length < 10) {
      setError("صف الحالة من 10 أحرف على الأقل حتى يصبح التقييم مفيداً");
      return;
    }
    if (mode === "report") {
      if (!/^AB-[A-Z2-9]{6}$/i.test(reference.trim())) {
        setError("صيغة الرقم المرجعي غير صحيحة — مثال: AB-4F7K2Q");
        return;
      }
      if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/i.test(accessCode.trim())) {
        setError("صيغة رمز التتبع غير صحيحة — مثال: 7K2M-QP4R");
        return;
      }
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description,
          category: category || undefined,
          platform: platform || undefined,
          reference: mode === "report" ? reference.trim().toUpperCase() : undefined,
          accessCode: mode === "report" ? accessCode.trim().toUpperCase() : undefined,
          consent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر التقييم — أعد المحاولة");
        return;
      }
      setResult(data as AssessResponse);
      if (data.saved) toast.success("حُفظ التصنيف على البلاغ — ظاهر الآن في صفحة التتبع ودفتر الأحداث");
      else if (data.savedError) toast.warning(data.savedError as string);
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
          <Gauge className="size-4 text-cyan-300" aria-hidden />
          تقييم الخطورة — تصنيف مبدئي يساعد على ترتيب الأولويات
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          صنّف الحالة إلى: منخفضة، متوسطة، مرتفعة، أو عاجلة — مع العوامل التي رفعت أو خفّضت التصنيف. وكل بلاغ
          يُقدَّم في المركز يُقيَّم آلياً لحظة تقديمه تلقائياً.
        </p>

        <div role="tablist" aria-label="نمط التقييم" className="mt-4 flex gap-1.5">
          {(
            [
              { id: "free", label: "تحليل وصف حر" },
              { id: "report", label: "إعادة تقييم بلاغ محفوظ" },
            ] as Array<{ id: Mode; label: string }>
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => {
                setMode(m.id);
                setResult(null);
                setError(null);
              }}
              className={`rounded-lg px-3.5 py-2 text-sm font-bold transition-colors ${
                mode === m.id ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40" : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === "report" && (
          <div className="mt-4 space-y-4">
            <div>
              <Label htmlFor="ai-as-ref" className="text-sm font-bold">الرقم المرجعي للبلاغ</Label>
              <Input
                id="ai-as-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value.toUpperCase())}
                placeholder="AB-4F7K2Q"
                dir="ltr"
                className="mt-1.5 font-mono tracking-wider"
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="ai-as-code" className="text-sm font-bold">رمز التتبع السري</Label>
              <Input
                id="ai-as-code"
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                placeholder="7K2M-QP4R"
                dir="ltr"
                className="mt-1.5 font-mono tracking-wider"
                autoComplete="off"
              />
            </div>
          </div>
        )}

        <div className="mt-4">
          <Label htmlFor="ai-as-desc" className="text-sm font-bold">
            {mode === "report" ? "أعد وصف الحالة (أو الصق وصف البلاغ الأصلي)" : "وصف الحالة"}
          </Label>
          <Textarea
            id="ai-as-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="احكِ ما حدث: نوع التهديد، ما طُلب منك، المنصة، أي مؤشرات ظاهرة…"
            rows={5}
            maxLength={4000}
            className="mt-1.5 text-sm"
          />
        </div>

        <div className="mt-3 space-y-3">
          <div>
            <Label className="text-sm font-bold">نوع الحالة (اختياري)</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="mt-1.5 w-full text-sm">
                <SelectValue placeholder="اختر النوع إن وجدت" />
              </SelectTrigger>
              <SelectContent>
                {BLACKMAIL_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c} className="text-sm">
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-sm font-bold">المنصة (اختياري)</Label>
            <Select value={platform} onValueChange={setPlatform}>
              <SelectTrigger className="mt-1.5 w-full text-sm">
                <SelectValue placeholder="اختر المنصة إن وجدت" />
              </SelectTrigger>
              <SelectContent>
                {BLACKMAIL_PLATFORMS.map((p) => (
                  <SelectItem key={p} value={p} className="text-sm">
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <ExternalConsentRow id="consent-assess" checked={consent} onChange={setConsent} />

        <Button
          type="button"
          onClick={() => void assess()}
          disabled={loading || description.trim().length < 10}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ التقييم…" : mode === "report" ? "قيّم واحفظ على البلاغ" : "قيّم الخطورة"}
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
          <ResultCard title="نتيجة التصنيف المبدئي" icon={<Bot className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <LevelBadge level={result.level} />
                <ModeBadge mode={result.mode} />
              </div>
              {result.saved && (
                <p className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-extrabold text-emerald-300">
                  <Save className="size-3.5" aria-hidden />
                  تم تحديث التصنيف على البلاغ — إدخال جديد في دفتر الأحداث.
                </p>
              )}
              <ScoreBar score={result.score} barColor={result.level === "urgent" ? "bg-red-400" : result.level === "high" ? "bg-orange-400" : result.level === "medium" ? "bg-amber-400" : "bg-emerald-400"} label="درجة الخطورة" />
              <p className="text-sm leading-relaxed text-foreground/90">{result.summary}</p>

              {result.factors.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">العوامل المؤثرة:</p>
                  <ul className="mt-2 space-y-1.5">
                    {result.factors.map((f, i) => (
                      <li key={i} className="rounded-lg border border-border/60 bg-background/50 px-3 py-2">
                        <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
                          <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-300">+{f.weight}</span>
                          {f.label}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">{f.note}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.advice.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">إجراءات مقترحة للمراجعة:</p>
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
          <HonestNote>{result.disclaimer}</HonestNote>
        </motion.div>
      )}
    </div>
  );
}
