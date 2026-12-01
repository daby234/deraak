"use client";

/**
 * الإعدادات — قائمة عمودية بسيطة (مواصفات الواجهة: صفر بطاقات ثقيلة):
 * الملف الشخصي • الهوية المجهولة • تفضيلات الأمان المتقدمة • الإشعارات •
 * اللغة • الوضع الداكن • مركز المساعدة • سياسة الخصوصية • تسجيل الخروج.
 *
 * كل صف يوسّع محتواه فعلياً أو ينفّذ فعلاً حقيقياً — لا مفاتيح ديكورية:
 * - تقليل الحركة والتوهج: يضيف صنف CSS حقيقي على مستوى المستند.
 * - المسح عند الخروج: يُحترم فعلياً داخل تسجيل الخروج.
 * - تجديد الهوية: يبدّل المعرّف المجهول فعلياً فيفصل المتصفح عن سجلّه.
 */

import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  BadgeCheck,
  Bell,
  Check,
  ChevronDown,
  Copy,
  Fingerprint,
  Globe,
  HelpCircle,
  History,
  Languages,
  Lock,
  LogIn,
  LogOut,
  Moon,
  RefreshCcw,
  ShieldCheck,
  UserRound,
  Wifi,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InstallButton } from "@/components/pwa/install-button";
import { CyberShieldLogo } from "@/components/shield-logo";
import { useShell } from "@/components/shell/shell-context";
import { useOnline } from "@/components/shell/use-online";
import { useAuth } from "@/components/auth/auth-provider";
import { AccountSecurity } from "@/components/auth/account-security";
import { APP_VERSION } from "@/components/shell/nav-config";
import { getClientId, resetClientId } from "@/lib/client-id";
import { clearHistory, loadHistory } from "@/components/scanner/check-history";

const REDUCE_MOTION_KEY = "deraak:pref-reduce-motion";
const CLEAR_ON_LOGOUT_KEY = "deraak:pref-clear-on-logout";

/** إخفاء وسط المعرّف — يبقى مميزاً دون كشفه كاملاً للعيان */
function maskId(id: string): string {
  if (id.length <= 10) return id;
  return `${id.slice(0, 6)}••••${id.slice(-4)}`;
}

// ═══ v3.3.5 — الأمان: جلساتي + التحقق بخطوتين ═══

interface SessionRow { id: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean }

