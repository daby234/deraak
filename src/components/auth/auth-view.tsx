"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  KeyRound,
  Fingerprint,
  Loader2,
  LogIn,
  ShieldQuestion,
  UserPlus,
} from "lucide-react";
import { CyberShieldLogo } from "@/components/shield-logo";
import { useAuth } from "./auth-provider";
import { useShell } from "@/components/shell/shell-context";

/**
 * شاشة الدخول والحساب — v3.3:
 * - الدخول بمعرف المستخدم أو الهاتف الموثق + كلمة مرور، أو Google OAuth.
 * - الدخول أو إنشاء حساب إلزامي قبل الوصول إلى خدمات المنصة.
 * - يظل استرداد الحساب وخطوات الدخول والتحقق بخطوتين متاحة دون جلسة.
 * - استعادة كلمة مرور برمز تحقق لوسيلة التواصل الموثقة.
 * - مسار اعتذار علني للمحظورين — مراجعة بشرية لا آلية.
 */

type Mode = "login" | "register" | "reset" | "appeal";

const inputCls =
  "h-12 w-full rounded-xl border border-primary/25 bg-background/60 px-4 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors focus:border-primary/70 focus:ring-1 focus:ring-primary/40";

const STATUS_TO_LABEL: Record<string, string> = {
  received: "استُلم",
  review: "قيد المراجعة",
  action: "إجراء جارٍ",
  resolved: "منتهٍ",
  pending: "بانتظار المراجعة",
  confirmed: "مؤكد",
  rejected: "مرفوض",
};

