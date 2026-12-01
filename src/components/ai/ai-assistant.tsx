"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowDown, BookOpen, Bot, Check, Copy, Loader2, LockKeyhole, RefreshCw, RotateCcw, SendHorizonal, ShieldCheck, Square, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useShell } from "@/components/shell/shell-context";
import { ChatMarkdown } from "./chat-markdown";
import { CHAT_LIMITS } from "@/lib/ai/chat-contract";
import { ChatSession, type ChatTurn } from "@/lib/ai/chat-session";
import { toast } from "sonner";

const SUGGESTIONS = [
  { label: "اشرح لي فكرة", text: "اشرح لي كيف يعمل الذكاء الاصطناعي بطريقة بسيطة، ثم أعطني مثالاً." },
  { label: "ساعدني أتعلم", text: "ساعدني أضع خطة لتعلّم البرمجة من الصفر، واسألني عن وقتي وهدفي أولاً." },
  { label: "حسّن كتابتي", text: "أريد كتابة رسالة واضحة ومهنية. اسألني عن الهدف والجمهور قبل أن نبدأ." },
  { label: "احمِ حساباتي", text: "كيف أحمي حساباتي بكلمات مرور قوية والتحقق بخطوتين؟" },
];

function CopyAnswer({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
    } catch { toast.error("تعذر النسخ تلقائياً. يمكنك تحديد النص ونسخه."); }
  }
  return <button type="button" onClick={() => void copy()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-cyan-500/10 hover:text-cyan-200" aria-label={copied ? "تم نسخ الرد" : "نسخ الرد"}>
    {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? "تم النسخ" : "نسخ الرد"}
  </button>;
}