function SessionsPanel() {
  const [items, setItems] = useState<SessionRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await fetch("/api/me/sessions", { cache: "no-store" });
      const j = await res.json().catch(() => null);
      setItems(res.ok && j?.sessions ? (j.sessions as SessionRow[]) : []);
    } catch {
      setItems([]);
    }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, []);

  async function revoke(id: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/me/sessions", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "تعذر الإبطال");
      toast.success("أُبطلت الجلسة على ذلك الجهاز");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر الإبطال");
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    setBusy(true);
    try {
      const res = await fetch("/api/me/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "revoke-others" }) });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "تعذر الإبطال");
      toast.success(`أُبطلت ${j?.revoked ?? 0} جلسة أخرى — بقي جهازك الحالي فقط`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر الإبطال");
    } finally {
      setBusy(false);
    }
  }

  if (items === null) return <p className="py-2 text-xs text-muted-foreground">جارٍ جلب الجلسات…</p>;
  if (items.length === 0) return <p className="py-2 text-xs text-muted-foreground">لا جلسات نشطة — سجّل الدخول لعرضها.</p>;
  return (
    <div className="space-y-2">
      {items.map((s) => (
        <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/40 px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-foreground">
              {s.current ? "هذا الجهاز — الجلسة الحالية" : (s.userAgent?.slice(0, 60) ?? "جهاز آخر")}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              بدأت: {new Date(s.createdAt).toLocaleString("ar")} — آخر نشاط: {new Date(s.lastSeenAt).toLocaleString("ar")}
            </p>
          </div>
          {s.current ? (
            <span className="shrink-0 text-[11px] font-bold text-emerald-300">نشطة الآن</span>
          ) : (
            <Button size="sm" variant="outline" className="h-8 shrink-0 text-[11px]" disabled={busy} onClick={() => revoke(s.id)}>
              إبطال
            </Button>
          )}
        </div>
      ))}
      {items.length > 1 && (
        <Button size="sm" variant="outline" className="h-8 w-full text-[11px]" disabled={busy} onClick={revokeOthers}>
          إبطال كل الجلسات الأخرى
        </Button>
      )}
    </div>
  );
}

function TwoFaPanel() {
  const { user, refresh } = useAuth();
  const { navigate } = useShell();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [role, setRole] = useState<string>("user");
  const [setup, setSetup] = useState<{ secret: string; otpauth: string; qr?: string; token: string } | null>(null);
  const [primaryAuthFresh, setPrimaryAuthFresh] = useState(false);
  const [googleReauthAvailable, setGoogleReauthAvailable] = useState(false);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadStatus() {
    try {
      const res = await fetch("/api/auth/2fa/setup", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const j = await res.json().catch(() => null);
      if (res.ok && j) {
        setEnabled(!!j.totpEnabled);
        setRole(j.role ?? "user");
        setPrimaryAuthFresh(j.primaryAuthFresh === true);
        setGoogleReauthAvailable(j.googleReauthAvailable === true);
      }
    } catch {
      /* تجاهل — الحالة تبقى مجهولة */
    }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void loadStatus(); }, 0); return () => window.clearTimeout(timer); }, []);

  async function start() {
    if (busy || enabled !== false) return;
    if (user?.hasPassword && !pw) { toast.error("أدخل كلمة المرور الحالية لتأكيد بدء التفعيل"); return; }
    if (!user?.hasPassword && !primaryAuthFresh) { toast.error("أكد هويتك عبر Google أولاً، ثم ارجع إلى الإعدادات"); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/2fa/setup", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(user?.hasPassword ? { password: pw } : {}),
        cache: "no-store", signal: AbortSignal.timeout(20_000),
      });
      const j = await res.json().catch(() => null);
      if (j?.code === "primary-auth-required") setPrimaryAuthFresh(false);
      if (!res.ok) throw new Error(j?.error ?? "تعذر بدء التفعيل");
      setPw("");
      if (typeof j?.secret !== "string" || typeof j?.otpauth !== "string" || typeof j?.setupToken !== "string" || !j.setupToken) {
        throw new Error("بيانات الإعداد غير مكتملة — أعد تأكيد هويتك وابدأ من جديد");
      }
      setSetup({ secret: j.secret, otpauth: j.otpauth, qr: j.qrDataUrl, token: j.setupToken });
      setCode("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر بدء التفعيل");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (busy || !setup || !/^\d{6}$/.test(code.trim())) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth/2fa/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim(), setupToken: setup.token }),
        cache: "no-store", signal: AbortSignal.timeout(20_000),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "الرمز غير صحيح");
      setCodes((j.backupCodes ?? []) as string[]);
      setSetup(null);
      setCode("");
      toast.success("تم تفعيل التحقق بخطوتين — احفظ الرموز الاحتياطية");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "الرمز غير صحيح");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const res = await fetch("/api/auth/2fa/disable", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw || undefined, code: code || undefined }) });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "تعذر الإيقاف");
      toast.success("أُوقف التحقق بخطوتين — يُفعّل مجدداً في أي وقت");
      setPw("");
      setCode("");
      if (["admin", "moderator", "authority"].includes(role)) {
        await refresh();
        navigate("auth");
      } else await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر الإيقاف");
    } finally {
      setBusy(false);
    }
  }

  if (enabled === null) return <p className="py-2 text-xs text-muted-foreground">جارٍ التحقق من الحالة…</p>;

  if (codes) {
    return (
      <div className="space-y-3">
        <p className="text-xs font-bold text-foreground">رموزك الاحتياطية — تُعرض هذه المرة الوحيدة (مرة واحدة لكل رمز عند فقدان الهاتف):</p>
        <div className="grid grid-cols-2 gap-2" dir="ltr">
          {codes.map((c) => (
            <span key={c} className="rounded-lg border border-border/70 bg-background/50 p-2 text-center text-sm font-bold tracking-wider">{c}</span>
          ))}
        </div>
        <Button size="sm" className="h-8 w-full text-[11px]" onClick={() => setCodes(null)}>حفظتُ الرموز</Button>
      </div>
    );
  }

  if (enabled) {
    return (
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">التحقق بخطوتين مفعّل — كل دخول جديد يتطلب الرمز المتجدد أو رمزاً احتياطياً.</p>
        <div className="space-y-2">
          {user?.hasPassword && <input value={pw} onChange={(e) => setPw(e.target.value)} type="password" dir="ltr" placeholder="كلمة المرور الحالية" className="h-10 w-full rounded-lg border border-border/70 bg-background/40 px-3 text-sm" autoComplete="current-password" />}
          <input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" placeholder="رمز التطبيق أو رمز احتياطي — مطلوب لتأكيد الإيقاف" className="h-10 w-full rounded-lg border border-border/70 bg-background/40 px-3 text-sm" autoComplete="one-time-code" />
        </div>
        <Button size="sm" variant="outline" className="h-8 text-[11px]" disabled={busy || !code || (user?.hasPassword && !pw)} onClick={disable}>إيقاف التحقق بخطوتين</Button>
        <p className="text-[11px] leading-relaxed text-muted-foreground/80">
          ملاحظة: حسابات الإشراف (مشرف/مدير) لن تحصل على جلسة جديدة قبل إعادة التفعيل — الإيقاف يُغلق الوصول الإشرافي.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {(["moderator", "admin", "authority"].includes(role)) && (
        <p className="text-xs font-bold text-amber-300">حسابك الإشرافي إلزامي التفعيل — لا جلسة جديدة قبل تفعيل التحقق بخطوتين.</p>
      )}
      {!setup ? (
        <div className="space-y-3">
          {user?.hasPassword ? (
            <label className="block space-y-2 text-xs text-muted-foreground">
              <span>أدخل كلمة المرور الحالية لتأكيد إعداد التحقق بخطوتين.</span>
              <input value={pw} onChange={(event) => setPw(event.target.value)} type="password" dir="ltr"
                aria-label="كلمة المرور الحالية لبدء التحقق بخطوتين" autoComplete="current-password" maxLength={512}
                className="h-10 w-full rounded-lg border border-border/70 bg-background/40 px-3 text-sm" disabled={busy} />
            </label>
          ) : !primaryAuthFresh ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">أكد هويتك عبر Google من جديد، ثم ارجع إلى الإعدادات لإكمال التفعيل.</p>
              <Button size="sm" variant="outline" className="h-8 text-[11px]" disabled={busy || !googleReauthAvailable}
                onClick={() => { if (googleReauthAvailable) window.location.assign(new URL("/api/auth/google/start?intent=security", window.location.origin).href); }}>
                تأكيد الهوية عبر Google
              </Button>
              {!googleReauthAvailable && <p className="text-xs text-amber-300">تسجيل الدخول عبر Google غير متاح حالياً — أعد المحاولة لاحقاً.</p>}
            </div>
          ) : <p className="text-xs text-muted-foreground">تم تأكيد هويتك حديثاً عبر Google. يمكنك بدء إعداد تطبيق المصادقة.</p>}
          <Button size="sm" className="h-8 text-[11px]" disabled={busy || (user?.hasPassword ? !pw : !primaryAuthFresh)} onClick={start}>تفعيل التحقق بخطوتين</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {setup.qr && <img src={setup.qr} alt="رمز QR للتحقق بخطوتين" className="mx-auto h-40 w-40 rounded-xl bg-white p-2" />}
          <p className="break-all rounded-lg border border-border/70 bg-background/50 p-2 text-center text-[11px] text-muted-foreground" dir="ltr">{setup.otpauth}</p>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            dir="ltr"
            inputMode="numeric"
            maxLength={6}
            placeholder="الرمز الحالي من التطبيق — 000000"
            className="h-10 w-full rounded-lg border border-border/70 bg-background/40 px-3 text-center text-sm font-bold tracking-[0.4em]"
            autoComplete="one-time-code"
          />
          <Button size="sm" className="h-8 w-full text-[11px]" disabled={busy || !/^\d{6}$/.test(code.trim())} onClick={confirm}>تأكيد وتفعيل</Button>
          <Button size="sm" variant="outline" className="h-8 w-full text-[11px]" disabled={busy}
            onClick={() => { setSetup(null); setCode(""); setPw(""); }}>بدء الإعداد من جديد</Button>
        </div>
      )}
    </div>
  );
}

