"use client";

/**
 * مولّد خطة الاستجابة للحوادث — خطة من خمس مراحل (اكتشاف، احتواء، استئصال،
 * استعادة، دروس) وفق منهجية استجابة الحوادث المعتادة، مخصصة لحادث يصفه المستخدم.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  AlertOctagon,
  Ban,
  CheckCheck,
  FileSearch,
  FlaskConical,
  GraduationCap,
  Loader2,
  RefreshCcw,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { HonestNote, ModeBadge, ResultCard, type AiMode, type EngineChoice, type EngineUsedUI } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
interface PlanResponse {
  mode: AiMode;
  engine?: EngineUsedUI;
  note?: string;
  title: string;
  summary: string;
  phases: Array<{
    name: string;
    objective: string;
    steps: Array<{ title: string; detail: string }>;
  }>;
  urgent_first: string[];
  mistakes_to_avoid: string[];
  evidence_tips: string[];
  caveats: string[];
  disclaimer: string;
}

const INCIDENT_TYPES = [
  "اختراق حساب أو سرقة بيانات دخول",
  "تصيد احتيالي نجح على أحد الموظفين",
  "ابتزاز إلكتروني بتهديد بنشر محتوى",
  "شك في برمجية خبيثة أو فيروس فدية",
  "هجوم إغراق خدمة (DDoS)",
  "تسريب بيانات أو وصول غير مصرح",
];

const PHASE_ICONS = [
  <FileSearch key="1" className="size-4 text-cyan-300" aria-hidden />,
  <Ban key="2" className="size-4 text-amber-300" aria-hidden />,
  <FlaskConical key="3" className="size-4 text-orange-300" aria-hidden />,
  <RefreshCcw key="4" className="size-4 text-emerald-300" aria-hidden />,
  <GraduationCap key="5" className="size-4 text-cyan-300" aria-hidden />,
];

export function AiIncidentPlanner({ engine = "auto" }: { engine?: EngineChoice }) {
  const [incidentType, setIncidentType] = useState("");
  const [details, setDetails] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlanResponse | null>(null);

  async function getPlan(t?: string) {
    const type = (t ?? incidentType).trim();
    if (type.length < 4) {
      setError("اكتب نوع الحادث أو اختر واحداً من الجاهزة");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/incident-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ incidentType: type, systemDetails: details.trim() || undefined, engine, consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر إعداد الخطة — أعد المحاولة");
        return;
      }
      setResult(data as PlanResponse);
      toast.success("خطة الاستجابة جاهزة — ابدأ بالإجراءات الفورية");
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
          <AlertOctagon className="size-4 text-cyan-300" aria-hidden />
          خطة الاستجابة للحوادث — تصرّف بمنهجية لا بداعي
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          حدد نوع الحادث الأمني وستحصل على خطة عملية من خمس مراحل وفق منهجية الاستجابة المعتادة: الاكتشاف والتحليل،
          الاحتواء، الاستئصال، الاستعادة، وما بعد الحادث — مع الإجراءات الفورية الأولى والأخطاء التي تضعف الاستجابة.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="أنواع حوادث جاهزة">
          {INCIDENT_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setIncidentType(t)}
              disabled={loading}
              className="rounded-full border border-border bg-background/60 px-3 py-1.5 text-[11px] font-bold text-muted-foreground transition-colors hover:border-cyan-500/40 hover:text-foreground disabled:opacity-60"
            >
              {t}
            </button>
          ))}
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-ip-type" className="text-sm font-bold">نوع الحادث</Label>
          <Textarea
            id="ai-ip-type"
            value={incidentType}
            onChange={(e) => setIncidentType(e.target.value)}
            placeholder="مثال: اختراق حساب البريد الإلكتروني الخاص بالشركة وتم إرسال رسائل من داخله…"
            rows={2}
            maxLength={400}
            className="mt-1.5 text-sm"
          />
          <Label htmlFor="ai-ip-det" className="mt-3 block text-sm font-bold">تفاصيل النظام والسياق (اختياري)</Label>
          <Textarea
            id="ai-ip-det"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="مثال: شبكة بـ 8 أجهزة، لا توجد نسخ احتياطية منتظمة، الحادث بدأ أمس…"
            rows={3}
            maxLength={2500}
            className="mt-1.5 text-sm"
          />
        </div>

        <ExternalConsentRow id="consent-incident" checked={consent} onChange={setConsent} />

        <Button
          type="button"
          onClick={() => void getPlan()}
          disabled={loading || incidentType.trim().length < 4}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ إعداد الخطة…" : "جهّز خطة الاستجابة"}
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
          <ResultCard title={result.title} icon={<AlertOctagon className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <ModeBadge mode={result.mode} engine={result.engine} />
              </div>
              {result.note && <HonestNote>{result.note}</HonestNote>}
              <p className="text-sm leading-relaxed text-foreground/90">{result.summary}</p>

              {/* إجراءات فورية */}
              {result.urgent_first.length > 0 && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-red-300">
                    <CheckCheck className="size-4" aria-hidden />
                    افعل هذا أولاً — قبل أي شيء
                  </p>
                  <ol className="mt-2 space-y-1.5">
                    {result.urgent_first.map((u, i) => (
                      <li key={i} className="flex gap-2 text-xs leading-relaxed text-red-100/90">
                        <span className="font-extrabold text-red-400">{i + 1}.</span>
                        {u}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* المراحل */}
              <div className="space-y-3" aria-label="مراحل الخطة">
                {result.phases.map((phase, pi) => (
                  <div key={pi} className="rounded-lg border border-border/60 bg-background/50 p-3">
                    <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-xs font-extrabold text-cyan-300">
                        {pi + 1}
                      </span>
                      {phase.name}
                      {PHASE_ICONS[pi]}
                    </p>
                    {phase.objective && <p className="mt-1 pr-9 text-[11px] text-muted-foreground">{phase.objective}</p>}
                    <ol className="mt-2 space-y-1.5 pr-1">
                      {phase.steps.map((s, si) => (
                        <li key={si} className="rounded-md border border-border/40 bg-card/60 p-2.5">
                          <p className="text-xs font-extrabold text-foreground">{s.title}</p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{s.detail}</p>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>

              {/* أخطاء تجنبها */}
              {result.mistakes_to_avoid.length > 0 && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
                  <p className="text-xs font-extrabold text-red-300">أخطاء تضعف استجابتك — تجنبها:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.mistakes_to_avoid.map((m, i) => (
                      <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-red-100/85">
                        <span className="text-red-400">✕</span>
                        {m}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* نصائح الأدلة */}
              {result.evidence_tips.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">حفظ الأدلة بشكل صحيح:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.evidence_tips.map((e, i) => (
                      <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-foreground/85">
                        <span className="text-cyan-400">→</span>
                        {e}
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
