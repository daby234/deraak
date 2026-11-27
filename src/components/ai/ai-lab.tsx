"use client";

/**
 * مختبر الأمن الأخلاقي — v3.4.3.
 *
 * مسار منفصل داخل CYBER AI لمن يملك أصولاً ويريد مراجعتها دفاعياً:
 * 1) مراجعة ساكنة لملف كود/إعدادات/بريد (قواعد نمطية حقيقية + قراءة خبير اختيارية).
 * 2) إثبات ملكية نطاق (TXT أو .well-known) ثم فحص نشط واحد محدود (ترويسات).
 *
 * ضمانات معروضة للمستخدم دائماً:
 * - لا فحص نشط إلا على نطاق مُثبت الملكية خلال 24 ساعة وبعد تفعيل إدارة المنصة.
 * - الأسرار المكتشفة تُغطى — الفاحص لا يعرضها كاملة إطلاقاً.
 * - النتائج «مؤشرات مراجعة» — لا «اختراق ناجح» ولا «ثغرة مؤكدة».
 */
import { useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BadgeCheck,
  FileSearch,
  FlaskConical,
  Globe,
  Info,
  Loader2,
  Network,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { HonestNote, ModeBadge, ResultCard } from "@/components/ai/ai-shared";

type Finding = { id: string; title: string; severity: string; line?: number; evidence: string; note: string; fix: string; confidence: string };
type ReviewResponse = {
  kind: string;
  findings: Finding[];
  stats: { lines: number; urls: number; accounts: number };
  note: string;
  meta?: { sha256: string; sizeBytes: number; name: string; mode: string };
  expert?: { mode: "ai" | "local"; advisory: string; priorities: Array<{ title: string; detail: string }>; note?: string };
};
type InspectResponse = {
  ok: boolean;
  domain: string;
  request: { status: number; durationMs: number; method: string; url: string; redirects?: number; finalUrl?: string };
  securityTxt?: { present: boolean; hasContact: boolean; hasExpires: boolean; note?: string };
  score: number;
  findings: Array<{ name: string; status: string; detail: string }>;
  expert?: { mode: "ai" | "local"; advisory: string; headers: Array<{ name: string; status: string; detail: string }>; priorities: Array<{ title: string; detail: string }>; note?: string };
  authorization: { method: string; scope: string; note: string };
};

const SEV_STYLE: Record<string, string> = {
  critical: "border-red-500/40 bg-red-500/10 text-red-200",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-200",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  low: "border-border bg-muted/40 text-muted-foreground",
  info: "border-border bg-muted/40 text-muted-foreground",
};
const SEV_LABEL: Record<string, string> = { critical: "حرج", high: "عالٍ", medium: "متوسط", low: "منخفض", info: "معلومة" };
const HEAD_STYLE: Record<string, string> = { good: "text-emerald-300", weak: "text-amber-300", missing: "text-red-300" };
const HEAD_LABEL: Record<string, string> = { good: "جيدة", weak: "ضعيفة", missing: "مفقودة" };

export function AiEthicalLab() {
  const [tool, setTool] = useState<"review" | "domain">("review");
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <FlaskConical className="size-4 text-cyan-300" aria-hidden />
          مختبر الأمن الأخلاقي — مراجعة دفاعية لأصولك أنت فقط
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          هذا القسم للأصوات المصرّح بها: ملفات تملكها، ونطاقات تملكها وتثبت ملكيتها برمز فريد. لا فحص لمواقع الآخرين، لا مسح
          منافذ، لا محاولات دخول، ولا استغلال — مراجعة ساكنة وترويسات فقط، وأي نشاط مسجَّل بلا محتوى للتدقيق.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="أدوات المختبر">
        {[
          { id: "review" as const, label: "مراجعة ملف أو كود", icon: FileSearch },
          { id: "domain" as const, label: "فحص نطاق مصرّح به", icon: Globe },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tool === t.id}
              onClick={() => setTool(t.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition-all ${
                tool === t.id ? "border-cyan-500/45 bg-cyan-500/15 text-cyan-200" : "border-transparent text-muted-foreground hover:bg-primary/10"
              }`}
            >
              <Icon className="size-4" aria-hidden />
              {t.label}
            </button>
          );
        })}
      </div>

      {tool === "review" ? <FileReviewTool /> : <DomainTool />}
    </div>
  );
}

/* ═══ 1) مراجعة ساكنة لملف ═══ */

function FileReviewTool() {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"code-config" | "email-message">("code-config");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReviewResponse | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(f: File | null) {
    setError(null);
    setResult(null);
    if (!f) return;
    if (f.size > 256 * 1024) {
      setError("الحد 256 كيلوبايت للملف النصي — اقطع الجزء المهم أو افحص ملفاً أصغر");
      return;
    }
    setFile(f);
  }

  async function review() {
    if (!file) {
      setError("اختر ملفاً نصياً أولاً (كود، إعدادات، بريد بصيغة نص)");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
        r.onerror = () => reject(new Error("read-error"));
        r.readAsDataURL(file);
      });
      const res = await fetch("/api/ai/file-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime: file.type || "text/plain", dataBase64, mode, consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر الفحص — أعد المحاولة");
        return;
      }
      setResult(data as ReviewResponse);
      toast.success("اكتمل الفحص الساكن — راجع المؤشرات أدناه");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <ResultCard title="اختر ملفاً نصياً لمراجعة ساكنة">
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept=".txt,.json,.env,.conf,.cfg,.ini,.yaml,.yml,.toml,.js,.ts,.py,.php,.html,.css,.eml,.log,.md,.sh"
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
          aria-label="اختيار ملف نصي للفحص"
        />
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
          className="cursor-pointer rounded-xl border border-dashed border-cyan-500/40 bg-cyan-500/5 px-4 py-6 text-center transition-colors hover:bg-cyan-500/10"
        >
          <FileSearch className="mx-auto size-7 text-cyan-300" aria-hidden />
          <p className="mt-2 text-sm font-bold text-foreground">{file ? file.name : "اضغط لاختيار ملف — لا يُرفع لأي تخزين ولا يُنفَّذ"}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">نصوص وإعدادات وأكواد حتى 256KB — الثنائيات تُرفض لا تُفك</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-muted-foreground">نوع الفحص:</span>
          {[
            { id: "code-config" as const, label: "كود / إعدادات" },
            { id: "email-message" as const, label: "بريد / رسالة مشبوهة" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-extrabold transition-colors ${
                mode === m.id ? "border-primary/45 bg-primary/15 text-amber-200" : "border-border text-muted-foreground hover:bg-primary/10"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <ConsentRow
          checked={consent}
          onChange={setConsent}
          id="lab-review-consent"
          label="أوافق على قراءة خبير إضافية عبر نموذج ذكاء اصطناعي خارجي — القواعد الساكنة تعمل دائماً محلياً بلا إرسال، والخبير يضيف تعليقاً أعمق (المرفق لا يُخزَّن ولا الأسرار تُكشف له)."
        />

        <div className="mt-3 flex items-center gap-2">
          <Button type="button" onClick={() => void review()} disabled={loading || !file} className="gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90">
            {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileSearch className="size-4" aria-hidden />}
            فحص ساكن الآن
          </Button>
          {file && (
            <Button type="button" variant="outline" size="sm" onClick={() => { setFile(null); setResult(null); }} className="text-xs">
              إزالة الملف
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm font-bold text-red-300">
            {error}
          </p>
        )}
      </ResultCard>

      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <ResultCard title={`نتيجة الفحص الساكن — ${result.findings.length} مؤشراً`}>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] font-bold text-muted-foreground" dir="ltr">
              {result.meta && <span className="rounded-md border border-border bg-background px-2 py-1 font-mono">SHA-256: {result.meta.sha256.slice(0, 16)}…</span>}
              {result.meta && <span>{Math.round(result.meta.sizeBytes / 1024)}KB</span>}
              <span dir="rtl">أسطر: {result.stats.lines} | روابط مرصودة: {result.stats.urls} | حسابات: {result.stats.accounts}</span>
            </div>
            {result.findings.length === 0 ? (
              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4" role="status">
                <ShieldCheck className="mt-0.5 size-6 shrink-0 text-emerald-300" aria-hidden />
                <div>
                  <p className="text-sm font-extrabold text-emerald-300">لا مؤشرات معروفة في القواعد الحالية</p>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-200/80">نظافة القواعد ≠ ضمان أمني كامل — الفحص الساكن يغطي الأنماط المعروفة فقط. راجع أدلة الأمان للأصول الأهم.</p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {result.findings.map((f, i) => (
                  <div key={i} className={`rounded-xl border p-3.5 ${SEV_STYLE[f.severity] ?? SEV_STYLE.low}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-extrabold">{f.title}</p>
                      <div className="flex items-center gap-1.5 text-[11px] font-extrabold">
                        <span>{SEV_LABEL[f.severity] ?? f.severity}</span>
                        {f.line && <span dir="ltr" className="rounded bg-black/30 px-1.5 py-0.5 font-mono">سطر {f.line}</span>}
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed opacity-95">{f.note}</p>
                    <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                      <span className="font-extrabold">الدليل المُغطى:</span> <span dir="ltr" className="font-mono">{f.evidence}</span>
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                      <span className="font-extrabold">الإصلاح:</span> {f.fix}
                    </p>
                    <p className="mt-1 text-[10px] font-bold opacity-70">الثقة: {f.confidence}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 space-y-2">
              <HonestNote>{result.note}</HonestNote>
              {result.expert && result.expert.note && <HonestNote>{result.expert.note}</HonestNote>}
            </div>
          </ResultCard>

          {result.expert?.advisory && (
            <ResultCard title="قراءة الخبير الإضافية">
              <ModeBadge mode={result.expert.mode === "ai" ? "ai" : "local"} />
              <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/95">{result.expert.advisory}</p>
              {result.expert.priorities.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {result.expert.priorities.map((p, i) => (
                    <li key={i} className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs leading-relaxed">
                      <span className="font-extrabold text-amber-200">{i + 1}. {p.title}</span> — {p.detail}
                    </li>
                  ))}
                </ul>
              )}
            </ResultCard>
          )}
        </motion.div>
      )}
    </div>
  );
}

