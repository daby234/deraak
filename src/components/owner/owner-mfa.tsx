"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Copy, Loader2, ShieldCheck } from "lucide-react";

type Setup = { secret: string; otpauth: string; qrDataUrl?: string };
const inputClass = "h-11 w-full rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-sm text-foreground focus:border-primary/60 focus:outline-none";
const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/15 px-4 text-sm font-bold text-primary hover:bg-primary/25 disabled:opacity-50";

/** Enrollment is explicit. Unenrolled owners keep their existing login. */
export function OwnerMfa({
  onStatusChange,
  onPendingBackupChange,
  onBusyChange,
}: {
  onStatusChange: (enabled: boolean | null) => void;
  onPendingBackupChange: (pending: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  const loadStatus = useCallback(async () => {
    const controller = new AbortController();
    requestRef.current?.abort();
    requestRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/owner/2fa", {
        cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.enabled !== "boolean") throw new Error(data?.error ?? "تعذر قراءة حالة التحقق بخطوتين");
      if (controller.signal.aborted) return;
      setEnabled(data.enabled);
      setRemaining(typeof data.backupCodesRemaining === "number" ? data.backupCodesRemaining : 0);
      onStatusChange(data.enabled);
      if (data.enabled) setSetup(null);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "تعذر الاتصال");
        setEnabled(null);
        onStatusChange(null);
      }
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadStatus(); }, 0);
    return () => { clearTimeout(timer); requestRef.current?.abort(); };
  }, [loadStatus]);

  useEffect(() => {
    if (!backupCodes?.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [backupCodes]);

  async function mutate(payload: Record<string, unknown>) {
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/owner/2fa", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error ?? "تعذر إتمام الطلب");
      controller.signal.throwIfAborted();
      return data;
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (busy || !password) return;
    try {
      const data = await mutate({ action: "setup", password });
      if (typeof data.secret !== "string" || typeof data.otpauth !== "string") throw new Error("لم تصل بيانات الإعداد كاملة — أعد المحاولة");
      setSetup({ secret: data.secret, otpauth: data.otpauth, qrDataUrl: typeof data.qrDataUrl === "string" ? data.qrDataUrl : undefined });
      setPassword("");
      setCode("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر بدء الإعداد"); }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (busy || !code.trim()) return;
    try {
      const data = await mutate({ action: "confirm", code: code.trim() });
      if (data.enabled !== true || !Array.isArray(data.backupCodes) || !data.backupCodes.length ||
          !data.backupCodes.every((value: unknown) => typeof value === "string")) {
        throw new Error("تعذر عرض الرموز الاحتياطية — حدّث الحالة وتحقق من تطبيق المصادقة قبل مغادرة الصفحة");
      }
      setEnabled(true);
      onStatusChange(true);
      setBackupCodes(data.backupCodes);
      onPendingBackupChange(true);
      setRemaining(data.backupCodes.length);
      setSetup(null);
      setCode("");
      setPassword("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر تأكيد الرمز"); }
  }

  async function disable(event: FormEvent) {
    event.preventDefault();
    if (busy || !password || !code.trim()) return;
    try {
      const data = await mutate({ action: "disable", password, code: code.trim() });
      if (data.enabled !== false) throw new Error("لم يؤكد الخادم إيقاف التحقق");
      setEnabled(false);
      onStatusChange(false);
      setRemaining(0);
      setPassword("");
      setCode("");
      setDisableOpen(false);
      setNotice("أُوقف التحقق بخطوتين وأُبطلت الجلسات الأخرى.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر إيقاف التحقق"); }
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText((backupCodes ?? []).join("\n"));
      setNotice("نُسخت الرموز — احفظها في مكان آمن قبل المتابعة.");
    } catch { setError("تعذر النسخ التلقائي — حدد الرموز وانسخها يدويًا."); }
  }

  if (loading) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />جارٍ قراءة حالة التحقق…</p>;

  return (
    <div className="space-y-4" dir="rtl">
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}
      {backupCodes ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 font-bold text-emerald-300"><CheckCircle2 className="size-5" aria-hidden />تم تفعيل التحقق بخطوتين</p>
          <p className="text-sm leading-relaxed">احفظ الرموز الاحتياطية الآن؛ كل رمز يُستخدم مرة واحدة إذا فقدت الوصول إلى تطبيق المصادقة. لن تُعرض مجددًا.</p>
          <div className="grid grid-cols-2 gap-2" dir="ltr">
            {backupCodes.map(value => <code key={value} className="select-all rounded-xl border border-primary/25 bg-black/40 p-3 text-center text-sm">{value}</code>)}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copyCodes()} className={buttonClass}><Copy className="size-4" aria-hidden />نسخ الرموز</button>
            <button type="button" onClick={() => { setBackupCodes(null); onPendingBackupChange(false); setNotice("التحقق بخطوتين مفعّل."); }} className={buttonClass}>حفظتُ الرموز — متابعة</button>
          </div>
        </div>
      ) : enabled === null ? (
        <button type="button" onClick={() => void loadStatus()} className={buttonClass}>إعادة قراءة الحالة</button>
      ) : setup ? (
        <form onSubmit={confirm} className="space-y-4">
          <p className="text-sm leading-relaxed">أضف هذا الحساب إلى تطبيق المصادقة بمسح الرمز أو إدخال المفتاح اليدوي. ثم أدخل الرمز الظاهر في التطبيق لإكمال التفعيل.</p>
          {setup.qrDataUrl && <div className="w-fit rounded-xl bg-white p-3">
            {/* The QR is an authenticated, local data URI and requires no image optimizer. */}
            <img src={setup.qrDataUrl} alt="رمز إعداد تطبيق المصادقة لحساب المالك" width={184} height={184} />
          </div>}
          <div><p className="mb-1 text-xs text-muted-foreground">المفتاح اليدوي — لا تشاركه</p><code dir="ltr" className="block select-all break-all rounded-xl border border-primary/25 bg-black/40 p-3 text-sm">{setup.secret}</code></div>
          <label className="block space-y-1 text-xs font-bold"><span>رمز التطبيق المكون من 6 أرقام</span>
            <input value={code} onChange={event => setCode(event.target.value)} dir="ltr" inputMode="numeric" maxLength={6} autoComplete="one-time-code" className={inputClass} required />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !code.trim()} className={buttonClass}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}تفعيل التحقق بخطوتين</button>
            <button type="button" disabled={busy} onClick={() => { setSetup(null); setCode(""); setError(null); }} className={buttonClass}>إلغاء الإعداد</button>
            {error && <button type="button" disabled={busy} onClick={() => void loadStatus()} className={buttonClass}>تحديث الحالة</button>}
          </div>
        </form>
      ) : enabled ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-bold text-emerald-300"><ShieldCheck className="size-5" aria-hidden />التحقق بخطوتين مفعّل</p>
          <p className="text-sm text-muted-foreground">الدخول الجديد يتطلب كلمة المرور ورمز التطبيق أو رمزًا احتياطيًا. الرموز الاحتياطية المتبقية: {remaining}.</p>
          {!disableOpen ? <button type="button" onClick={() => setDisableOpen(true)} className={buttonClass}>إدارة إيقاف التحقق</button> : (
            <form onSubmit={disable} className="space-y-3 rounded-xl border border-amber-500/30 p-3">
              <p className="text-sm text-amber-200">إيقاف التحقق يعيد الدخول بكلمة المرور فقط. يتطلب التأكيد كلمة المرور ورمز التطبيق أو رمزًا احتياطيًا.</p>
              <label className="block space-y-1 text-xs font-bold"><span>كلمة مرور المالك الحالية</span><input type="password" dir="ltr" autoComplete="current-password" maxLength={256} value={password} onChange={event => setPassword(event.target.value)} className={inputClass} required /></label>
              <label className="block space-y-1 text-xs font-bold"><span>رمز التطبيق أو رمز احتياطي</span><input dir="ltr" autoComplete="one-time-code" maxLength={12} value={code} onChange={event => setCode(event.target.value)} className={inputClass} required /></label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy || !password || !code.trim()} className={buttonClass}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}تأكيد إيقاف التحقق</button>
                <button type="button" disabled={busy} onClick={() => { setDisableOpen(false); setPassword(""); setCode(""); }} className={buttonClass}>إلغاء</button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <form onSubmit={start} className="space-y-3">
          <p className="text-sm leading-relaxed text-muted-foreground">أضف رمزًا من تطبيق المصادقة لحماية بوابة المالك. لن يتغيّر أسلوب دخولك قبل إكمال الإعداد وتأكيد الرمز.</p>
          <label className="block space-y-1 text-xs font-bold"><span>كلمة مرور المالك الحالية</span><input type="password" dir="ltr" autoComplete="current-password" maxLength={256} value={password} onChange={event => setPassword(event.target.value)} className={inputClass} required /></label>
          <button type="submit" disabled={busy || !password} className={buttonClass}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}إعداد التحقق بخطوتين</button>
        </form>
      )}
    </div>
  );
}