/** صف واحد في القائمة العمودية — فاصل شعري، بلا صناديق ثقيلة */
function SettingsRow({
  icon,
  title,
  subtitle,
  open,
  onToggle,
  danger,
  trailing,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle?: () => void;
  danger?: boolean;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  const Icon = icon;
  const interactive = Boolean(children) || Boolean(onToggle);
  // عنصر لاحق تفاعلي (مثل مفتاح Switch) يبقى خارج زر الصف — HTML يمنع الزر داخل الزر
  return (
    <div className="border-b border-border/50 last:border-b-0">
      <div className="flex items-stretch">
        <button
          type="button"
          onClick={onToggle}
          disabled={!interactive}
          aria-expanded={children ? open : undefined}
          className={
            "flex min-w-0 flex-1 items-center gap-3.5 px-4 py-4 text-start transition-colors duration-200 sm:px-5 " +
            (interactive ? "hover:bg-primary/6" : "cursor-default") +
            (danger ? " hover:bg-red-400/6" : "")
          }
        >
          <span
            className={
              "flex size-10 shrink-0 items-center justify-center rounded-xl ring-1 transition-colors " +
              (danger
                ? "bg-red-400/10 text-red-300 ring-red-400/30"
                : "bg-primary/10 text-primary ring-primary/25")
            }
          >
            <Icon className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={
                "block truncate text-sm font-extrabold " + (danger ? "text-red-300" : "text-foreground")
              }
            >
              {title}
            </span>
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{subtitle}</span>
          </span>
          {children && (
            <ChevronDown
              aria-hidden
              className={
                "size-4 shrink-0 text-muted-foreground/70 transition-transform duration-300 " +
                (open ? "rotate-180 text-primary" : "")
              }
            />
          )}
        </button>
        {trailing && <div className="flex shrink-0 items-center pe-4 sm:pe-5">{trailing}</div>}
      </div>
      {children && open && (
        <div className="view-enter border-t border-border/40 bg-background/30 px-4 py-4 sm:px-5">
          {children}
        </div>
      )}
    </div>
  );
}

export function SettingsView() {
  const { navigate } = useShell();
  const online = useOnline();
  const { user, logout: authLogout } = useAuth();
  const [cid, setCid] = useState("");
  const [historyCount, setHistoryCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>("profile");
  const [reduceMotion, setReduceMotion] = useState(false);
  const [clearOnLogout, setClearOnLogout] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);

  // قراءة الهوية المجهولة والسجل والتفضيلات بعد التركيب فقط (توافق الترطيب)
  useEffect(() => {
    const t = setTimeout(() => {
      setCid(getClientId());
      setHistoryCount(loadHistory().length);
      try {
        setReduceMotion(window.localStorage.getItem(REDUCE_MOTION_KEY) === "1");
        setClearOnLogout(window.localStorage.getItem(CLEAR_ON_LOGOUT_KEY) === "1");
        if (window.localStorage.getItem(REDUCE_MOTION_KEY) === "1") {
          document.documentElement.classList.add("reduce-motion");
        }
      } catch {
        /* التخزين محجوب */
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // تحديث العدّاد عند كل دخول لصفحة الإعدادات
  useEffect(() => {
    const refresh = () => {
      if (window.location.hash === "#settings") {
        setHistoryCount(loadHistory().length);
      }
    };
    window.addEventListener("hashchange", refresh);
    return () => window.removeEventListener("hashchange", refresh);
  }, []);

  function toggleRow(row: string) {
    setOpenRow((prev) => (prev === row ? null : row));
  }

  async function copyId() {
    if (!cid) return;
    try {
      await navigator.clipboard.writeText(cid);
      setCopied(true);
      toast.success("تم نسخ المعرّف المجهول");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("تعذر النسخ — انسخه يدوياً");
    }
  }

  function regenerateId() {
    resetClientId();
    const fresh = getClientId();
    setCid(fresh);
    toast.success("تم تجديد هويتك المجهولة — لم يعد هذا المتصفح مرتبطاً بسجلّه السابق");
  }

  function toggleReduceMotion(v: boolean) {
    setReduceMotion(v);
    try {
      window.localStorage.setItem(REDUCE_MOTION_KEY, v ? "1" : "0");
    } catch {
      /* تجاهل */
    }
    document.documentElement.classList.toggle("reduce-motion", v);
    toast.success(v ? "تم تقليل الحركة والتوهج" : "عُ정ت الحركة والتوهج الكاملان");
  }

  function toggleClearOnLogout(v: boolean) {
    setClearOnLogout(v);
    try {
      window.localStorage.setItem(CLEAR_ON_LOGOUT_KEY, v ? "1" : "0");
    } catch {
      /* تجاهل */
    }
  }

  function handleClearHistory() {
    clearHistory();
    setHistoryCount(0);
    // إبلاغ قسم الفحص السريع بتحديث قائمته المعروضة فوراً
    window.dispatchEvent(new CustomEvent("deraak:history-cleared"));
    toast.success("تم مسح سجل الفحص المحلي من جهازك");
  }

  /** تسجيل الخروج — إنهاء جلسة درعك (إن وُجدت) + مسح الهوية المجهولة والسجل من الجهاز */
  async function handleLogout() {
    try { await authLogout(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تسجيل الخروج — أعد المحاولة"); return; }
    clearHistory();
    resetClientId();
    try {
      window.localStorage.removeItem(REDUCE_MOTION_KEY);
      window.localStorage.removeItem(CLEAR_ON_LOGOUT_KEY);
    } catch {
      /* تجاهل */
    }
    document.documentElement.classList.remove("reduce-motion");
    setReduceMotion(false);
    setClearOnLogout(false);
    setHistoryCount(0);
    setCid(getClientId());
    setLogoutOpen(false);
    toast.success("تم تسجيل الخروج — أنهينا جلستك ومسحنا هويتك وسجلك من هذا الجهاز");
  }

  return (
    <section id="settings" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6">
      {/* ترويسة الصفحة */}
      <div className="mb-6">
        <p className="kicker">الحساب والتفضيلات</p>
        <h2 className="mt-2 text-2xl font-extrabold text-foreground sm:text-3xl">الإعدادات</h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          تحكّم بحساب درعك، ومعرّف جهازك، وتفضيلات الأمان.
          تحتاج المحادثة الذكية موافقتك قبل إرسال رسائلك وسياقها إلى Groq للمعالجة الخارجية.
        </p>
      </div>

      {/* القائمة العمودية — فواصل شعرية لا بطاقات */}
      <div className="rounded-2xl border border-border/70 bg-card/60">
        <SettingsRow
          icon={Fingerprint}
          title="جلساتي النشطة"
          subtitle="الأجهزة التي تحمل جلسة دخول لحسابك — أبطل ما لا تعرفه فوراً"
          open={openRow === "sessions"}
          onToggle={() => toggleRow("sessions")}
        >
          <SessionsPanel />
        </SettingsRow>
        <SettingsRow
          icon={ShieldCheck}
          title="التحقق بخطوتين (TOTP)"
          subtitle="كلمة المرور + رمز متجدد كل 30 ثانية — إلزامي لحسابات الإشراف"
          open={openRow === "twofa"}
          onToggle={() => toggleRow("twofa")}
        >
          <TwoFaPanel />
        </SettingsRow>
        <SettingsRow
          icon={UserRound}
          title="الملف الشخصي"
          subtitle={user ? `${user.name} — حساب درعك المسجل` : "مستخدم مجهول — بلا اسم ولا بريد ولا رقم"}
          open={openRow === "profile"}
          onToggle={() => toggleRow("profile")}
        >
          {user ? (
            <>
              <div className="flex items-center gap-4">
                {user.avatar ? (
                  <img
                    src={user.avatar}
                    alt="صورتك الشخصية"
                    className="size-14 shrink-0 rounded-2xl object-cover ring-1 ring-primary/40"
                  />
                ) : (
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-xl font-black text-primary shadow-[0_0_30px_-8px] shadow-primary/50 ring-1 ring-primary/30">
                    {user.name.trim().charAt(0)}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-foreground">{user.name}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground" dir="ltr">
                    {user.contact ?? `@${user.username}`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground/70">
                    حساب درعك —{" "}
                    {user.contactType === "email"
                      ? "بريد إلكتروني للاستعادة"
                      : user.contactType === "phone"
                        ? "رقم هاتف موثق"
                        : "معرف دخول"}
                    {user.role === "admin" ? " • مدير" : user.role === "moderator" ? " • مشرف" : ""}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
                <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                  <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
                  {user.status === "suspended"
                    ? "حسابك معلّق مؤقتاً — القراءة والاعتذار متاحان من صف أمان الحساب"
                    : "جلستك في كوكي HttpOnly — الخروج يُبطلها على الخادم فوراً"}
                </span>
                <Button variant="outline" size="sm" onClick={() => setLogoutOpen(true)} className="shrink-0 gap-1.5">
                  <LogOut className="size-3.5" aria-hidden /> خروج
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-4">
                <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary/12 shadow-[0_0_30px_-8px] shadow-primary/50 ring-1 ring-primary/30">
                  <CyberShieldLogo className="size-9" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-foreground">مستخدم مجهول</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    خصوصية كاملة بلا استثناءات — ملفك هو سلوكك على جهازك وحدك
                  </p>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
                <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                  <History className="size-4 text-primary" aria-hidden />
                  فحوصات محفوظة محلياً
                </span>
                <span className="text-sm font-extrabold tabular-nums text-foreground">
                  {historyCount.toLocaleString("ar-EG")}
                </span>
              </div>
              {/* v3.3: الحساب اختياري — الإرشاد والفحص والبلاغ تعمل بلا حساب أبداً */}
              <button
                type="button"
                onClick={() => navigate("auth")}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/50 transition-all hover:bg-primary/90"
              >
                <LogIn className="size-4" aria-hidden />
                تسجيل الدخول أو إنشاء حساب — اختياري
              </button>
              <p className="mt-2 text-center text-[10px] leading-relaxed text-muted-foreground/70">
                الإرشاد العاجل والفحص والبلاغ كلها تعمل بلا حساب — الحساب يضيف سجل بلاغات محفوظاً يعود إليك من أي جهاز.
              </p>
            </>
          )}
        </SettingsRow>

        {/* v3.3: أمان الحساب — توثيق الهاتف وكلمة المرور والاعتذارات (للمسجلين حصراً) */}
        {user && (
          <SettingsRow
            icon={BadgeCheck}
            title="أمان الحساب"
            subtitle={
              user.phoneVerified
                ? "هاتف موثق ✓ — توثيق جديد، كلمة مرور، اعتذاراتك"
                : "توثيق الهاتف، كلمة المرور، واعتذاراتك"
            }
            open={openRow === "account-security"}
            onToggle={() => toggleRow("account-security")}
          >
            <AccountSecurity />
          </SettingsRow>
        )}

        <SettingsRow
          icon={Fingerprint}
          title="الهوية المجهولة"
          subtitle="معرّف عشوائي على جهازك — انسخه أو جدّده"
          open={openRow === "identity"}
          onToggle={() => toggleRow("identity")}
        >
          <p className="text-xs leading-relaxed text-muted-foreground">
            وظيفة المعرّف الوحيدة أن يستعيد الخادم «فحوصاتك أنت» في قسم الفحص السريع —
            لا يرتبط بأي بيانات شخصية إطلاقاً.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code
              dir="ltr"
              className="min-w-0 flex-1 truncate rounded-lg border border-border bg-background/60 px-3 py-2.5 font-mono text-xs text-foreground/90"
            >
              {cid ? maskId(cid) : "…"}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyId}
              disabled={!cid}
              className="shrink-0 gap-1.5"
              aria-label="نسخ المعرّف المجهول"
            >
              {copied ? <Check className="size-3.5 text-emerald-400" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              نسخ
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={regenerateId}
            className="mt-3 gap-1.5"
          >
            <RefreshCcw className="size-3.5 text-primary" aria-hidden />
            تجديد الهوية المجهولة
          </Button>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            التجديد يفصل هذا المتصفح نهائياً عن كل فحوصاته السابقة المرتبطة بالمعرّف القديم.
          </p>
        </SettingsRow>

        <SettingsRow
          icon={ShieldCheck}
          title="تفضيلات الأمان المتقدمة"
          subtitle="تقليل الحركة والمسح التلقائي وحماية النسخة"
          open={openRow === "security"}
          onToggle={() => toggleRow("security")}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">تقليل الحركة والتوهج</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">يوقف الوميض والرسوم المتحركة — أنسب للهواتف الضعيفة</p>
              </div>
              <Switch
                checked={reduceMotion}
                onCheckedChange={toggleReduceMotion}
                aria-label="تقليل الحركة والتوهج"
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">مسح سجل الفحص عند تسجيل الخروج</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">يُمسح السجل والهوية معاً عند الضغط على تسجيل الخروج</p>
              </div>
              <Switch
                checked={clearOnLogout}
                onCheckedChange={toggleClearOnLogout}
                aria-label="مسح سجل الفحص عند تسجيل الخروج"
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">حماية النسخة الحية</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">تحديث تلقائي فور نشر نسخة جديدة — مفعّل دائماً لحمايتك</p>
              </div>
              <BadgeCheck className="size-5 shrink-0 text-emerald-400" aria-hidden />
            </div>
          </div>
        </SettingsRow>

        <SettingsRow
          icon={Bell}
          title="الإشعارات"
          subtitle="تنبيهات داخل التطبيق — صادقة وبلا ضجيج"
          open={openRow === "notifications"}
          onToggle={() => toggleRow("notifications")}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                {online ? <Wifi className="size-4 text-emerald-400" aria-hidden /> : <WifiOff className="size-4 text-red-400" aria-hidden />}
                حالة الاتصال بالإنترنت
              </span>
              <span className={`text-xs font-extrabold ${online ? "text-emerald-300" : "text-red-300"}`}>
                {online ? "متصل" : "غير متصل"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">تنبيهات الحالة والتحديث</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">داخل التطبيق من أيقونة الجرس — لا رسائل خارجية ولا بريد مزعج</p>
              </div>
              <BadgeCheck className="size-5 shrink-0 text-emerald-400" aria-hidden />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">تحذيرات المجتمع الفورية</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">تظهر في صفحة البلاغات لحظة نشرها — منصّياً وعبر تغذية القسم</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => navigate("reports")}
                className="shrink-0"
              >
                عرض البلاغات
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">تثبيت التطبيق</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">ثبّت درعك كتطبيق مستقل — يفتح من أيقونته مباشرة</p>
              </div>
              <InstallButton />
            </div>
          </div>
        </SettingsRow>

        <SettingsRow
          icon={Languages}
          title="اللغة"
          subtitle="واجهة المنصة الحالية: العربية"
          open={openRow === "language"}
          onToggle={() => toggleRow("language")}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/8 px-4 py-3">
              <span className="flex items-center gap-2 text-xs font-extrabold text-amber-200">
                <Globe className="size-4 text-primary" aria-hidden />
                العربية — RTL
              </span>
              <Check className="size-4 shrink-0 text-primary" aria-hidden />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/40 px-4 py-3 opacity-60">
              <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                <Globe className="size-4" aria-hidden />
                English
              </span>
              <span className="text-[11px] font-bold text-muted-foreground">غير متاح بعد — قيد الإعداد</span>
            </div>
          </div>
        </SettingsRow>

        <SettingsRow
          icon={Moon}
          title="الوضع الداكن"
          subtitle="الهوية البصرية للمنصة — أسود × ذهبي دائماً"
          open={openRow === "dark"}
          onToggle={() => toggleRow("dark")}
          trailing={
            <Switch checked disabled aria-label="الوضع الداكن مفعّل دائماً" className="shrink-0" />
          }
        >
          <p className="text-xs leading-relaxed text-muted-foreground">
            درعك مصمم من اليوم الأول بوضع داكن فاخر أسود × ذهبي — يريح العين ليلًا ويوفر
            استهلاك الشاشة، وهو جزء من هوية المنصة فلا يُطفأ. لمن يفضل أقل حركة وتوهجاً
            استخدم «تقليل الحركة والتوهج» في تفضيلات الأمان المتقدمة.
          </p>
        </SettingsRow>

        <SettingsRow
          icon={HelpCircle}
          title="مركز المساعدة"
          subtitle="درعك المعرفي — قواعد ذهبية وحالات واقعية"
          open={false}
          onToggle={() => navigate("tips")}
        />

        <SettingsRow
          icon={Lock}
          title="سياسة الخصوصية"
          subtitle="ما نجمعه وما لا نجمعه — بلا قراءة بين السطور"
          open={openRow === "privacy"}
          onToggle={() => toggleRow("privacy")}
        >
          <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
              الحساب اختياري للخدمات العامة. عند تسجيل الدخول نستخدم كوكيز الجلسة لحماية حسابك؛ وترتبط بعض الفحوصات بمعرّف مجهول محفوظ على جهازك.
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
              لا يحفظ درعك نص المحادثة الذكية في قاعدة البيانات. بعد موافقتك تُرسل الرسائل وسياقها الأخير إلى Groq لتوليد الرد، وتخضع معالجتها لسياسات المزوّد. تبقى نسخة الصفحة في الذاكرة حتى تحديثها؛ تجهيز البلاغ الخاص مسار مستقل.
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
              خزانة الأدلة في مركز الدعم الطارئ مشفّرة بمفتاح جهازك وحدك — لا يستطيع أحد — حتى نحن — قراءتها.
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
              بلاغات المجتمع تُنشر مجهولة تماماً — لا اسم ولا معرّف يظهر للعامة.
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
              تسجيل الخروج يمسح الهوية والسجل والتفضيلات من جهازك فوراً وبلا رجعة.
            </li>
          </ul>
        </SettingsRow>

        <SettingsRow
          icon={LogOut}
          title="تسجيل الخروج"
          subtitle="مسح الهوية المجهولة والسجل من هذا الجهاز"
          open={false}
          onToggle={() => setLogoutOpen(true)}
          danger
        />
      </div>

      {/* سطر حول المنصة — خفيف كالقائمة نفسها */}
      <p className="mt-6 flex flex-wrap items-center justify-center gap-2 text-center text-[11px] text-muted-foreground">
        <CyberShieldLogo className="size-4" />
        <span className="font-extrabold text-foreground/80">درعك — CYBER GUARD</span>
        <span className="font-mono font-bold text-amber-200/90" dir="ltr">{APP_VERSION}</span>
        <span className="text-border">•</span>
        <span>منصة توعوية لحماية المجتمع من الانتحال والنصب والابتزاز الرقمي</span>
      </p>

      {/* تأكيد تسجيل الخروج */}
      <AlertDialog open={logoutOpen} onOpenChange={setLogoutOpen}>
        <AlertDialogContent className="max-w-sm border-red-400/25 bg-[#0c0f16]" dir="rtl">
          <AlertDialogHeader className="text-center sm:text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-red-400/10 ring-1 ring-red-400/30">
              <LogOut className="size-6 text-red-300" aria-hidden />
            </span>
            <AlertDialogTitle className="text-lg font-extrabold text-foreground">
              تسجيل الخروج ومسح البيانات المحلية؟
            </AlertDialogTitle>
            <AlertDialogDescription className="mx-auto max-w-[280px] text-xs leading-relaxed text-muted-foreground">
              سيتم مسح هويتك المجهولة وسجل الفحص وتفضيلاتك من هذا الجهاز نهائياً.
              بلاغاتك المجتمعية المنشورة تبقى كما هي لأنها مجهولة أصلاً.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-col sm:gap-2">
            <AlertDialogAction
              onClick={handleLogout}
              className="w-full bg-red-500 font-extrabold text-white hover:bg-red-600"
            >
              نعم — سجّل خروجي وامسح بياناتي
            </AlertDialogAction>
            <AlertDialogCancel className="w-full border-border bg-transparent font-extrabold text-muted-foreground hover:text-foreground">
              تراجع
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