export function AuthView() {
  const { user, status, login, register, refresh, verify2fa, confirmTotpSetup } = useAuth();
  const { navigate } = useShell();
  const [mode, setMode] = useState<Mode>("login");
  const [pending, setPending] = useState(false);
  const [capabilities, setCapabilities] = useState({ google: false, passwordRecovery: false });

  // login
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  // ═══ v3.3.5 — التحقق بخطوتين ═══
  const [twofa, setTwofa] = useState<
    { kind: "code"; token: string } | { kind: "setup"; token: string; secret: string; otpauth: string; qr?: string; account: string } | null
  >(null);
  const [twofaCode, setTwofaCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  // register
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [contact, setContact] = useState("");

  // reset
  const [resetStage, setResetStage] = useState<"request" | "confirm">("request");
  const [resetIdentifier, setResetIdentifier] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetPassword, setResetPassword] = useState("");

  // appeal
  const [appealUsername, setAppealUsername] = useState("");
  const [appealContact, setAppealContact] = useState("");
  const [appealMessage, setAppealMessage] = useState("");

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      fetch("/api/auth/capabilities", { cache: "no-store" })
        .then(async (response) => response.ok ? response.json() : null)
        .then((value) => { if (alive && value) setCapabilities({ google: value.google === true, passwordRecovery: value.passwordRecovery === true }); })
        .catch(() => undefined);
      if (new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("mfa") === "1") {
        setPending(true);
        (async () => {
          const response = await fetch("/api/auth/2fa/pending", { method: "POST" });
          const outcome = await response.json();
          if (!response.ok) throw new Error(outcome.error ?? "انتهت خطوة التحقق — سجّل الدخول من جديد");
          if (!alive) return;
          setMode("login");
          if (outcome.needs2fa) setTwofa({ kind: "code", token: outcome.challengeToken });
          else if (outcome.needsTotpSetup) {
            const setupResponse = await fetch("/api/auth/2fa/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setupToken: outcome.setupToken }) });
            const setup = await setupResponse.json();
            if (!setupResponse.ok) throw new Error(setup.error ?? "تعذر بدء التحقق بخطوتين");
            if (alive) setTwofa({ kind: "setup", token: outcome.setupToken, secret: setup.secret, otpauth: setup.otpauth, qr: setup.qrDataUrl, account: setup.account });
          }
          window.history.replaceState(null, "", "#auth");
        })().catch((error) => { if (alive) toast.error(error instanceof Error ? error.message : "تعذر استكمال الدخول"); })
          .finally(() => { if (alive) setPending(false); });
      }
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);

  // رسالة Google من الكولباك الفاشل (/#auth?google=...)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const m = window.location.hash.match(/google=([a-z-]+)/i);
      if (m) {
        if (m[1] === "separate-account") {
          toast.info("تم الدخول بحساب Google مستقل. ربط الحسابات لا يتم تلقائياً، ويمكنك استخدام بيانات الدخول الأصلية للوصول إلى حسابك السابق.");
          window.location.hash = "#auth";
          return;
        }
        const msgs: Record<string, string> = {
          "not-configured": "الدخول عبر Google غير متاح حالياً — استخدم معرفك وكلمة المرور",
          "user-cancel": "أُلغيت موافقة Google",
          "invalid-flow": "انتهت صلاحية طلب الدخول — أعد المحاولة",
          "invalid-state": "انتهت صلاحية طلب الدخول — أعد المحاولة",
          "token-exchange": "تعذر إتمام الدخول مع Google — أعد المحاولة",
          "invalid-token": "تعذر التحقق من هوية Google — أعد المحاولة",
          nonce: "فشل التحقق الأمني من الجلسة — أعد المحاولة",
          banned: "هذا الحساب غير متاح حالياً بعد مراجعة إشرافية — يمكنك تقديم اعتذار من هنا",
          "rate-limited": "محاولات كثيرة — انتظر قليلاً ثم أعد المحاولة",
          "temporarily-unavailable": "تعذر إتمام الدخول الآن — أعد المحاولة بعد قليل",
        };
        toast.error(msgs[m[1]] ?? "تعذر إتمام الدخول عبر Google");
        window.location.hash = "#auth";
        if (m[1] === "banned") setMode("appeal");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // مستخدم مسجل بالفعل؟ لوحة حالة مختصرة بدل النماذج
  // v3.6.1 — الرموز الاحتياطية غير المحفوظة تسبق شاشة الحساب دائماً:
  // الجلسة الصادرة بعد التفعيل لا تغلق شاشة الرموز قبل ضغط «حفظتُ الرموز».
  if (status === "authed" && user && !backupCodes) {
    const roleLabel = user.role === "admin" ? "مدير" : user.role === "moderator" ? "مشرف" : "مستخدم";
    return (
      <section id="auth" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="auth-title">
        <div className="mb-5 flex items-start gap-3.5">
          <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
            <LogIn className="size-7 text-primary" aria-hidden />
          </span>
          <div>
            <h2 id="auth-title" className="text-xl font-black text-foreground sm:text-2xl">الدخول والحساب</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">أنت مسجل الدخول — إدارة حسابك وتوثيق الهاتف وكلمة المرور من الإعدادات.</p>
          </div>
        </div>
        <div className="rounded-2xl border border-primary/30 bg-card/60 p-5">
          <p className="text-sm font-extrabold text-foreground">{user.name}</p>
          <p className="mt-1 text-xs text-muted-foreground" dir="ltr">@{user.username}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold">
            <span className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-primary">{roleLabel}</span>
            {user.phoneVerified && <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-emerald-300">هاتف موثق ✓</span>}
            {user.status !== "active" && (
              <span className="rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-red-300">
                {user.status === "banned" ? "محظور — راجع الاعتذار من الإعدادات" : "معلّق مؤقتاً"}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate("settings")}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground transition-all hover:bg-primary/90"
          >
            إعدادات الحساب والأمان
          </button>
        </div>
      </section>
    );
  }

  async function submitLogin(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const outcome = await login(identifier.trim(), password);
      if (outcome.kind === "needs2fa") {
        setTwofa({ kind: "code", token: outcome.token });
        toast.info("خطوة أخيرة: أدخل رمز التحقق بخطوتين");
        return;
      }
      if (outcome.kind === "needsTotpSetup") {
        const res = await fetch("/api/auth/2fa/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setupToken: outcome.token }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok) throw new Error(j?.error ?? "تعذر بدء تفعيل التحقق بخطوتين");
        setTwofa({ kind: "setup", token: outcome.token, secret: j.secret, otpauth: j.otpauth, qr: j.qrDataUrl, account: j.account });
        toast.info("حسابات الإشراف تتطلب التحقق بخطوتين — فعّلها الآن");
        return;
      }
      await refresh();
      toast.success("أهلاً بعودتك 🛡️");
      navigate("dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تسجيل الدخول");
    } finally {
      setPending(false);
    }
  }

  /** إكمال دخول حساب إشرافي محمي: رمز تطبيق أو رمز احتياطي */
  async function submit2faCode(e: FormEvent) {
    e.preventDefault();
    if (pending || !twofa || twofa.kind !== "code") return;
    setPending(true);
    try {
      await verify2fa(twofa.token, twofaCode);
      await refresh();
      setTwofa(null);
      setTwofaCode("");
      toast.success("أهلاً بعودتك 🛡️");
      navigate("dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "الرمز غير صحيح");
    } finally {
      setPending(false);
    }
  }

  /** تأكيد التفعيل الإلزامي — يصدر الجلسة ويعيد الرموز الاحتياطية مرة واحدة */
  async function submit2faConfirm(e: FormEvent) {
    e.preventDefault();
    if (pending || !twofa || twofa.kind !== "setup") return;
    setPending(true);
    try {
      const codes = await confirmTotpSetup(twofa.token, twofaCode);
      setBackupCodes(codes); // v3.6.1 — قبل refresh(): الشاشة تُثبَّت فوراً ولا انتقال مبكر
      setTwofaCode("");
      await refresh();
      toast.success("تم تفعيل التحقق بخطوتين — احفظ الرموز الاحتياطية");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "الرمز غير صحيح");
    } finally {
      setPending(false);
    }
  }

  async function performPasskey(kind: "register" | "authenticate") {
    if (pending || !twofa) return;
    setPending(true);
    try {
      if (!window.PublicKeyCredential) throw new Error("الجهاز لا يدعم مفاتيح المرور");
      const challengeToken = twofa.token;
      const o = await fetch("/api/auth/passkey/options", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({kind,challengeToken}) });
      const j = await o.json();
      if (!o.ok) throw new Error(j.error ?? "تعذر بدء التحقق");
      const w = await import("@simplewebauthn/browser");
      const response = kind === "register" ? await w.startRegistration({optionsJSON:j.options}) : await w.startAuthentication({optionsJSON:j.options});
      const c = await fetch("/api/auth/passkey/complete", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,challengeToken,response})});
      const d = await c.json();
      if (!c.ok) throw new Error(d.error ?? "تعذر إكمال التحقق");
      if (kind === "register") setBackupCodes(d.backupCodes ?? []);
      setTwofa(null);
      setTwofaCode("");
      await refresh();
      if (kind === "authenticate") navigate("dashboard");
      toast.success(kind === "register" ? "تم تفعيل مفتاح المرور — احفظ الرموز الاحتياطية" : "نجح الدخول بالبصمة");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذرت المصادقة بالبصمة");
    } finally { setPending(false); }
  }

  async function submitRegister(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      await register({ name: name.trim(), username: username.trim(), password: regPassword, contact: contact.trim() });
      await refresh();
      toast.success(`أهلاً بك في درعك يا ${name.trim()} 🛡️`);
      navigate("dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر إنشاء الحساب");
    } finally {
      setPending(false);
    }
  }

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      if (resetStage === "request") {
        const res = await fetch("/api/auth/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "request", identifier: resetIdentifier.trim() }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          toast.error(json?.error ?? json?.message ?? "تعذر إرسال الرمز");
          return;
        }
        toast.success(json?.message ?? json?.hint ?? "إن وُجدت وسيلة استعادة فالرمز في طريقها");
        setResetStage("confirm");
      } else {
        const res = await fetch("/api/auth/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "confirm", identifier: resetIdentifier.trim(), code: resetCode.trim(), newPassword: resetPassword }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          toast.error(json?.error ?? "فشل التحقق — تأكد من الرمز");
          return;
        }
        await refresh();
        setMode("login");
        setResetStage("request");
        setResetCode("");
        setResetPassword("");
        setPassword("");
        toast.success("تم تغيير كلمة المرور — سجّل الدخول وأكمل التحقق بخطوتين إن كان مفعّلاً");
      }
    } finally {
      setPending(false);
    }
  }

  async function submitAppeal(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const res = await fetch("/api/appeals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: appealUsername.trim(), contact: appealContact.trim(), message: appealMessage.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر إرسال الاعتذار");
        return;
      }
      toast.success(json?.message ?? "استُلم اعتذارك — ستدققه الإدارة البشرية");
      setAppealMessage("");
      setMode("login");
    } finally {
      setPending(false);
    }
  }

  function googleStart() {
    if (!capabilities.google || pending) return;
    setPending(true);
    window.location.assign(new URL("/api/auth/google/start", window.location.origin).toString());
  }

  const tabs: Array<[Mode, string, typeof LogIn]> = [
    ["login", "تسجيل الدخول", LogIn],
    ["register", "حساب جديد", UserPlus],
    ["reset", "استعادة", KeyRound],
    ["appeal", "اعتذار", ShieldQuestion],
  ];

  return (
    <section id="auth" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="auth-title">
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
          <LogIn className="size-7 text-primary" aria-hidden />
        </span>
        <div>
          <h2 id="auth-title" className="text-xl font-black text-foreground sm:text-2xl">الدخول والحساب</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            للدخول إلى خدمات درعك، سجّل الدخول إلى حسابك أو أنشئ حساباً جديداً.
            لا يمكن استخدام المساعد أو الفحص أو تقديم البلاغات قبل تسجيل الدخول.
          </p>
        </div>
      </div>

      <div className="rounded-3xl border border-primary/40 bg-card/80 p-5 shadow-[0_0_60px_-18px] shadow-primary/40 sm:p-7">
        {/* الشعار */}
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl border border-primary/45 bg-primary/10 shadow-[0_0_40px_-10px] shadow-primary/50">
            <CyberShieldLogo className="size-9" />
          </span>
          <p className="text-[9px] font-bold uppercase tracking-[0.35em] text-primary/65">CYBER GUARD — درعك</p>
        </div>

        {/* التبويب */}
        <div className="mt-5 grid grid-cols-4 gap-1 rounded-xl border border-primary/25 bg-background/50 p-1" role="tablist">
          {tabs.map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-[11px] font-extrabold transition-all ${
                mode === m ? "bg-primary/15 text-primary ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>

        {/* ===== الدخول ===== */}
        {mode === "login" && twofa?.kind === "code" && (
          <form onSubmit={submit2faCode} className="mt-5 space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              حسابك الإشرافي محمي بالتحقق بخطوتين — أدخل الرمز من تطبيق المصادقة أو رمزاً احتياطياً.
            </p>
            <div>
              <label htmlFor="twofa-code" className="mb-1.5 block text-xs font-bold text-foreground/80">رمز التحقق</label>
              <input
                id="twofa-code"
                value={twofaCode}
                onChange={(e) => setTwofaCode(e.target.value)}
                dir="ltr"
                autoComplete="one-time-code"
                className={`${inputCls} text-center text-lg font-bold tracking-[0.4em]`}
                placeholder="000000"
                required
              />
            </div>
            <button
              type="submit"
              disabled={pending}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              تحقق ومتابعة
            </button>
            <button
              type="button"
              onClick={() => void performPasskey("authenticate")}
              disabled={pending}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary/10 font-extrabold text-primary transition-colors hover:bg-primary/20 disabled:opacity-60"
            >
              <Fingerprint className="size-5" aria-hidden />
              تحقق ببصمة الجهاز أو Windows Hello
            </button>
            <p className="text-center text-xs text-muted-foreground">يعمل هذا الخيار إذا سبق تفعيل مفتاح مرور لهذا الحساب. يمكنك دائمًا استخدام رمز التطبيق أو رمز الاسترداد.</p>
            <button
              type="button"
              onClick={() => { setTwofa(null); setTwofaCode(""); }}
              className="w-full text-center text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
            >
              رجوع لتسجيل الدخول
            </button>
          </form>
        )}
        {mode === "login" && twofa?.kind === "setup" && !backupCodes && (
          <div className="mt-5 space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              حسابات الإشراف إلزامية التحقق بخطوتين. امسح رمز QR بتطبيق المصادقة (Google Authenticator أو أي تطبيق TOTP)
              أو أدخل السر يدوياً، ثم اكتب الرمز الحالي للتأكيد.
            </p>
            {twofa.qr && (
              <img src={twofa.qr} alt="رمز QR للتحقق بخطوتين" className="mx-auto h-44 w-44 rounded-xl bg-white p-2" />
            )}
            <p className="break-all rounded-lg border border-border/70 bg-background/50 p-2 text-center text-[11px] text-muted-foreground" dir="ltr">
              {twofa.otpauth}
            </p>
            <form onSubmit={submit2faConfirm} className="space-y-3">
              <div>
                <label htmlFor="twofa-setup-code" className="mb-1.5 block text-xs font-bold text-foreground/80">الرمز الحالي من التطبيق</label>
                <input
                  id="twofa-setup-code"
                  value={twofaCode}
                  onChange={(e) => setTwofaCode(e.target.value)}
                  dir="ltr"
                  autoComplete="one-time-code"
                  className={`${inputCls} text-center text-lg font-bold tracking-[0.4em]`}
                  placeholder="000000"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={pending}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
              >
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                تأكيد وتفعيل
              </button>
            </form>
            <div className="space-y-2 border-t border-border/60 pt-4">
              <p className="text-center text-xs text-muted-foreground">بدل تطبيق الرموز، يمكنك إعداد مفتاح مرور آمن على جهازك. ستظل لديك رموز استرداد احتياطية.</p>
              <button
                type="button"
                onClick={() => void performPasskey("register")}
                disabled={pending}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary/10 font-extrabold text-primary transition-colors hover:bg-primary/20 disabled:opacity-60"
              >
                <Fingerprint className="size-5" aria-hidden />
                تفعيل البصمة أو Windows Hello
              </button>
            </div>
          </div>
        )}
        {mode === "login" && backupCodes && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-foreground">
              رموزك الاحتياطية — تُعرض هذه المرة الوحيدة، احفظها في مكان آمن (تُستخدم عند فقدان الهاتف، مرة واحدة لكل رمز):
            </p>
            <div className="grid grid-cols-2 gap-2" dir="ltr">
              {backupCodes.map((c) => (
                <span key={c} className="rounded-lg border border-border/70 bg-background/50 p-2 text-center text-sm font-bold tracking-wider text-foreground">
                  {c}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => { setBackupCodes(null); setTwofa(null); navigate("settings"); }}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90"
            >
              حفظتُ الرموز — متابعة
            </button>
          </div>
        )}
        {mode === "login" && !twofa && !backupCodes && (
          <form onSubmit={submitLogin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="login-id" className="mb-1.5 block text-xs font-bold text-foreground/80">معرف الدخول أو الهاتف الموثق</label>
              <input
                id="login-id"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                dir="ltr"
                className={`${inputCls} text-left`}
                placeholder="username أو رقمك الموثق"
                autoComplete="username"
                required
              />
            </div>
            <div>
              <label htmlFor="login-pass" className="mb-1.5 block text-xs font-bold text-foreground/80">كلمة المرور</label>
              <input
                id="login-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                dir="ltr"
                className={`${inputCls} text-left`}
                placeholder="••••••••••"
                autoComplete="current-password"
                required
              />
            </div>
            <button
              type="submit"
              disabled={pending}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              دخول
            </button>
            <div className="flex items-center gap-3 py-1" aria-hidden>
              <span className="h-px flex-1 bg-primary/15" />
              <span className="text-[10px] font-bold text-muted-foreground/60">أو</span>
              <span className="h-px flex-1 bg-primary/15" />
            </div>
            <button
              type="button"
              onClick={googleStart}
              disabled={pending || !capabilities.google}
              className="flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-primary/35 bg-background/70 font-extrabold text-foreground transition-all hover:border-primary/60 hover:bg-primary/8 disabled:opacity-60"
            >
              <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.25-4.53 6.16-4.53z" />
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.57 2.77c2.08-1.92 3.85-4.74 3.85-8.59z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.64-.35-1.32-.35-2.09s.13-1.45.35-2.09L2.18 7.07C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53l-3.66 2.84C3.99 20.53 7.7 23 12 23z" />
              </svg>
              {capabilities.google ? "الدخول عبر Google" : "الدخول عبر Google غير متاح حالياً"}
            </button>
            <p className="text-center text-[11px] leading-relaxed text-muted-foreground/60">
              الجلسة في كوكي HttpOnly آمن — لا رموز في متصفحك قابلة للقراءة البرمجية، والخروج يُبطلها على الخادم فوراً.
            </p>
          </form>
        )}

        {/* ===== حساب جديد ===== */}
        {mode === "register" && (
          <form onSubmit={submitRegister} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reg-name" className="mb-1.5 block text-xs font-bold text-foreground/80">الاسم الكامل (للعرض داخل حسابك فقط)</label>
              <input id="reg-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="اسمك كما تحب أن نناديك" className={inputCls} autoComplete="name" required />
            </div>
            <div>
              <label htmlFor="reg-username" className="mb-1.5 block text-xs font-bold text-foreground/80">معرف الدخول</label>
              <input
                id="reg-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                dir="ltr"
                maxLength={32}
                className={`${inputCls} text-left`}
                placeholder="3-32 حرفاً لاتينياً وأرقاماً و_"
                autoComplete="username"
                required
              />
            </div>
            <div>
              <label htmlFor="reg-pass" className="mb-1.5 block text-xs font-bold text-foreground/80">كلمة المرور (10+ محارف، فئتان على الأقل)</label>
              <input id="reg-pass" type="password" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} dir="ltr" maxLength={128} className={`${inputCls} text-left`} placeholder="••••••••••" autoComplete="new-password" required />
            </div>
            <div>
              <label htmlFor="reg-contact" className="mb-1.5 block text-xs font-bold text-foreground/80">تواصل للاستعادة — اختياري</label>
              <input id="reg-contact" value={contact} onChange={(e) => setContact(e.target.value)} dir="ltr" maxLength={120} className={`${inputCls} text-left`} placeholder="بريد أو رقم هاتف (للاستعادة حصراً)" autoComplete="off" />
            </div>
            <button
              type="submit"
              disabled={pending}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              إنشاء الحساب والدخول
            </button>
            <p className="text-center text-[11px] leading-relaxed text-muted-foreground/60">
              كلمة المرور تُخزن بتجزئة Argon2id لا تُعكس أبداً. بلاغاتك السابقة المجهولة تُربط بحسابك فقط بإثبات ملكية وموافقتك الصريحة — لا ربط تلقائي أبداً.
            </p>
          </form>
        )}

        {/* ===== الاستعادة ===== */}
        {mode === "reset" && (
          <form onSubmit={submitReset} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reset-id" className="mb-1.5 block text-xs font-bold text-foreground/80">معرفك أو تواصل الاستعادة المسجل</label>
              <input id="reset-id" value={resetIdentifier} onChange={(e) => setResetIdentifier(e.target.value)} dir="ltr" className={`${inputCls} text-left`} placeholder="username أو بريدك/رقمك" required />
            </div>
            {resetStage === "confirm" && (
              <>
                <div>
                  <label htmlFor="reset-code" className="mb-1.5 block text-xs font-bold text-foreground/80">رمز الاستعادة (6 أرقام — صالح 10 دقائق)</label>
                  <input id="reset-code" value={resetCode} onChange={(e) => setResetCode(e.target.value)} dir="ltr" inputMode="numeric" maxLength={6} className={`${inputCls} text-left tracking-[0.4em]`} placeholder="000000" required />
                </div>
                <div>
                  <label htmlFor="reset-pass" className="mb-1.5 block text-xs font-bold text-foreground/80">كلمة المرور الجديدة</label>
                  <input id="reset-pass" type="password" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} dir="ltr" maxLength={128} className={`${inputCls} text-left`} placeholder="••••••••••" autoComplete="new-password" required />
                </div>
              </>
            )}
            <button
              type="submit"
              disabled={pending || (resetStage === "request" && !capabilities.passwordRecovery)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {resetStage === "request" ? "أرسل رمز الاستعادة" : "تحقق وأعد تعيين كلمة المرور"}
            </button>
            {resetStage === "confirm" && (
              <button type="button" onClick={() => setResetStage("request")} className="w-full text-center text-[11px] font-bold text-primary hover:text-slate-300">
                إعادة إرسال الرمز أو تغيير المعرف
              </button>
            )}
            <p className="text-center text-[11px] leading-relaxed text-muted-foreground/60">
              {capabilities.passwordRecovery ? "يُرسل الرمز إلى وسيلة التواصل المسجلة. لا تشاركه مع أي شخص." : "استعادة كلمة المرور غير متاحة حالياً لأن خدمة إرسال رموز التحقق لم تُفعّل بعد."}
            </p>
          </form>
        )}

        {/* ===== الاعتذار ===== */}
        {mode === "appeal" && (
          <form onSubmit={submitAppeal} className="mt-5 space-y-4">
            <p className="rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
              اعتذارك يراجعه إنسان مدرب — لا قرار آلي في الحظر ولا في رفعه. اشرح سياقك بوضوح وأرفق وسيلة تواصل إن أردت الرد عليها.
            </p>
            <div>
              <label htmlFor="ap-user" className="mb-1.5 block text-xs font-bold text-foreground/80">معرف حسابك</label>
              <input id="ap-user" value={appealUsername} onChange={(e) => setAppealUsername(e.target.value)} dir="ltr" className={`${inputCls} text-left`} placeholder="username" required />
            </div>
            <div>
              <label htmlFor="ap-contact" className="mb-1.5 block text-xs font-bold text-foreground/80">وسيلة تواصل للرد — اختيارية</label>
              <input id="ap-contact" value={appealContact} onChange={(e) => setAppealContact(e.target.value)} dir="ltr" className={`${inputCls} text-left`} placeholder="بريد أو غيره" />
            </div>
            <div>
              <label htmlFor="ap-msg" className="mb-1.5 block text-xs font-bold text-foreground/80">شرح الحالة</label>
              <textarea id="ap-msg" value={appealMessage} onChange={(e) => setAppealMessage(e.target.value)} rows={4} maxLength={2000} className="w-full rounded-xl border border-primary/25 bg-background/60 p-4 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-primary/70 focus:ring-1 focus:ring-primary/40" placeholder="اشرح سياق الحظر وسبب اعتقادك بوجود خطأ…" required />
            </div>
            <button
              type="submit"
              disabled={pending}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              إرسال الاعتذار
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

// خريطة حالة البلاغ متاحة للوحات أخرى
export { STATUS_TO_LABEL };