/* ═══ 2) تحقق ملكية نطاق + فحص ترويسات محدود ═══ */

function DomainTool() {
  const [domain, setDomain] = useState("");
  const [token, setToken] = useState<{ token: string; expiresAt: string } | null>(null);
  const [verified, setVerified] = useState<string | null>(null);
  const [inspectConsent, setInspectConsent] = useState(false);
  const [busy, setBusy] = useState<"none" | "issue" | "verify" | "inspect">("none");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InspectResponse | null>(null);

  async function issue() {
    setError(null);
    setResult(null);
    setVerified(null);
    if (!domain.trim()) return;
    setBusy("issue");
    try {
      const res = await fetch("/api/lab/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر إصدار الرمز");
        return;
      }
      setToken({ token: data.token, expiresAt: data.expiresAt });
      toast.success("صُدر رمز التحقق — انشره ثم أكمل التحقق");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setBusy("none");
    }
  }

  async function verify() {
    setError(null);
    setBusy("verify");
    try {
      const res = await fetch("/api/lab/domain/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "التحقق لم ينجح — تأكد من نشر الرمز");
        return;
      }
      setVerified(data.method ?? "تم");
      toast.success("الملكية مثبتة — الفحص النشط المحدود متاح الآن على هذا النطاق");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setBusy("none");
    }
  }

  async function inspect() {
    setError(null);
    setResult(null);
    setBusy("inspect");
    try {
      const res = await fetch("/api/lab/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain, consent: inspectConsent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر الفحص");
        return;
      }
      setResult(data as InspectResponse);
      toast.success("اكتمل فحص الترويسات — راجع التقييم أدناه");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setBusy("none");
    }
  }

  return (
    <div className="space-y-4">
      <ResultCard title="نطاق تملكه وتريد مراجعة تحصينه">
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="example.com — بروتوكول ولا مسار"
              dir="ltr"
              className="h-11 font-mono text-sm"
              aria-label="النطاق المصرّح به"
            />
            <Button type="button" onClick={() => void issue()} disabled={busy !== "none" || !domain.trim()} className="h-11 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90">
              {busy === "issue" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Globe className="size-4" aria-hidden />}
              إصدار رمز تحقق
            </Button>
          </div>

          {token && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-2.5 rounded-xl border border-cyan-500/35 bg-cyan-500/5 p-3.5">
              <p className="text-xs font-extrabold text-cyan-200">خطوة واحدة إثبات تحكم: انشر الرمز بأي طريقة ثم اضغط «تحقق»:</p>
              <p className="rounded-lg bg-black/40 px-3 py-2 font-mono text-xs text-cyan-100" dir="ltr">
                TXT &nbsp;@&nbsp; → &nbsp;{token.token}
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                أو انشر الملف <span dir="ltr" className="font-mono">/.well-known/deraak-verify.txt</span> في جذر الموقع بحتوى الرمز. الرمز ساري حتى{" "}
                {new Date(token.expiresAt).toLocaleString("ar", { hour: "2-digit", minute: "2-digit" })}.
              </p>
              <Button type="button" onClick={() => void verify()} disabled={busy !== "none"} className="gap-2 text-xs font-extrabold" variant="outline">
                {busy === "verify" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Network className="size-3.5" aria-hidden />}
                تحقق من الملكية الآن
              </Button>
              {verified && (
                <p className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                  <BadgeCheck className="size-4" aria-hidden />
                  الملكية مثبتة ({verified === "txt" ? "سجل TXT" : "ملف التحقق"}) — تفويض الفحص النشط 24 ساعة على هذا النطاق حصراً.
                </p>
              )}
            </motion.div>
          )}

          <ConsentRow
            checked={inspectConsent}
            onChange={setInspectConsent}
            id="lab-inspect-consent"
            label="أوافق على قراءة خبير إضافية عبر نموذج خارجي (تُرسل الترويسات الملاحظة فقط) — التقييم بالقواعد المحلية يعمل دائماً بلا إرسال."
          />

          <Button
            type="button"
            onClick={() => void inspect()}
            disabled={busy !== "none" || !verified}
            className="gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
            title={verified ? "GETان مقيّدان على النطاق المتحقق منه: ترويسات + security.txt" : "أثبت الملكية أولاً"}
          >
            {busy === "inspect" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
            فحص ترويسات الأمان (نشط — محدود)
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            الفحص النشط = GETان مقيّدان عبر درع SSRF كامل (ترويسات الصفحة + security.txt): لا مسح منافذ، لا محاولات دخول، لا استغلال،
            ولا متابعة توجيه غير متحقق منها. حد المهام 6/ساعة لكل نطاق مهما تعددت الأجهزة. إن كان المختبر معطلاً من إدارة المنصة سترى رسالة صادقة بذلك.
          </p>
        </div>
        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm font-bold text-red-300">
            {error}
          </p>
        )}
      </ResultCard>

      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <ResultCard title={`تقييم التحصين — ${result.domain}`}>
            <div className="mb-3 flex flex-wrap items-center gap-3 text-xs font-bold text-muted-foreground" dir="ltr">
              <span className="rounded-md border border-border bg-background px-2 py-1 font-mono">HTTP {result.request.status}</span>
              <span>{result.request.durationMs}ms</span>
              <span dir="rtl">{result.request.method}</span>
            </div>
            <div className="mb-3 h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={result.score} aria-valuemin={0} aria-valuemax={100}>
              <div className={`h-full rounded-full transition-all duration-700 ${result.score >= 70 ? "bg-emerald-400" : result.score >= 40 ? "bg-amber-400" : "bg-red-400"}`} style={{ width: `${Math.max(3, result.score)}%` }} />
            </div>
            <p className="mb-3 text-xs font-bold text-muted-foreground">درجة التحصين التقريبية من القواعد المحلية: {result.score}/100 — مؤشر وليست شهادة أمن.</p>
            <div className="space-y-2">
              {result.findings.map((f, i) => (
                <div key={i} className="rounded-xl border border-border bg-background/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs font-extrabold text-foreground" dir="ltr">{f.name}</p>
                    <span className={`text-[11px] font-extrabold ${HEAD_STYLE[f.status] ?? "text-muted-foreground"}`}>{HEAD_LABEL[f.status] ?? f.status}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{f.detail}</p>
                </div>
              ))}
            </div>
            {typeof result.request.redirects === "number" && result.request.redirects > 0 && (
              <p className="mt-2 text-[11px] font-bold text-muted-foreground">
                سلسلة التوجيه: {result.request.redirects} قفزة متحقق منها (كل وجهة عبر درع SSRF نفسه) — الوجهة النهائية: <span dir="ltr" className="font-mono">{result.request.finalUrl ?? "—"}</span>
              </p>
            )}
            {result.securityTxt && (
              <div className="mt-3 rounded-xl border border-border bg-background/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs font-extrabold text-foreground" dir="ltr">security.txt</p>
                  <span className={`text-[11px] font-extrabold ${result.securityTxt.present ? "text-emerald-300" : "text-amber-300"}`}>
                    {result.securityTxt.present ? "منشورة" : "غير منشورة"}
                  </span>
                </div>
                {result.securityTxt.present && (
                  <p className="mt-1 text-[11px] font-bold text-muted-foreground">
                    Contact: {result.securityTxt.hasContact ? "موجود ✓" : "مفقود ✗"} · Expires: {result.securityTxt.hasExpires ? "موجود ✓" : "مفقود ✗"}
                  </p>
                )}
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{result.securityTxt.note}</p>
              </div>
            )}
            <div className="mt-3 space-y-2">
              <HonestNote>{result.authorization.scope} — {result.authorization.note}</HonestNote>
              {result.expert?.note && <HonestNote>{result.expert.note}</HonestNote>}
            </div>
          </ResultCard>

          {result.expert?.advisory && (
            <ResultCard title="قراءة الخبير الإضافية">
              <ModeBadge mode={result.expert.mode === "ai" ? "ai" : "local"} />
              <p className="mt-2.5 text-sm leading-relaxed text-foreground/95">{result.expert.advisory}</p>
              {result.expert.priorities.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {result.expert.priorities.map((p, i) => (
                    <li key={i} className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs leading-relaxed">
                      <span className="font-extrabold text-amber-200">{i + 1}. {p.title}</span> — {p.detail}
                    </li>
                  ))}
                </ul>
              )}
            </ResultCard>
          )}
        </motion.div>
      )}
    </div>
  );
}

/* ═══ موافق واضحة قصيرة — نمط موحّد داخل المختبر ═══ */

export function ConsentRow({ checked, onChange, id, label }: { checked: boolean; onChange: (v: boolean) => void; id: string; label: string }) {
  return (
    <label htmlFor={id} className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-amber-400" />
      <span className="text-[11px] font-bold leading-relaxed text-foreground">
        <Info className="ml-1 inline size-3.5 text-primary" aria-hidden />
        {label}
      </span>
    </label>
  );
}
