"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Loader2, Send, ShieldAlert, Sparkles } from "lucide-react";
import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";

/**
 * v3.5.0 — الوكيل السيبراني الدفاعي: حوار سؤال-سؤال بنتيجة منظمّة.
 * الخصوصية: لا تخزين خادمي للمحادثة — التاريخ في حالة المكوّن حصراً
 * وينزول بتحديث الصفحة (زائل عمداً). الإثراء الخارجي بموافقة صريحة.
 */

interface AgentIoc { ref: string; kind: string; display: string; origin: string }
interface AgentOutcome {
  mode: "ai" | "local";
  privacyLocal: boolean;
  typeLabel: string;
  observedFacts: string[];
  inferences: string[];
  confidenceLevel: "low" | "medium" | "high";
  confidenceNote: string;
  evidenceRefs: string[];
  iocs: AgentIoc[];
  recommendedActions: string[];
  urgency: "routine" | "elevated" | "urgent";
  nextQuestion: string | null;
  dialogueReply?: string;
  limitations: string[];
  dataSources: string[];
  asOf: string;
  note?: string;
}

const URGENCY: Record<AgentOutcome["urgency"], { label: string; cls: string }> = {
  routine: { label: "روتيني — لا خطر مباشر ظاهر", cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" },
  elevated: { label: "مرتفع — تصرّف اليوم", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  urgent: { label: "عاجل — أمّن حسابك وسلامتك الآن", cls: "border-red-500/40 bg-red-500/10 text-red-300" },
};

const CONF_LABEL: Record<AgentOutcome["confidenceLevel"], string> = {
  low: "منخفضة", medium: "متوسطة", high: "مرتفعة",
};

export function CyberAiAgent() {
  const [messages, setMessages] = useState<Array<{ role: "user" | "agent"; content: string }>>([]);
  const [input, setInput] = useState("");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AgentOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, result]);

  async function send() {
    const c = input.trim();
    if (!c || loading) return;
    if (messages.length >= 20) {
      setError("وصل الحوار إلى الحد المسموح — ابدأ حواراً جديداً.");
      return;
    }
    setInput("");
    setError(null);
    const next = [...messages, { role: "user" as const, content: c }];
    setMessages(next);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/cyber-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next, consent }),
      });
      const data = (await res.json()) as AgentOutcome & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "تعذر التحليل — أعد المحاولة");
        return;
      }
      setResult(data);
      // لا تُخفِ التصنيف والنصيحة في لوحة التفاصيل: اعرض ملخصهما في الحوار نفسه.
      const reply = data.dialogueReply ?? [
        `التصنيف المبدئي: ${data.typeLabel} — ${URGENCY[data.urgency].label}.`,
        ...data.recommendedActions.slice(0, 2),
        ...(data.nextQuestion ? [data.nextQuestion] : []),
      ].join("\n");
      setMessages([...next, { role: "agent", content: reply.slice(0, 2000) }]);
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setMessages([]);
    setResult(null);
    setError(null);
  }

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-xs leading-relaxed text-muted-foreground">
        <ShieldAlert className="ml-1 inline size-4 text-primary" aria-hidden />
        وكيل دفاعي يصنّف حالتك مبدئياً ويستخرج المؤشرات ويرتب خطوات السلامة — <span className="font-bold text-foreground">لا يتواصل مع أي طرف، لا ينفذ أي أمر، ولا يثبت وقائع</span>.
        المحادثة <span className="font-bold text-foreground">لا تُخزَّن على الخادم إطلاقاً</span> — تنزول بتحديث الصفحة عمداً.
      </div>

      {/* سجل الحوار */}
      <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border bg-card/60 p-3">
        {messages.length === 0 && (
          <p className="py-6 text-center text-xs text-muted-foreground">
            ابدأ بوصف ما حدث بلغتك العادية — سطر واحد يكفي للبداية، وسأسألك سؤالاً واحداً في كل خطوة.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-start" : "justify-end"}`}>
            <div className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed ${m.role === "user" ? "bg-primary/15 text-foreground" : "whitespace-pre-line border border-primary/25 bg-primary/5 text-muted-foreground"}`}>
              {m.role === "agent" && <Bot className="ml-1 inline size-3.5 text-primary" aria-hidden />}
              {m.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-end">
            <div className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="ml-1 inline size-3.5 animate-spin" aria-hidden /> يحلل…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
          placeholder="اكتب ما حدث… (أو أجب عن سؤالي السابق)"
          className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary/50"
          maxLength={2000}
          aria-label="رسالتك للوكيل السيبراني"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={loading || !input.trim()}
          className="shrink-0 rounded-xl bg-primary px-4 py-2.5 text-sm font-extrabold text-primary-foreground disabled:opacity-40"
          aria-label="أرسل"
        >
          <Send className="size-4" aria-hidden />
        </button>
        {messages.length > 0 && (
          <button type="button" onClick={reset} disabled={loading} className="shrink-0 rounded-xl border border-border px-3 text-xs font-bold text-muted-foreground hover:text-foreground">
            حوار جديد
          </button>
        )}
      </div>

      <ExternalConsentRow
        id="consent-cyber-agent"
        checked={consent}
        onChange={setConsent}
        label="أسمح بإرسال نص حواري إلى مزود ذكاء اصطناعي خارجي لإثراء التصنيف — دون تفعيل يبقى التحليل محلياً بقواعد درعك داخل الخادم بالكامل"
      />

      {error && <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300">{error}</div>}

      {result && (
        <div className="rounded-2xl border border-border bg-card/70 p-4">
          <LocalModeBadge privacyLocal={result.privacyLocal} />
          {result.note && <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-300">{result.note}</div>}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-primary/15 px-3 py-1.5 text-sm font-black text-foreground">{result.typeLabel}</span>
            <span className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${URGENCY[result.urgency].cls}`}>{URGENCY[result.urgency].label}</span>
            <span className="rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-muted-foreground">
              ثقة {CONF_LABEL[result.confidenceLevel]} — {result.confidenceNote}
            </span>
            <span className="rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-muted-foreground">mode: {result.mode}</span>
          </div>

          {result.observedFacts.length > 0 && (
            <div className="mt-3">
              <h4 className="text-xs font-black text-foreground">وقائع ملاحظة (من نصك حصراً)</h4>
              <ul className="mt-1 list-disc space-y-1 pr-5 text-xs text-muted-foreground">
                {result.observedFacts.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          )}

          {result.inferences.length > 0 && (
            <div className="mt-3">
              <h4 className="text-xs font-black text-foreground">استنتاجات مبدئية موسومة — ليست إثباتاً</h4>
              <ul className="mt-1 list-disc space-y-1 pr-5 text-xs text-muted-foreground">
                {result.inferences.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          )}

          {result.iocs.length > 0 && (
            <div className="mt-3">
              <h4 className="text-xs font-black text-foreground">المؤشرات الدفاعية المستخرجة — لا تُنشر علناً</h4>
              <div className="mt-1 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-muted-foreground"><th className="p-1 text-right">المرجع</th><th className="p-1 text-right">النوع</th><th className="p-1 text-right">القيمة الآمنة للعرض</th></tr></thead>
                  <tbody>
                    {result.iocs.map((i) => (
                      <tr key={i.ref} className="border-t border-border/60">
                        <td className="p-1 font-mono text-primary">{i.ref}</td>
                        <td className="p-1">{i.kind}</td>
                        <td className="p-1 break-all font-mono">{i.display}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="mt-3">
            <h4 className="text-xs font-black text-foreground">
              <Sparkles className="ml-1 inline size-3.5 text-primary" aria-hidden /> خطوات السلامة المرتبة — ابدأ بأولها الآن
            </h4>
            <ol className="mt-1 list-decimal space-y-1 pr-5 text-xs leading-relaxed text-foreground">
              {result.recommendedActions.map((a, i) => <li key={i}>{a}</li>)}
            </ol>
          </div>

          <div className="mt-3 rounded-xl border border-border/60 bg-background/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
            <span className="font-bold text-foreground">حدود صادقة:</span> {result.limitations.join(" · ")}
            <div className="mt-1">مصادر: {result.dataSources.join("، ")} · وقت التحليل: {new Date(result.asOf).toLocaleString("ar")}</div>
          </div>
        </div>
      )}
    </div>
  );
}
