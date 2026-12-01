"use client";

/**
 * المساعد الذكي — محادثة عربية RTL فورية.
 *
 * خصوصية: الرسائل في ذاكرة الصفحة فقط (تضيع بالتحديث) ولا تُخزَّن على الخادم.
 * كل رد يحمل شارة صادقة: نموذج ذكاء اصطناعي حقيقي أو محرك قواعد محلي (تجريبي).
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Bot, Cpu, Loader2, RotateCcw, SendHorizonal, ShieldCheck, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { ModeBadge, type AiMode, type EngineChoice, type EngineUsedUI } from "@/components/ai/ai-shared";
import { useBrowserQwen } from "@/components/ai/use-browser-qwen";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  mode?: AiMode;
  engine?: EngineUsedUI;
  note?: string;
  browserExplanation?: string;
}

const SUGGESTIONS = [
  "أنا مُبتزّ إلكترونياً — ماذا أفعل الآن؟",
  "شخص يهددني بنشر صوري — كيف أتصرف؟",
  "المبتز يطلب مني المال — ما الخطوات الآمنة؟",
  "كيف أقدّم بلاغاً مجهولاً عن الابتزاز؟",
  "كيف أحفظ الأدلة على التهديد؟",
  "شخص يهددني من حساب مجهول — ماذا أفعل؟",
];

const WELCOME: ChatMessage = {
  role: "assistant",
  mode: "local",
  content:
    "أهلاً بك في مساعد درعك الذكي. إذا كنت تتعرض للابتزاز أو التهديد الإلكتروني، يمكنني مساعدتك في فهم الموقف واختيار خطوات حماية مناسبة.\n" +
    "احكِ لي ما واجهك بلغتك العادية — بلا مصطلحات، وبلا تفاصيل حساسة لا تحتاجها (لا ترسل صورك الخاصة هنا).\n" +
    "وإذا كنت في حالة ابتزاز الآن، ابدأ بهذه الجملة: «أنا مُبتزّ الآن» وسأقترح عليك خطوات للتعامل مع الموقف.",
};

export function AiAssistant({ engine = "auto" }: { engine?: EngineChoice }) {
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState<boolean | null>(null); // null = لم يقرر بعد
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastLength = useRef(0);
  const requestRef = useRef<AbortController | null>(null);
  const qwen = useBrowserQwen();
  useEffect(() => () => requestRef.current?.abort(), []);

  // قراءة الموافقة المحفوظة محلياً على الجهاز — بعد أول رسم لتجنب تعارض الترطيب
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        setConsent(localStorage.getItem("deraak-ai-external-consent") === "v343-yes");
      } catch {
        setConsent(false);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  function toggleConsent(v: boolean) {
    setConsent(v);
    try {
      localStorage.setItem("deraak-ai-external-consent", v ? "v343-yes" : "no");
    } catch {}
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  async function send(text?: string) {
    const content = (text ?? input).trim();
    if (!content || loading || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setError(null);
    setInput("");
    const next: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(next);
    setLoading(true);
    lastLength.current = next.length;
    const dialogue = next.filter(m => m !== WELCOME);
    const bounded = dialogue.length > 14 ? [dialogue[0], ...dialogue.slice(-13)] : dialogue;
    const restoreFailedTurn = () => {
      setMessages(messages);
      setInput(current => current || content);
    };
    let answered = false;
    try {
      const res = await fetch("/api/ai/chat", {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          consent: engine === "openai" && consent === true && !qwen.enabled,
          browserModel: qwen.enabled,
          messages: bounded.map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
        }),
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setError(data.error ?? "تعذر الحصول على رد — أعد المحاولة");
        restoreFailedTurn();
        return;
      }
      if (typeof data.reply !== "string" || !data.reply.trim()) throw new Error("Invalid reply");
      const safeReply: ChatMessage = { role: "assistant", content: data.reply as string, mode: data.mode as AiMode, engine: data.engine as EngineUsedUI, note: typeof data.note === "string" ? data.note : undefined };
      // Keep the authoritative local answer visible immediately; generated
      // educational enrichment is optional and never fed back into history.
      setMessages([...next, safeReply]);
      answered = true;
      if (qwen.ready && typeof data.browserPrompt === "string") {
        const extra = await qwen.explain(data.browserPrompt, safeReply.content);
        if (extra && !controller.signal.aborted) setMessages([...next, { ...safeReply, browserExplanation: extra }]);
      }
    } catch {
      if (!controller.signal.aborted) {
        setError("تعذر اكتمال الرد أو انتهت المهلة — رسالتك محفوظة هنا لإعادة المحاولة");
        if (!answered) restoreFailedTurn();
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  function reset() {
    setMessages([WELCOME]);
    setError(null);
    toast.success("بدأت محادثة جديدة — السابقة محوّلة من هذه الصفحة");
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
            <Bot className="size-4 text-cyan-300" aria-hidden />
            المساعد الذكي — إرشاد فوري بالعربية
          </p>
          <Button type="button" size="sm" variant="outline" onClick={reset} disabled={loading} className="gap-1.5 text-xs font-bold">
            <RotateCcw className="size-3.5" aria-hidden />
            محادثة جديدة
          </Button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          المحادثة تُعالج لحظياً ولا تُخزَّن على الخادم — ولا تُطلب منك أي بيانات تعريفية. المساعد للإرشاد العام:
          لا ترسل صوراً حساسة أو رموز تحقق في المحادثة مهما كان السبب. يتذكر المساعد بداية الحوار والرسائل الأخيرة فقط؛ ابدأ محادثة جديدة عند تغير الحالة.
        </p>
      </div>

      {/* نافذة المحادثة */}
      <div
        ref={scrollRef}
        className="custom-scrollbar max-h-[420px] min-h-[280px] space-y-3 overflow-y-auto rounded-xl border border-border bg-background/60 p-3.5"
        role="log"
        aria-live="polite"
        aria-label="رسائل المحادثة"
      >
        {messages.map((m, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className={`flex gap-2.5 ${m.role === "user" ? "flex-row-reverse" : ""}`}
          >
            <span
              className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 ${
                m.role === "user"
                  ? "bg-emerald-500/15 ring-emerald-500/30"
                  : "bg-cyan-500/15 ring-cyan-500/30"
              }`}
            >
              {m.role === "user" ? (
                <User className="size-4 text-emerald-300" aria-hidden />
              ) : (
                <Bot className="size-4 text-cyan-300" aria-hidden />
              )}
            </span>
            <div className={`max-w-[85%] space-y-1.5 ${m.role === "user" ? "items-end" : ""}`}>
              <div
                className={`whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  m.role === "user"
                    ? "rounded-tl-sm border border-emerald-500/30 bg-emerald-500/10 text-foreground"
                    : "rounded-tr-sm border border-cyan-500/25 bg-cyan-500/5 text-foreground/95"
                }`}
              >
                {m.content}
              </div>
              {m.role === "assistant" && i > 0 && (
                <div className="space-y-1">
                  <ModeBadge mode={m.mode} engine={m.engine} />
                  {m.note && <p className="text-[11px] leading-relaxed text-muted-foreground">{m.note}</p>}
                  {m.browserExplanation && (
                    <div className="mt-2 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3">
                      <p className="mb-1 flex items-center gap-1.5 text-xs font-extrabold text-cyan-300"><Cpu className="size-3.5" /> Qwen — شرح تعليمي توليدي على جهازك</p>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{m.browserExplanation}</p>
                      <p className="mt-2 text-[11px] text-muted-foreground">قد يخطئ النموذج. إرشادات درعك المحلية أعلاه هي المرجع للحالات الأمنية.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        ))}

        {loading && (
          <div className="flex gap-2.5">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 ring-1 ring-cyan-500/30">
              <Bot className="size-4 text-cyan-300" aria-hidden />
            </span>
            <div className="flex items-center gap-1.5 rounded-2xl rounded-tr-sm border border-cyan-500/25 bg-cyan-500/5 px-4 py-3" aria-label="المساعد يكتب">
              <span className="size-2 animate-bounce rounded-full bg-cyan-300 [animation-delay:0ms]" />
              <span className="size-2 animate-bounce rounded-full bg-cyan-300 [animation-delay:150ms]" />
              <span className="size-2 animate-bounce rounded-full bg-cyan-300 [animation-delay:300ms]" />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void send()} className="gap-1.5 text-xs">
            <RotateCcw className="size-3.5" aria-hidden />
            إعادة المحاولة
          </Button>
        </div>
      )}

      <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-extrabold text-cyan-300"><Cpu className="size-4" /> Qwen 2.5 — نموذج مجاني على جهازك</p>
          {qwen.enabled ? (
            <Button type="button" size="sm" variant="outline" onClick={qwen.stop} disabled={loading}>إيقاف النموذج</Button>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => void qwen.start()} disabled={loading}>تشغيل وتنزيل النموذج</Button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">اختياري، يتطلب WebGPU وذاكرة رسومية مناسبة. التنزيل الأول كبير (قد يتجاوز 1 جيجابايت) ويستخدم الإنترنت؛ لا يبدأ إلا باختيارك. يولّد شرحاً للأسئلة التعليمية العامة فقط، ولا تُرسل له نصوص الحوادث الشخصية أو بيانات المحادثة.</p>
        {qwen.status === "loading" && (
          <div role="status" className="space-y-1">
            <p className="text-xs font-bold text-cyan-200">تحميل النموذج: {Math.round(qwen.progress * 100)}٪ — يمكنك استخدام المساعد المحلي الآن.</p>
            <progress className="w-full h-2" max={1} value={qwen.progress} aria-label="تحميل نموذج Qwen" />
          </div>
        )}
        {qwen.status === "ready" && <p role="status" className="text-xs font-bold text-emerald-300">جاهز — جرّب: «ما هو التحقق بخطوتين؟» أو «كيف أحمي حسابي؟» ثم «هات مثال».</p>}
        {qwen.status === "error" && <p role="status" className="text-xs font-bold text-amber-200">{qwen.error} سيستمر المساعد المحلي دون انقطاع.</p>}
      </div>

      {engine === "openai" && !qwen.enabled && consent === false && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/5 px-3.5 py-3">
          <p className="text-[11px] font-bold leading-relaxed text-amber-200">
            وضع الخصوصية المحلي مفعّل — محادثتك لا تُرسل لأي خدمة خارجية، والتحليل السياقي من قواعد درعك المحلية.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => toggleConsent(true)} className="shrink-0 gap-1.5 text-xs font-extrabold">
            <ShieldCheck className="size-3.5" aria-hidden />
            أوافق على إثراء الأسئلة التعليمية العامة
          </Button>
        </div>
      )}
      {engine === "openai" && !qwen.enabled && consent === true && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5">
          <p className="text-[11px] font-bold leading-relaxed text-emerald-200/90">
            موافقتك تسمح بإرسال سؤال تعليمي عام ثابت فقط إلى النموذج الخارجي إن كان متاحاً. لا تُرسل نصوص محادثتك أو بلاغاتك عبر هذا المساعد؛ الحالات الشخصية محلية.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => toggleConsent(false)} className="shrink-0 text-xs font-extrabold">
            رجوع للوضع المحلي
          </Button>
        </div>
      )}

      {/* اقتراحات */}
      {messages.length <= 1 && !loading && (
        <div>
          <p className="mb-2 text-xs font-bold text-muted-foreground">جرّب أن تبدأ بأحد هذه الأسئلة:</p>
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void send(s)}
                className="rounded-full border border-cyan-500/30 bg-cyan-500/5 px-3 py-1.5 text-xs font-bold text-cyan-200 transition-colors hover:bg-cyan-500/15"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* مربع الإدخال */}
      <div className="flex items-end gap-2">
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="اكتب سؤالك أو احكِ بحالتك… (Enter للإرسال، Shift+Enter لسطر جديد)"
          rows={2}
          maxLength={2000}
          disabled={loading}
          className="min-h-[52px] flex-1 resize-none text-sm"
          aria-label="نص رسالتك للمساعد"
        />
        <Button
          type="button"
          onClick={() => void send()}
          disabled={loading || !input.trim()}
          className="h-[52px] gap-2 bg-primary px-5 font-extrabold text-primary-foreground hover:bg-primary/90"
          aria-label="إرسال الرسالة"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <SendHorizonal className="size-4" aria-hidden />}
          إرسال
        </Button>
      </div>

      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5" aria-hidden />
        إجابات المساعد إرشادية عامة — لا تعتبر تشخيصاً نهائياً لحالتك، وفي حالات الخطر البدني تواصل مع الجهات الأمنية المحلية فوراً.
      </p>
    </div>
  );
}
