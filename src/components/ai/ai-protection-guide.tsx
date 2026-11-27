"use client";

/**
 * دليل الحماية الشخصية الذكي — خطة مخصصة لحالة المستخدم.
 * يبدأ من أدلة خبيرة جاهزة (6 سيناريوهات) ويخصّصها النموذج اللغوي عند توفره.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  Banknote,
  Bot,
  KeyRound,
  Loader2,
  ShieldAlert,
  ShieldQuestion,
  Siren,
  Sparkles,
  UserX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { HonestNote, ModeBadge, ResultCard, type AiMode } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
interface GuideResponse {
  mode: AiMode;
  scenario: string;
  title: string;
  intro: string;
  steps: Array<{ title: string; detail: string }>;
  warnings: string[];
  resources: string[];
  disclaimer: string;
}

const SCENARIOS = [
  { id: "sextortion", title: "ابتزاز بمحتوى حميم أو تهديد بالنشر", icon: <ShieldAlert className="size-5 text-cyan-300" aria-hidden />, hint: "ثبت من صور أو فيديو ويهدد بالنشر" },
  { id: "financial", title: "ابتزاز مالي أو مطالبة بتحويلات", icon: <Banknote className="size-5 text-cyan-300" aria-hidden />, hint: "مطالبة بمال مقابل عدم تنفيذ تهديد" },
  { id: "account", title: "اختراق حساب أو سرقة بيانات", icon: <KeyRound className="size-5 text-cyan-300" aria-hidden />, hint: "حسابي مسروق أو بياناتي مكشوفة" },
  { id: "threats", title: "تهديدات مباشرة بالأذى أو التطفل", icon: <Siren className="size-5 text-cyan-300" aria-hidden />, hint: "تهديد بدني أو تطفل على أهلي" },
  { id: "impersonation", title: "انتحال شخصيتك أو ملفات مزيّفة", icon: <UserX className="size-5 text-cyan-300" aria-hidden />, hint: "حساب مزيّف باسمي أو ملفات مزيفة" },
  { id: "general", title: "لست متأكداً من نوع المشكلة", icon: <ShieldQuestion className="size-5 text-cyan-300" aria-hidden />, hint: "شيء غريب حدث ولا أعرف تصنيفه" },
];

export function AiProtectionGuide() {
  const [situation, setSituation] = useState("");
  const [details, setDetails] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GuideResponse | null>(null);

  async function getGuide(s?: string) {
    const sit = (s ?? situation).trim();
    if (sit.length < 5) {
      setError("اكتب حالة ولو بسطر واحد — أو اختر سيناريو جاهزاً");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/guide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ situation: sit, details: details.trim() || undefined, consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر إعداد الدليل — أعد المحاولة");
        return;
      }
      setResult(data as GuideResponse);
      toast.success("دليلك جاهز — ابدأ بأول خطوة اليوم");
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
          <Sparkles className="size-4 text-cyan-300" aria-hidden />
          دليل الحماية الشخصية — خطوات مخصصة لحالتك
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          اختر السيناريو الأقرب لحالتك أو اكتبها بلغتك، وأضف تفاصيل إن أحببت — ستحصل على خطة مرتبة من الخطوات
          العملية، مع تحذيرات الأخطاء الشائعة، وإحالات لأقسام المنصة المناسبة.
        </p>

        {/* بطاقات السيناريوهات */}
        <div className="mt-4 space-y-2">
          {SCENARIOS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => void getGuide(s.title)}
              disabled={loading}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-border bg-background/50 p-3.5 text-right transition-colors hover:border-cyan-500/40 hover:bg-cyan-500/5 disabled:opacity-60"
            >
              <span className="flex size-9 items-center justify-center rounded-lg bg-cyan-500/10 ring-1 ring-cyan-500/25">{s.icon}</span>
              <span className="text-xs font-extrabold leading-snug text-foreground">{s.title}</span>
              <span className="text-[11px] leading-snug text-muted-foreground">{s.hint}</span>
            </button>
          ))}
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-gd-sit" className="text-sm font-bold">أو صف حالتك بلغة عادية</Label>
          <Textarea
            id="ai-gd-sit"
            value={situation}
            onChange={(e) => setSituation(e.target.value)}
            placeholder="مثال: شخص يقول إن لديه صور لي ويريد مبلغاً لكي لا ينشرها…"
            rows={3}
            maxLength={1500}
            className="mt-1.5 text-sm"
          />
          <Label htmlFor="ai-gd-det" className="mt-3 block text-sm font-bold">تفاصيل إضافية (اختياري)</Label>
          <Textarea
            id="ai-gd-det"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="مثال: الحادث بدأ على إنستغرام قبل أسبوع، حظرته لكنه فتح حساباً جديداً…"
            rows={2}
            maxLength={2000}
            className="mt-1.5 text-sm"
          />
        </div>

        <ExternalConsentRow id="consent-guide" checked={consent} onChange={setConsent} />

        <Button
          type="button"
          onClick={() => void getGuide()}
          disabled={loading || situation.trim().length < 5}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ إعداد خطتك…" : "جهّز خطتي الشخصية"}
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
          <ResultCard title={result.title} icon={<Bot className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ModeBadge mode={result.mode} />
              </div>
              <p className="text-sm leading-relaxed text-foreground/90">{result.intro}</p>

              {/* الخطوات */}
              <ol className="space-y-2.5" aria-label="خطوات الحماية">
                {result.steps.map((s, i) => (
                  <li key={i} className="relative flex gap-3 rounded-lg border border-border/60 bg-background/50 p-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-xs font-extrabold text-cyan-300">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-foreground">{s.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>

              {/* تحذيرات */}
              {result.warnings.length > 0 && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
                  <p className="text-xs font-extrabold text-red-300">أخطاء شائعة تجنبها:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.warnings.map((w, i) => (
                      <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-red-100/85">
                        <span className="text-red-400">✕</span>
                        {w}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* إحالات */}
              {result.resources.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">أقسام المنصة التي تناسب حالتك:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.resources.map((r, i) => (
                      <li key={i} className="flex gap-1.5 text-xs text-foreground/85">
                        <span className="text-cyan-400">→</span>
                        {r}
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