function RetryAnswer({ turn, disabled, onRetry }: { turn: ChatTurn; disabled: boolean; onRetry: () => void }) {
  const until = turn.error?.retryAt ?? 0;
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.ceil((until - Date.now()) / 1000)));
  useEffect(() => {
    if (!until) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={disabled || remaining > 0} className="gap-1.5 text-xs">
    <RotateCcw size={13} aria-hidden />{remaining > 0 ? `أعد المحاولة بعد ${remaining} ث` : "إعادة المحاولة"}
  </Button>;
}

export function AiAssistant({ active = true }: { active?: boolean }) {
  const [session] = useState(() => new ChatSession());
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { navigate } = useShell();
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const latest = state.turns.at(-1);
  const configured = state.provider.state === "configured";
  const canSend = configured && state.consent && !state.busy && !!state.draft.trim() && state.draft.trim().length <= CHAT_LIMITS.maxUserChars;

  useEffect(() => () => session.dispose(), [session]);
  useEffect(() => {
    if (active) void session.refreshStatus();
  }, [active, session]);
  useEffect(() => {
    if (!active || !followRef.current) return;
    const frame = requestAnimationFrame(() => {
      const container = scrollRef.current;
      if (container) container.scrollTop = container.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [active, state.turns]);

  function send() {
    if (!canSend) return;
    followRef.current = true;
    setAwayFromBottom(false);
    void session.send();
  }

  function reset() {
    session.reset();
    followRef.current = true;
    setAwayFromBottom(false);
    textareaRef.current?.focus();
    toast.success("بدأت محادثة جديدة، ومُسحت الرسائل السابقة من هذه الصفحة.");
  }

  function retry() {
    followRef.current = true;
    setAwayFromBottom(false);
    void session.retry();
  }

  const statusText = configured
    ? "Groq مهيأ — تبدأ المعالجة عند الإرسال"
    : state.provider.state === "checking"
      ? "جارٍ التحقق من تهيئة المساعد…"
      : state.provider.state === "unavailable"
        ? "المساعد غير متاح حالياً؛ خدمة النموذج غير مهيأة"
        : "تعذر التحقق من المساعد؛ أعد فحص الحالة";

  return (
    <div className="space-y-4" dir="rtl">
      <div className="rounded-2xl border border-cyan-500/25 bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-extrabold text-foreground"><Bot className="size-4 text-cyan-300" aria-hidden />مساعد درعك — اسأل، تعلّم، وناقش</p>
            <p className="mt-2 flex items-center gap-2 text-xs leading-6 text-muted-foreground" role="status">
              <span className={`size-2 shrink-0 rounded-full ${configured ? "bg-cyan-300" : state.provider.state === "checking" ? "animate-pulse bg-zinc-400" : "bg-amber-300"}`} aria-hidden />
              {statusText}
            </p>
            {state.provider.model && <p className="mt-0.5 break-all text-[10px] text-muted-foreground" dir="ltr">{state.provider.model}</p>}
          </div>
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant="ghost" onClick={() => void session.refreshStatus()} disabled={state.busy} className="gap-1.5 text-xs" aria-label="تحديث حالة المساعد"><RefreshCw size={14} aria-hidden /><span className="hidden sm:inline">الحالة</span></Button>
            <Button type="button" size="sm" variant="outline" onClick={reset} disabled={!state.turns.length && !state.draft} className="gap-1.5 text-xs"><RotateCcw size={14} aria-hidden />محادثة جديدة</Button>
          </div>
        </div>
        {!configured && state.provider.state !== "checking" && <p className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-xs leading-6 text-amber-200">يمكنك كتابة سؤالك والاحتفاظ به هنا حتى تتاح الخدمة. لن يظهر رد مولّد قبل اتصال النموذج الفعلي.</p>}
      </div>

      <div className={`rounded-xl border p-3.5 ${state.consent ? "border-cyan-500/25 bg-cyan-500/5" : "border-amber-400/30 bg-amber-400/5"}`}>
        <label htmlFor="chat-groq-consent" className="flex cursor-pointer items-start gap-2.5">
          <input id="chat-groq-consent" type="checkbox" checked={state.consent} onChange={event => session.setConsent(event.target.checked)} className="mt-1 size-4 shrink-0 accent-cyan-400" />
          <span className="text-xs leading-6 text-foreground"><strong>أوافق على إرسال رسائلي وسياق المحادثة الأخير إلى Groq لتوليد الرد.</strong> هذه معالجة خارج درعك، وتخضع لسياسات مزوّد الخدمة. لا ترسل كلمات مرور أو رموز تحقق أو صوراً خاصة أو بيانات تعريفية حساسة.</span>
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 ps-6 text-[11px] leading-5 text-muted-foreground">
          <p>درعك لا يحفظ نص هذه المحادثة في قاعدة البيانات. تبقى الرسائل في ذاكرة الصفحة، وتُمسح عند تحديثها. يمكنك إلغاء الموافقة في أي وقت.</p>
          <button type="button" onClick={() => navigate("help")} className="inline-flex min-h-9 items-center gap-1.5 font-bold text-cyan-300 hover:underline"><LockKeyhole size={13} aria-hidden />تجهيز بلاغ دون إرسال إلى نموذج خارجي</button>
        </div>
      </div>

      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={() => {
            const container = scrollRef.current;
            if (!container) return;
            followRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < 90;
            setAwayFromBottom(!followRef.current);
          }}
          className="custom-scrollbar max-h-[min(60dvh,640px)] min-h-[280px] space-y-5 overflow-y-auto rounded-2xl border border-border bg-background/60 p-3.5 sm:p-5"
          role="log"
          aria-live="off"
          aria-label="رسائل المحادثة"
          tabIndex={0}
        >
          {!state.turns.length && <div className="mx-auto flex max-w-xl flex-col items-center py-8 text-center">
            <span className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 text-cyan-300"><BookOpen size={27} aria-hidden /></span>
            <h3 className="text-lg font-extrabold">ما الذي تود فهمه اليوم؟</h3>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">اسأل بالعربية كما تتحدث عادةً. يمكننا تبسيط فكرة، تعلّم مهارة، تحسين نص، أو مناقشة خطوات الحماية الرقمية.</p>
            <div className="mt-5 grid w-full grid-cols-2 gap-2">
              {SUGGESTIONS.map(suggestion => <button key={suggestion.label} type="button" onClick={() => { session.setDraft(suggestion.text); textareaRef.current?.focus(); }} className="min-h-11 rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/15">{suggestion.label}</button>)}
            </div>
          </div>}
          {state.turns.map((turn, index) => <div key={turn.id} className="space-y-4">
            <div className="flex flex-row-reverse items-start gap-2.5">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-500/30"><User size={16} className="text-emerald-300" aria-hidden /></span>
              <div className="min-w-0 max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-sm leading-7 [overflow-wrap:anywhere]" dir="auto">{turn.question}</div>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 ring-1 ring-cyan-500/30"><Bot size={16} className="text-cyan-300" aria-hidden /></span>
              <div className="min-w-0 flex-1 space-y-2">
                {turn.answer && <div className="rounded-2xl rounded-tr-sm border border-cyan-500/25 bg-cyan-500/5 px-3.5 py-3"><ChatMarkdown content={turn.answer} />{turn.state === "streaming" && <span className="mt-1 inline-block h-4 w-1 animate-pulse rounded bg-cyan-300" aria-hidden />}</div>}
                {turn.state === "waiting" && <p className="flex items-center gap-2 px-2 py-3 text-xs text-cyan-200"><Loader2 className="size-4 animate-spin" aria-hidden />بانتظار أول جزء من الرد…</p>}
                {turn.state === "stopped" && <p className="text-xs leading-6 text-amber-200">{turn.answer ? "أوقفتَ الرد. النص أعلاه غير مكتمل، ولن يدخل في سياق الرسائل التالية." : "أوقفتَ الطلب قبل وصول الرد. يمكنك إعادة المحاولة."}</p>}
                {turn.state === "error" && <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/5 px-3 py-2 text-xs leading-6 text-red-200">
                  <p>{turn.error?.message}</p>
                  {turn.answer && <p>النص أعلاه جزء غير مكتمل؛ لا يُستخدم في سياق الرسائل التالية.</p>}
                  {turn.error?.requestId && <p className="mt-1 break-all text-[10px] text-muted-foreground">مرجع الطلب: <bdi>{turn.error.requestId}</bdi></p>}
                </div>}
                {turn.state === "truncated" && <p className="text-xs leading-6 text-amber-200">توقف الرد عند حد الطول، ولم يكتمل الشرح. اطلب متابعة الجزء الذي تحتاجه، وأعد ذكر الموضوع إذا كان الحوار طويلاً.</p>}
                {turn.contextTrimmed && <p className="text-[11px] leading-5 text-muted-foreground">استُخدم الجزء الأحدث من المحادثة ضمن حد السياق. أعد ذكر أي تفاصيل قديمة ما زالت مهمة.</p>}
                {turn.meta?.redacted && <p className="text-[11px] leading-5 text-amber-200">أُزيلت أنماط تشبه بيانات دخول أو رموزاً سرية قبل الإرسال. تجنّب كتابة الأسرار في المحادثة.</p>}
                <div className="flex flex-wrap items-center gap-2">
                  {turn.state === "complete" && <span className="inline-flex items-center gap-1 text-[10px] text-cyan-200"><Check size={12} aria-hidden />اكتمل الرد عبر Groq</span>}
                  {turn.answer && turn.state !== "streaming" && <CopyAnswer content={turn.answer} />}
                  {index === state.turns.length - 1 && (turn.state === "error" || turn.state === "stopped") && <RetryAnswer key={`${turn.id}-${turn.error?.retryAt ?? 0}`} turn={turn} onRetry={retry} disabled={state.busy || !state.consent || !configured} />}
                </div>
              </div>
            </div>
          </div>)}
        </div>
        {awayFromBottom && <button type="button" onClick={() => { followRef.current = true; setAwayFromBottom(false); const container = scrollRef.current; if (container) container.scrollTop = container.scrollHeight; }} className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-cyan-400/40 bg-card px-3 py-2 text-xs font-bold text-cyan-200 shadow-lg"><ArrowDown size={14} aria-hidden />آخر الرسائل</button>}
      </div>

      <div className="rounded-2xl border border-cyan-500/25 bg-card p-3">
        <div className="flex items-end gap-2">
          <Textarea
            ref={textareaRef}
            value={state.draft}
            onChange={event => session.setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }}
            placeholder="اكتب سؤالك…"
            rows={2}
            maxLength={CHAT_LIMITS.maxUserChars}
            dir="auto"
            className="max-h-48 min-h-[56px] flex-1 resize-y border-0 bg-transparent text-sm shadow-none focus-visible:ring-cyan-400/40"
            aria-label="رسالتك إلى مساعد درعك"
            aria-describedby="chat-composer-hint"
          />
          {state.busy
            ? <Button type="button" onClick={session.stop} variant="outline" className="h-12 gap-1.5 border-cyan-400/40 px-3 text-cyan-200 sm:px-4"><Square size={14} aria-hidden />إيقاف الرد</Button>
            : <Button type="button" onClick={send} disabled={!canSend} className="h-12 gap-1.5 bg-primary px-4 font-extrabold text-primary-foreground hover:bg-primary/90" aria-label="إرسال الرسالة"><SendHorizonal size={16} aria-hidden />إرسال</Button>}
        </div>
        <div id="chat-composer-hint" className="mt-2 flex flex-wrap justify-between gap-1 px-1 text-[10px] leading-5 text-muted-foreground"><span>{!state.consent ? "فعّل الموافقة أعلاه قبل الإرسال. يمكنك تجهيز سؤالك الآن." : "Enter للإرسال، Shift + Enter لسطر جديد. يمكنك كتابة سؤالك التالي أثناء الرد."}</span><span dir="ltr">{state.draft.length.toLocaleString("ar")} / {CHAT_LIMITS.maxUserChars.toLocaleString("ar")}</span></div>
      </div>
      <p className="flex items-start justify-center gap-1.5 text-center text-[11px] leading-6 text-muted-foreground"><ShieldCheck className="mt-1 size-3.5 shrink-0" aria-hidden />قد يخطئ المساعد؛ تحقّق من المعلومات المهمة. لا ينفّذ بلاغات أو إجراءات خارج المحادثة. عند خطر بدني مباشر، تواصل مع خدمات الطوارئ المحلية.</p>
      <p className="sr-only" role="status" aria-live="polite">{state.busy ? "يجري توليد الرد، ويمكنك إيقافه." : latest?.state === "complete" ? "اكتمل رد المساعد." : latest?.state === "truncated" ? "توقف الرد عند حد الطول ولم يكتمل الشرح." : latest?.state === "stopped" ? "توقف رد المساعد." : ""}</p>
    </div>
  );
}
