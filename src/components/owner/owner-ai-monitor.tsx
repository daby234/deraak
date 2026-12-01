"use client";

/**
 * مراقبة الذكاء الاصطناعي والمختبر — لوحة المالك (v3.4.3).
 * حالة المحركات بأربع حالات صادقة، عدادات الاستخدام لكل أداة (بلا أي محتوى
 * مستخدمين)، مفتاح إيقاف المختبر الأخلاقي، وأحداث الحدث والتفويضات النشطة.
 */
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  BadgeCheck,
  CircleOff,
  FlaskConical,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface GeminiPilotResult {
  ok: boolean;
  reason?: string;
  engine?: string;
  model?: string;
  matchesExpected?: boolean;
  local?: { classification: string; urgency: string; actions: string[]; followUp: string | null; matchesExpected: boolean };
  hybrid?: { mode: "agreement" | "disagreement" | "local-fallback"; classification: string; urgency: string; actions: string[]; followUp: string | null; expected: string };
  result?: { classification: string; urgency: string; explanation: string; actions: string[]; followUp: string };
}
interface MonitorData {
  geminiPilot?: { configured: boolean; model: string; scope: string };
  status: {
    overall: string;
    overallLabel: string;
    cached: boolean;
    checkedAt: string;
    vision: boolean;
    deep: boolean;
    engines: Array<{ engine: string; state: string; label: string; model?: string; note?: string }>;
  };
  metrics: {
    kinds: Array<{ kind: string; label: string; total: number; ai: number; local: number; rejected: number; visionImages: number }>;
    rejects: Record<string, number>;
    note: string;
  };
  lab: {
    degraded?: { labEvents: boolean; labAuthorizations: boolean };
    enabled: boolean;
    events: Array<{ kind: string; domain: string | null; outcome: string; detail: string; createdAt: string }>;
    authorizations: Array<{ domain: string; verifiedAt: string; expiresAt: string; method: string | null }>;
  };
}

const STATE_STYLE: Record<string, { cls: string; label: string }> = {
  responding: { cls: "text-emerald-300", label: "تجيب فعلياً" },
  configured: { cls: "text-amber-300", label: "مهيأة (لم تُجرّب)" },
  degraded: { cls: "text-orange-300", label: "متقطعة" },
  unavailable: { cls: "text-red-300", label: "غير متاحة" },
};
const REJECT_LABEL: Record<string, string> = {
  "rate-limit": "تجاوز الحدود",
  validation: "مدخلات مرفوضة",
  "consent-local": "اختيار وضع محلي",
  disabled: "مفتاح إيقاف/تفويض",
  auth: "غير مصرح",
};
const EVENT_LABEL: Record<string, string> = {
  "verify-request": "طلب تحقق ملكية",
  "verify-success": "ملكية مثبتة",
  "verify-fail": "فشل تحقق",
  "headers-inspect": "فحص ترويسات نشط",
  "static-review": "مراجعة ساكنة",
  "kill-switch": "مفتاح الإيقاف",
  "ssrf-block": "حجب درع SSRF",
};

