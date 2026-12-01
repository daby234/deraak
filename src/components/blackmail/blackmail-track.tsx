"use client";

/**
 * تتبع البلاغ — بالرقم المرجعي + رمز التتبع فقط (بلا أي بيانات تعريف).
 * صدقية: المراحل تعكس ما حدث فعلاً داخل المنصة؛ لا نعلن إرسال البلاغ لأي جهة رسمية.
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  CircleDot,
  FileText,
  HeartHandshake,
  Loader2,
  MessageSquareHeart,
  Route,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { TRACK_STAGES } from "@/lib/blackmail/constants";
import { LevelBadge, LEVEL_LABELS_AR } from "@/components/ai/ai-shared";

interface TimelineEntry {
  at: string;
  label: string;
}

interface SupportMessage {
  at: string;
  text: string;
}

interface TrackResult {
  kind: "report" | "assistance";
  reference: string;
  status: string;
  category: string;
  platform: string | null;
  createdAt: string;
  riskLevel?: string | null;
  riskSummary?: string | null;
  timeline: TimelineEntry[];
  messages: SupportMessage[];
}

const STATUS_LABELS: Record<string, string> = {
  received: "مستلم",
  review: "قيد المراجعة",
  action: "إجراء جارٍ",
  resolved: "مُعالج",
};

function arDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

type TrackPrefill = { reference: string; accessCode: string };

export function BlackmailTrack({ prefill }: { prefill?: TrackPrefill | null }) {
  const initial = prefill && /^AB-[A-Z2-9]{6}$/i.test(prefill.reference) && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/i.test(prefill.accessCode)
    ? { reference: prefill.reference.toUpperCase(), accessCode: prefill.accessCode.toUpperCase() }
    : null;
  // Selecting another receipt starts a fresh lookup, including cancellation of the old request.
  return <BlackmailTrackLookup key={initial ? `${initial.reference}:${initial.accessCode}` : "manual"} initial={initial} />;
}

function BlackmailTrackLookup({ initial }: { initial: TrackPrefill | null }) {
  const [ref, setRef] = useState(initial?.reference ?? "");
  const [code, setCode] = useState(initial?.accessCode ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TrackResult | null>(null);
  const pendingRequest = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const pending = pendingRequest.current;
    pendingRequest.current = null;
    pending?.abort();
  }, []);

  function clearLookup() {
    pendingRequest.current?.abort();
    pendingRequest.current = null;
    setLoading(false);
    setResult(null);
    setError(null);
  }

  async function track() {
    const r = ref.trim().toUpperCase();
    const c = code.trim().toUpperCase();
    if (!/^AB-[A-Z2-9]{6}$/.test(r)) {
      setError("صيغة الرقم المرجعي غير صحيحة — مثال: AB-4F7K2Q");
      return;
    }
    if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)) {
      setError("صيغة رمز التتبع غير صحيحة — مثال: 7K2M-QP4R");
      return;
    }
    pendingRequest.current?.abort();
    const controller = new AbortController();
    pendingRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/blackmail/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: r, code: c }),
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await res.json();
      if (pendingRequest.current !== controller) return;
      if (!res.ok) {
        setResult(null);
        setError(data.error ?? "تعذر التتبع — أعد المحاولة");
        return;
      }
      setResult(data as TrackResult);
    } catch {
      if (pendingRequest.current === controller) {
        setResult(null);
        setError("تعذر الاتصال أو انتهت مهلة البحث — أعد المحاولة");
      }
    } finally {
      window.clearTimeout(timeout);
      if (pendingRequest.current === controller) {
        pendingRequest.current = null;
        setLoading(false);
      }
    }
  }

  const currentStageIndex = result ? TRACK_STAGES.findIndex((s) => s.id === result.status) : -1;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <Route className="size-4 text-violet-300" aria-hidden />
          تتبع بلا بيانات تعريف
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          أدخل الرقم المرجعي ورمز التتبع اللذين حصلت عليهما عند التقديم — لا حاجة لأي معلومة أخرى.
        </p>

        <div className="mt-4 space-y-4">
          <div>
            <Label htmlFor="ab-track-ref" className="text-sm font-bold">الرقم المرجعي</Label>
            <Input
              id="ab-track-ref"
              maxLength={9}
              value={ref}
              onChange={(e) => { clearLookup(); setRef(e.target.value.toUpperCase()); }}
              placeholder="AB-4F7K2Q"
              className="mt-1.5 font-mono tracking-wider"
              dir="ltr"
              autoComplete="off"
            />
          </div>
          <div>
            <Label htmlFor="ab-track-code" className="text-sm font-bold">رمز التتبع السري</Label>
            <Input
              id="ab-track-code"
              type="password"
              maxLength={9}
              value={code}
              onChange={(e) => { clearLookup(); setCode(e.target.value.toUpperCase()); }}
              placeholder="7K2M-QP4R"
              className="mt-1.5 font-mono tracking-wider"
              dir="ltr"
              autoComplete="off"
            />
          </div>
        </div>

        <Button
          type="button"
          onClick={track}
          disabled={loading}
          className="mt-4 gap-2 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
          {loading ? "جارٍ البحث…" : "تتبع الحالة"}
        </Button>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* النتيجة */}
      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {result.kind === "report" ? (
                  <FileText className="size-5 text-violet-300" aria-hidden />
                ) : (
                  <HeartHandshake className="size-5 text-violet-300" aria-hidden />
                )}
                <div>
                  <p className="text-sm font-extrabold text-foreground">
                    {result.kind === "report" ? "بلاغ" : "طلب مساندة"} — <span className="font-mono" dir="ltr">{result.reference}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {result.category}
                    {result.platform ? ` • ${result.platform}` : ""} • قُدِّم {arDate(result.createdAt)}
                  </p>
                </div>
              </div>
              <Badge className="border border-violet-500/40 bg-violet-500/15 text-violet-200">
                {STATUS_LABELS[result.status] ?? result.status}
              </Badge>
            </div>

            {/* التصنيف الآلي المبدئي للخطورة — إن وُجد */}
            {result.kind === "report" && result.riskLevel && (
              <div className="mt-4 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-foreground">التصنيف الآلي المبدئي للخطورة</p>
                  <LevelBadge level={result.riskLevel.replace("ai-", "")} label={LEVEL_LABELS_AR[result.riskLevel.replace("ai-", "")] ?? result.riskLevel} />
                </div>
                {result.riskSummary && <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{result.riskSummary}</p>}
                <p className="mt-1.5 text-[10px] text-muted-foreground">مؤشر مساعد للترتيب — لا يقرر وحده، والقرار النهائي لتقدير فريق المراجعة.</p>
              </div>
            )}

            {/* خط زمني للمراحل */}
            <ol className="mt-5 space-y-0" aria-label="مراحل المعالجة">
              {TRACK_STAGES.map((stage, i) => {
                const done = currentStageIndex > i || result.status === "resolved";
                const current = currentStageIndex === i && result.status !== "resolved";
                return (
                  <li key={stage.id} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < TRACK_STAGES.length - 1 && (
                      <span aria-hidden className={`absolute right-[13px] top-8 h-[calc(100%-2rem)] w-0.5 ${done ? "bg-emerald-400/50" : "bg-border"}`} />
                    )}
                    <span className="relative z-10 mt-0.5 shrink-0">
                      {done ? (
                        <CheckCircle2 className="size-7 text-emerald-400" aria-hidden />
                      ) : current ? (
                        <CircleDot className="size-7 animate-pulse text-violet-300" aria-hidden />
                      ) : (
                        <CircleDot className="size-7 text-muted-foreground/40" aria-hidden />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className={`text-sm font-extrabold ${done || current ? "text-foreground" : "text-muted-foreground"}`}>
                        {stage.label}
                        {current && <span className="mr-2 text-[11px] font-bold text-violet-300">← المرحلة الحالية</span>}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{stage.description}</p>
                      {i === 0 && result.timeline?.[0] && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{arDate(result.timeline[0].at)}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* رسائل دعم خاصة */}
          <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
              <MessageSquareHeart className="size-4 text-violet-300" aria-hidden />
              رسائل خاصة لك
            </p>
            {result.messages.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">لا رسائل من فريق المراجعة بعد — سنتركها هنا عند وصولها.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {result.messages.map((m, i) => (
                  <li key={i} className="rounded-lg border border-border bg-background/50 p-3">
                    <p className="text-sm leading-relaxed text-foreground/90">{m.text}</p>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">{arDate(m.at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Alert className="border-border bg-background/60">
            <AlertTitle className="text-sm text-foreground">للصدق والتوضيح</AlertTitle>
            <AlertDescription className="text-xs leading-relaxed text-muted-foreground">
              هذه المراحل تعكس ما حدث داخل منصة درعك فقط. البلاغ لا يُرسل تلقائياً لأي جهة رسمية أو حكومية —
              أي تنسيق مستقبلي مع جهات مختصة سيتم بعد إجراء واضح وبموافقتك أنت، وسيُذكر هنا بأمانة.
            </AlertDescription>
          </Alert>
        </motion.div>
      )}
      {!result && !error && (
        <p className="text-center text-xs text-muted-foreground">
          فقدت رمز التتبع؟ للأسف لا نستطيع استعادته — هذا جزء من الحماية. أضف بلاغاً جديداً واحفظ الرمز الجديد.
        </p>
      )}
    </div>
  );
}
