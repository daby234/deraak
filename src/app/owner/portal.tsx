"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  FileCheck2,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquareWarning,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { Providers } from "@/components/providers";
import { AuthProvider } from "@/components/auth/auth-provider";
import { VerificationAdmin } from "@/components/admin/verification-admin";
import { PlatformHealth } from "@/components/admin/platform-health";
import { BlackmailAdminPanel } from "@/components/blackmail/blackmail-admin";
import { SecurityAdminView } from "@/components/admin/security-admin";
import { OwnerOverview } from "@/components/owner/owner-overview";
import { OwnerSessions } from "@/components/owner/owner-sessions";
import { OwnerMfa } from "@/components/owner/owner-mfa";
import { OwnerAudit } from "@/components/owner/owner-audit";
import { TeamAdmin } from "@/components/owner/team-admin";
import { OwnerAiMonitor } from "@/components/owner/owner-ai-monitor";
import { CyberShieldLogo } from "@/components/shield-logo";
import { APP_VERSION } from "@/lib/version";

/**
 * لوحة المالك — v3.4.1 (نمط بوابة الجهة: page.tsx خادمي + portal.tsx عميل).
 * - فحص الجلسة من الخادم حصراً (/api/owner/session) — لوحة مفتوحة على /owner
 *   بلا جلسة تعرض رفضاً فقط + تلميحاً صادقاً إن كانت داخل إطار معاينة مضمّن
 *   (كوكي SameSite=Lax لا يُرسل داخل الإطارات العابرة للمواقع).
 * - هيكل تنقّل كامل: شريط جانبي على الحاسوب وشرائط أفقية على الجوال، وأقسام
 *   تُركَّب شرطياً فلا يطلب كل قسم بياناته إلا عند فتحه.
 * - الوحدات الإدارية القائمة تُعاد استخدامها كما هي — كل استدعاء فيها يتحقق
 *   إذنه خادمياً عبر supervisorOrOwner/authorizePanel.
 * - قسم الجلسات والإعدادات: تغيير كلمة المرور (يبطل كل الجلسات)، إدارة
 *   الجلسات النشطة بإبطال صريح، والخروج.
 */

type Gate = "checking" | "denied" | "authed";

const SECTIONS = [
  { key: "overview", label: "نظرة عامة", icon: LayoutDashboard },
  { key: "ai", label: "الذكاء والمختبر", icon: BrainCircuit },
  { key: "verification", label: "توثيق الحسابات", icon: FileCheck2 },
  { key: "health", label: "صحة المنصة", icon: HeartPulse },
  { key: "blackmail", label: "بلاغات الابتزاز", icon: MessageSquareWarning },
  { key: "security", label: "الأمن والإشراف", icon: ShieldCheck },
  { key: "team", label: "الفريق والصلاحيات", icon: UsersRound },
  { key: "audit", label: "سجل تدقيق المالك", icon: ScrollText },
  { key: "settings", label: "الجلسات والإعدادات", icon: Settings },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];

function OwnerGate({ state, label }: { state: Gate; label?: string }) {
  if (state === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0a06]">
        <Loader2 className="size-7 animate-spin text-primary" aria-hidden />
      </div>
    );
  }
  if (state === "denied") {
    // كشف الإطار المضمّن — عميل حصراً (denied لا يُصدر إلا بعد fetch عميل)
    const framed = typeof window !== "undefined" && window.top !== window.self;
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0a06] px-4" dir="rtl">
        <div className="w-full max-w-sm rounded-3xl border border-red-500/30 bg-[#141109] p-8 text-center">
          <ShieldAlert className="mx-auto size-10 text-red-400/80" aria-hidden />
          <h1 className="mt-4 text-lg font-black text-foreground">لوحة المالك</h1>
          <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-muted-foreground">
            لا توجد جلسة مالك صالحة — الدخول يتم عبر بوابة المالك الخاصة من واجهة المنصة.
          </p>
          {framed && (
            <p className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[11px] font-bold leading-relaxed text-amber-300">
              أنت داخل إطار معاينة مضمّن — جلسة المالك لا تعمل داخل الإطارات العابرة
              للمواقع. افتح الرابط في تبويب متصفح مستقل ثم سجّل دخولك عبر البوابة.
            </p>
          )}
          <a
            href="/"
            className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-primary/50 bg-primary/15 px-5 font-extrabold text-primary transition-colors hover:bg-primary/25"
          >
            <ArrowRight className="size-4.5" aria-hidden />
            العودة إلى المنصة
          </a>
        </div>
      </div>
    );
  }
  return <OwnerDashboard label={label ?? "المالك"} />;
}

function SectionShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-primary/20 bg-card/40 p-4 sm:p-5" aria-label={title}>
      <div className="mb-4">
        <h2 className="gold-text text-base font-black">{title}</h2>
        {subtitle && <p className="mt-1 text-[11px] font-bold leading-relaxed text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function OwnerDashboard({ label }: { label: string }) {
  const [section, setSection] = useState<SectionKey>("overview");
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordCode, setPasswordCode] = useState("");
  const [mfaEnabled, setMfaEnabled] = useState<boolean | null>(null);
  const [mfaBackupPending, setMfaBackupPending] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  async function logout() {
    setBusy(true);
    try {
      await fetch("/api/owner/logout", { method: "POST" });
    } finally {
      window.location.assign(new URL("/", window.location.origin).href);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (pwBusy || mfaBusy || mfaBackupPending) return;
    setPwError(null);
    setPwMsg(null);
    if (newPassword !== confirmPassword) {
      setPwError("التأكيد غير مطابق للكلمة الجديدة");
      return;
    }
    if (mfaEnabled === null) { setPwError("انتظر اكتمال قراءة حالة التحقق بخطوتين"); return; }
    if (mfaEnabled && !passwordCode.trim()) { setPwError("أدخل رمز التطبيق أو رمزًا احتياطيًا لتأكيد تغيير كلمة المرور"); return; }
    setPwBusy(true);
    try {
      const res = await fetch("/api/owner/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, code: mfaEnabled ? passwordCode.trim() : undefined }),
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null;
      if (res.ok && data?.ok) {
        setPwMsg(data.message ?? "غُيّرت كلمة المرور — سجّل دخولك من جديد");
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setPasswordCode("");
        return;
      }
      setPwError(data?.error ?? "تعذر تغيير كلمة المرور");
    } catch {
      setPwError("تعذر الاتصال — أعد المحاولة");
    } finally {
      setPwBusy(false);
    }
  }

  return (
    <Providers>
      <AuthProvider>
        <div className="min-h-screen bg-[#0b0a06] pb-16" dir="rtl">
          <header className="glass sticky top-0 z-30 border-b border-primary/12">
            <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-2xl border border-primary/45 bg-primary/10">
                  <CyberShieldLogo className="size-7" />
                </span>
                <div>
                  <p className="gold-text text-base font-black leading-none">لوحة المالك</p>
                  <p className="mt-1 text-[10px] font-bold text-primary/60">{label} — {APP_VERSION}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                disabled={busy || mfaBusy || mfaBackupPending}
                className="flex h-10 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-xs font-extrabold text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50"
              >
                <LogOut className="size-4" aria-hidden />
                خروج
              </button>
            </div>
          </header>

          {/* تنقّل الجوال — شرائط أفقية قابلة للتمرير */}
          <nav className="border-b border-primary/10 bg-[#0b0a06] md:hidden" aria-label="أقسام لوحة المالك">
            <div className="flex gap-2 overflow-x-auto px-4 py-2.5" role="tablist">
              {SECTIONS.map((s) => {
                const Icon = s.icon;
                const active = section === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={mfaBusy || mfaBackupPending}
                    onClick={() => setSection(s.key)}
                    className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-extrabold transition-colors ${
                      active
                        ? "border-primary/60 bg-primary/20 text-primary"
                        : "border-primary/25 bg-primary/5 text-primary/70 hover:bg-primary/10"
                    }`}
                  >
                    <Icon className="size-3.5" aria-hidden />
                    {s.label}
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="mx-auto flex w-full max-w-6xl gap-6 px-4 pt-6 sm:px-6">
            {/* الشريط الجانبي للحاسوب */}
            <aside className="hidden w-56 shrink-0 md:block">
              <nav className="sticky top-24 space-y-1.5" aria-label="أقسام لوحة المالك" role="tablist">
                {SECTIONS.map((s) => {
                  const Icon = s.icon;
                  const active = section === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={mfaBusy || mfaBackupPending}
                      onClick={() => setSection(s.key)}
                      className={`flex h-11 w-full items-center gap-2.5 rounded-2xl border px-4 text-sm font-extrabold transition-colors ${
                        active
                          ? "border-primary/60 bg-primary/15 text-primary"
                          : "border-transparent text-primary/70 hover:border-primary/25 hover:bg-primary/5"
                      }`}
                    >
                      <Icon className="size-4.5 shrink-0" aria-hidden />
                      {s.label}
                    </button>
                  );
                })}
              </nav>
            </aside>

            <main className="min-w-0 flex-1 space-y-6">
              {section === "overview" && (
                <SectionShell title="نظرة عامة" subtitle="عدّادات حية من القاعدة — القيم غير المتاحة تُميَّز عن الصفر">
                  <OwnerOverview />
                </SectionShell>
              )}
              {section === "ai" && (
                <SectionShell title="الذكاء الاصطناعي والمختبر الأخلاقي" subtitle="حالة المحركات بأربع حالات صادقة، عدادات بلا محتوى مستخدمين، ومفتاح إيقاف الفحص النشط — v3.4.3">
                  <OwnerAiMonitor />
                </SectionShell>
              )}
              {section === "verification" && (
                <SectionShell title="توثيق الحسابات" subtitle="الوحدة القائمة كما هي — الإذن يتحقق خادمياً في كل استدعاء">
                  <VerificationAdmin />
                </SectionShell>
              )}
              {section === "health" && (
                <SectionShell title="صحة المنصة" subtitle="عدّادات المنصة والخدمات — تُجلب عند فتح القسم فقط">
                  <PlatformHealth />
                </SectionShell>
              )}
              {section === "blackmail" && (
                <SectionShell title="بلاغات الابتزاز" subtitle="الحماية المزدوجة كما هي — تفاصيل بلاغ يفتحها مصرّح فقط، والقائمة تُرشَّح وتُرقَّم">
                  <BlackmailAdminPanel />
                </SectionShell>
              )}
              {section === "security" && (
                <SectionShell title="الأمن والإشراف" subtitle="المستخدمون، الأعلام، الاعتذارات، التدقيق، وحظر IP — بصلاحياتها الخادمية القائمة">
                  <SecurityAdminView />
                </SectionShell>
              )}
              {section === "team" && (
                <SectionShell
                  title="إدارة الفريق والصلاحيات"
                  subtitle="دعوة المديرين والمشرفين وتعيين أدوارهم وتعليق وصولهم — جلسة المالك هي الوحيدة المخولة، وكل إجراء يتحقق خادمياً ويُوثَّق"
                >
                  <TeamAdmin />
                </SectionShell>
              )}
              {section === "audit" && (
                <SectionShell title="سجل تدقيق المالك" subtitle="كل إسناد ودخول وفشل وخروج وتغيير كلمة وإبطال جلسة — بلا أسرار إطلاقاً">
                  <OwnerAudit />
                </SectionShell>
              )}
              {section === "settings" && (
                <>
                  <SectionShell title="التحقق بخطوتين للمالك" subtitle="تطبيق مصادقة ورموز احتياطية — التفعيل باختيارك بعد تأكيد الإعداد">
                    <OwnerMfa onStatusChange={setMfaEnabled} onPendingBackupChange={setMfaBackupPending} onBusyChange={setMfaBusy} />
                  </SectionShell>
                  <SectionShell title="تغيير كلمة المرور" subtitle="12 محرفاً على الأقل وفئتان — عند النجاح تُبطَل كل الجلسات (حتى هذه) ويعود الدخول عبر البوابة">
                    <form onSubmit={changePassword} dir="rtl" className="space-y-3">
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          dir="ltr"
                          autoComplete="current-password"
                          aria-label="كلمة المرور الحالية"
                          placeholder="الحالية"
                          className="h-11 rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none"
                        />
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          dir="ltr"
                          autoComplete="new-password"
                          aria-label="كلمة المرور الجديدة"
                          placeholder="الجديدة"
                          className="h-11 rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none"
                        />
                        <input
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          dir="ltr"
                          autoComplete="new-password"
                          aria-label="تأكيد كلمة المرور الجديدة"
                          placeholder="التأكيد"
                          className="h-11 rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none"
                        />
                      </div>
                      {mfaEnabled && <label className="block space-y-1 text-xs font-bold">
                        <span>رمز التطبيق أو رمز احتياطي لتأكيد تغيير كلمة المرور</span>
                        <input value={passwordCode} onChange={event => setPasswordCode(event.target.value)}
                          dir="ltr" maxLength={12} autoComplete="one-time-code" aria-label="رمز تحقق تغيير كلمة مرور المالك"
                          className="h-11 w-full rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-sm text-foreground focus:border-primary/60 focus:outline-none" />
                      </label>}
                      {pwError && (
                        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300">
                          {pwError}
                        </p>
                      )}
                      {pwMsg && (
                        <p className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300">
                          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                          {pwMsg}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={pwBusy || mfaBusy || mfaBackupPending || mfaEnabled === null || !currentPassword || !newPassword || (mfaEnabled && !passwordCode.trim())}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary/15 font-extrabold text-primary transition-colors hover:bg-primary/25 disabled:opacity-50 sm:w-48"
                      >
                        {pwBusy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                        <KeyRound className="size-4" aria-hidden />
                        تغيير كلمة المرور
                      </button>
                    </form>
                  </SectionShell>
                  <SectionShell title="الجلسات النشطة" subtitle="رؤية كل جلسات المالك مع إبطال صريح خادمي — إبطال «الجلسات الأخرى» يبقي جلستك الحالية">
                    <OwnerSessions />
                  </SectionShell>
                  <SectionShell title="ملاحظات أمنية" subtitle="حالة القناة الحالية">
                    <ul className="space-y-2 text-xs font-bold leading-relaxed text-muted-foreground" dir="rtl">
                      <li>• الدخول عبر بوابة المالك بكلمة المرور، ويتطلب رمز التحقق الإضافي بعد تفعيله.</li>
                      <li>• الجلسة: 12 ساعة مطلقة + مهلة خمول 4 ساعات — تُبطل صراحة عند الخمول وتُوثق في سجل التدقيق.</li>
                      <li>• العدادات المشتركة fail-closed: تعطل خلفية المعدل يحجب البوابة آمناً بدل منح محاولات غير محسوبة.</li>
                      <li>• لا صلاحيات الجهة الأمنية لهذه القناة — فصل صلاحيات صريح وموثق.</li>
                    </ul>
                  </SectionShell>
                </>
              )}
            </main>
          </div>
        </div>
      </AuthProvider>
    </Providers>
  );
}

export function OwnerPortal() {
  const [state, setState] = useState<Gate>("checking");
  const [label, setLabel] = useState<string>("المالك");

  useEffect(() => {
    fetch("/api/owner/session", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          setState("denied");
          return;
        }
        const data = (await res.json().catch(() => null)) as { label?: string } | null;
        setLabel(data?.label ?? "المالك");
        setState("authed");
      })
      .catch(() => setState("denied"));
  }, []);

  return <OwnerGate state={state} label={label} />;
}