export function OwnerAiMonitor() {
  const [data, setData] = useState<MonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [geminiCase, setGeminiCase] = useState<"phishing" | "compromise" | "blackmail" | "ambiguous" | "device" | "followup" | "education">("phishing");
  const [geminiLoading, setGeminiLoading] = useState(false);
  const [geminiResult, setGeminiResult] = useState<GeminiPilotResult | null>(null);

  async function testGemini() {
    setGeminiLoading(true);
    setGeminiResult(null);
    try {
      const res = await fetch("/api/owner/gemini-test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario: geminiCase }),
      });
      const result = await res.json() as GeminiPilotResult;
      setGeminiResult(result);
    } catch { setGeminiResult({ ok: false, reason: "connection" }); }
    finally { setGeminiLoading(false); }
  }

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await fetch("/api/owner/ai-monitor", { cache: "no-store", signal });
      if (res.ok) {
        const result = (await res.json()) as MonitorData;
        if (!signal?.aborted) setData(result);
      }
    } catch {
      /* تُعرض حالة غير متاحة */
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function toggleLab(enabled: boolean) {
    setToggling(true);
    try {
      const res = await fetch("/api/owner/lab-control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const d = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (res.ok && d?.ok) {
        toast.success(enabled ? "فُعّل الفحص النشط للمختبر" : "أُوقف الفحص النشط للمختبر فوراً — كل المهام القائمة تُرفض الآن");
        await load();
      } else {
        toast.error(d?.error ?? "تعذر تنفيذ التغيير");
      }
    } catch {
      toast.error("تعذر الاتصال");
    } finally {
      setToggling(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
      </div>
    );
  }
  if (!data) {
    return (
      <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-300" role="alert">
        تعذر جلب بيانات المراقبة — أعد المحاولة.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {/* حالة المحركات */}
      <div className="rounded-2xl border border-primary/25 bg-card/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
            <Activity className="size-4 text-cyan-300" aria-hidden />
            حالة المحركات — {data.status.overallLabel}
            {data.status.cached && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-bold text-muted-foreground">من ذاكرة فحص حديث</span>}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()} className="gap-1.5 text-xs">
            <RefreshCw className="size-3.5" aria-hidden />
            فحص حي جديد
          </Button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {data.status.engines.map((e) => {
            const st = STATE_STYLE[e.state] ?? STATE_STYLE.unavailable;
            return (
              <div key={e.engine} className="rounded-xl border border-border bg-background/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-foreground">{e.label}</p>
                  <span className={`text-[11px] font-extrabold ${st.cls}`}>{st.label}</span>
                </div>
                {e.note && <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{e.note}</p>}
                <p className="mt-1 text-[10px] font-bold text-muted-foreground" dir="ltr">
                  model: {e.model ?? "—"}
                </p>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          الرؤية (تحليل الصور): {data.status.vision ? "متاحة" : "غير متاحة"} — هذه حالة التهيئة فقط، وليست اختبار اتصال حي. اختبار Gemini المنفصل أدناه يستخدم حالة اصطناعية عند طلبك.
        </p>
      </div>

      {/* تجربة Gemini منفصلة عن معالجة محادثات المستخدمين. */}
      <div className="rounded-2xl border border-primary/25 bg-card/50 p-4">
        <p className="text-sm font-extrabold text-foreground">GHOST AI — مختبر المقارنة الهجين للمالك</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {data.geminiPilot?.configured ? "المفتاح مهيأ — الاستجابة الحية لم تثبت إلا بعد الاختبار." : "غير مهيأ — أضف GEMINI_API_KEY إلى إعدادات الخادم."}
          {" "}النموذج: <span dir="ltr">{data.geminiPilot?.model ?? "—"}</span>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">اختبار تطوير للمالك البالغ فقط بحالات اصطناعية ثابتة. التحليل المحلي أولاً؛ لا ترسل محادثات المستخدمين إلى Gemini. عند التعطل أو الاختلاف تعتمد نتيجة المحلي مؤقتاً ولا تُخفض الأولوية المحلية. إرشادات Gemini منفصلة للمراجعة. الخطة المجانية قد تستخدم مدخلات الاختبار لتحسين خدمات Google.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <select aria-label="حالة الاختبار الاصطناعية" value={geminiCase} disabled={geminiLoading} onChange={e => { setGeminiCase(e.target.value as typeof geminiCase); setGeminiResult(null); }} className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground">
            <option value="phishing">تصيّد احتيالي وهمي</option>
            <option value="compromise">فقدان حساب تجريبي</option>
            <option value="blackmail">ابتزاز وهمي</option>
            <option value="ambiguous">بلاغ اختراق مبهم</option>
            <option value="device">اشتباه اختراق هاتف</option>
            <option value="followup">تصيد — متابعة وفقدان الوصول</option>
            <option value="education">سؤال وقائي بلا حادث</option>
          </select>
          <Button type="button" size="sm" disabled={geminiLoading} onClick={() => void testGemini()} className="gap-1.5">
            {geminiLoading && <Loader2 className="size-4 animate-spin" aria-hidden />}
            تشغيل مقارنة محلية وGemini
          </Button>
        </div>
        {geminiResult?.local && geminiResult.hybrid && (
          <div className="mt-3 rounded-xl border border-border bg-background/50 p-3 text-xs leading-relaxed" role="status">
            <p className="font-bold text-foreground">التحليل المحلي — دون إرسال المحادثة إلى مزود خارجي</p>
            <p>التصنيف: {geminiResult.local.classification} · الأولوية: {geminiResult.local.urgency}</p>
            <p>التوقع: {geminiResult.hybrid.expected} — {geminiResult.local.matchesExpected ? "مطابق" : "مختلف، يحتاج مراجعة"}</p>
            <p className="mt-2 font-bold text-foreground">قرار المختبر: {geminiResult.hybrid.mode === "agreement" ? "اتفاق المحركين مع التوقع" : geminiResult.hybrid.mode === "local-fallback" ? "رجوع للمحلي لتعذر Gemini" : "اختلاف — مراجعة مطلوبة، اعتماد المحلي مؤقتاً"}</p>
            <p>التصنيف: {geminiResult.hybrid.classification} · الأولوية: {geminiResult.hybrid.urgency}</p>
            <ol className="mt-2 list-decimal space-y-1 pr-5">{geminiResult.hybrid.actions.map((a, i) => <li key={i}>{a}</li>)}</ol>
            {geminiResult.hybrid.followUp && <p>{geminiResult.hybrid.followUp}</p>}
          </div>
        )}
        {geminiResult?.ok && geminiResult.result && (
          <div className="mt-3 rounded-xl border border-border bg-background/50 p-3 text-xs leading-relaxed" role="status">
            <p className="font-bold text-emerald-300">استجابة حية من Gemini للمراجعة — نموذج {geminiResult.model}</p>
            <p className="mt-1">التصنيف: {geminiResult.result.classification} · الأولوية: {geminiResult.result.urgency}</p>
            <p>{geminiResult.matchesExpected ? "التصنيف يطابق التوقع الاختباري." : "التصنيف مختلف عن التوقع الاختباري ويحتاج مراجعة."}</p>
            <p className="mt-2">{geminiResult.result.explanation}</p>
            <ol className="mt-2 list-decimal space-y-1 pr-5">{geminiResult.result.actions.map((a, i) => <li key={i}>{a}</li>)}</ol>
            <p className="mt-2">{geminiResult.result.followUp}</p>
          </div>
        )}
        {geminiResult && !geminiResult.ok && <p className="mt-2 text-xs font-bold text-amber-300" role="alert">لم تكتمل استجابة Gemini: {geminiResult.reason ?? "unknown"}. لم تُستخدم بيانات مستخدمين.</p>}
      </div>

      {/* عدادات الاستخدام */}
      <div className="rounded-2xl border border-primary/25 bg-card/50 p-4">
        <p className="text-sm font-extrabold text-foreground">عدادات الاستخدام لكل أداة</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-right text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="px-2 py-2 font-bold">الأداة</th>
                <th className="px-2 py-2 font-bold">الإجمالي</th>
                <th className="px-2 py-2 font-bold">نموذج حقيقي</th>
                <th className="px-2 py-2 font-bold">محلي</th>
                <th className="px-2 py-2 font-bold">مرفوضة</th>
                <th className="px-2 py-2 font-bold">صور رؤية</th>
              </tr>
            </thead>
            <tbody>
              {data.metrics.kinds.map((k) => (
                <tr key={k.kind} className="border-b border-border/50">
                  <td className="px-2 py-2 font-extrabold text-foreground">{k.label}</td>
                  <td className="px-2 py-2 font-bold" dir="ltr">{k.total}</td>
                  <td className="px-2 py-2 text-emerald-300" dir="ltr">{k.ai}</td>
                  <td className="px-2 py-2 text-zinc-300" dir="ltr">{k.local}</td>
                  <td className="px-2 py-2 text-amber-300" dir="ltr">{k.rejected}</td>
                  <td className="px-2 py-2 text-cyan-300" dir="ltr">{k.visionImages}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {Object.keys(data.metrics.rejects).length > 0 && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            أسباب الرفض: {Object.entries(data.metrics.rejects).map(([r, n]) => `${REJECT_LABEL[r] ?? r}: ${n}`).join(" | ")}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{data.metrics.note}</p>
      </div>

      {/* المختبر الأخلاقي — مفتاح الإيقاف */}
      <div className="rounded-2xl border border-primary/25 bg-card/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
              <FlaskConical className="size-4 text-cyan-300" aria-hidden />
              مختبر الأمن الأخلاقي — الفحص النشط
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              الإيقاف يمنع كل الفحص النشط فوراً على كل النطاقات (التحقق من الملكية يبقى متاحاً لأنه غير تدخلي). الإيقاف عبر هذه البوابة يُوثَّق في سجل تدقيق المالك.
            </p>
          </div>
          {data.lab.enabled ? (
            <Button type="button" onClick={() => void toggleLab(false)} disabled={toggling} className="gap-2 border border-red-500/40 bg-red-500/10 font-extrabold text-red-300 hover:bg-red-500/20">
              {toggling ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldAlert className="size-4" aria-hidden />}
              إيقاف فوري
            </Button>
          ) : (
            <Button type="button" onClick={() => void toggleLab(true)} disabled={toggling} className="gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90">
              {toggling ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
              تفعيل الفحص النشط
            </Button>
          )}
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-xs font-extrabold">
          {data.lab.enabled ? (
            <>
              <BadgeCheck className="size-4 text-emerald-300" aria-hidden />
              <span className="text-emerald-300">الحالة: مفعّل — الفحص النشط المحدود مسموح على النطاقات المتحقق منها</span>
            </>
          ) : (
            <>
              <CircleOff className="size-4 text-red-300" aria-hidden />
              <span className="text-red-300">الحالة: معطّل — كل مهمة نشطة تُرفض برسالة صادقة</span>
            </>
          )}
        </p>
        {(data.lab.degraded?.labEvents || data.lab.degraded?.labAuthorizations) && (
          <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-300">
            تعذر قراءة جزء من بيانات المختبر من القاعدة — القوائم المعروضة قد تكون ناقصة ولا تعني «لا يوجد نشاط». أعد المحاولة لاحقاً.
          </p>
        )}

        {/* التفويضات النشطة */}
        {data.lab.authorizations.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-extrabold text-foreground">تفويضات نشطة ({data.lab.authorizations.length})</p>
            <ul className="mt-1.5 space-y-1.5">
              {data.lab.authorizations.map((a, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/50 px-3 py-2 text-[11px]">
                  <span className="font-mono font-bold text-foreground" dir="ltr">{a.domain}</span>
                  <span className="text-muted-foreground">{a.method === "txt" ? "TXT" : "well-known"} — ينتهي: {new Date(a.expiresAt).toLocaleString("ar")}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* أحداث الحدث */}
        <div className="mt-3">
          <p className="text-xs font-extrabold text-foreground">أحدث الأحداث (بلا أي محتوى فحص)</p>
          {data.lab.events.length === 0 ? (
            <p className="mt-1.5 text-[11px] text-muted-foreground">لا أحداث بعد.</p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {data.lab.events.map((e, i) => (
                <li key={i} className="rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-[11px] leading-relaxed">
                  <span className="font-extrabold text-foreground">{EVENT_LABEL[e.kind] ?? e.kind}</span>
                  {e.domain && <span className="font-mono text-muted-foreground" dir="ltr"> — {e.domain}</span>}
                  <span className={e.outcome === "completed" || e.outcome === "allowed" ? "text-emerald-300" : e.outcome === "rejected" || e.outcome === "failed" ? "text-red-300" : "text-amber-300"}>
                    {" "}
                    — {e.outcome}
                  </span>
                  {e.detail && <span className="text-muted-foreground"> — {e.detail}</span>}
                  <span className="text-muted-foreground/70" dir="ltr"> ({new Date(e.createdAt).toLocaleTimeString("ar")})</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
