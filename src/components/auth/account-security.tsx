"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Fingerprint, KeyRound, Loader2, Phone, ShieldQuestion } from "lucide-react";
import { useAuth } from "./auth-provider";

/**
 * أمان الحساب — داخل صف «الإعدادات»:
 * - توثيق ملكية الهاتف برمز SMS (شرط الدخول بالهاتف لاحقاً) — الرمز
 *   لا يُعاد للعميل أبداً؛ لا يظهر خيار الإرسال إلا عند توافر الخدمة.
 * - تغيير كلمة المرور (حسابات Google تضبط أول كلمة مرور هنا).
 * - حالة الحساب الإشرافية + سبب آخر إجراء + الاعتذارات وقراراتها.
 */

export function AccountSecurity() {
  const { user, refresh } = useAuth();

  // توثيق الهاتف
  const [phone, setPhone] = useState("");
  const [phoneStage, setPhoneStage] = useState<"idle" | "await-code">("idle");
  const [phoneCode, setPhoneCode] = useState("");
  const [phonePending, setPhonePending] = useState(false);
  const [phoneAvailable, setPhoneAvailable] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);

  // كلمة المرور
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passPending, setPassPending] = useState(false);
  const [passkeyPending, setPasskeyPending] = useState(false);
  const [passkeyPassword, setPasskeyPassword] = useState("");
  const [passkeyBackupCodes, setPasskeyBackupCodes] = useState<string[] | null>(null);

  // الاعتذارات
  const [appeals, setAppeals] = useState<Array<{ id: string; message: string; status: string; decisionReason: string | null; createdAt: string }> | null>(null);
  const [lastAction, setLastAction] = useState<{ action: string; reason: string; createdAt: string } | null>(null);
  const [appealMessage, setAppealMessage] = useState("");
  const [appealPending, setAppealPending] = useState(false);

  const loadAppeals = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch("/api/appeals", { cache: "no-store", signal });
    if (res.ok) {
      const json = await res.json();
      if (signal?.aborted) return;
      setAppeals(json.appeals ?? []);
      setLastAction(json.lastAction ?? null);
    } else {
      setAppeals([]);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (user) void loadAppeals(controller.signal).catch(() => { if (!controller.signal.aborted) setAppeals([]); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loadAppeals, user]);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/capabilities", { cache: "no-store" })
      .then(async (res) => res.ok ? res.json() : null)
      .then((data) => {
        if (alive) {
          setPhoneAvailable(data?.phoneVerification === true);
          setGoogleAvailable(data?.google === true);
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  if (!user) return null;

  async function requestPhoneCode(e: FormEvent) {
    e.preventDefault();
    if (phonePending) return;
    setPhonePending(true);
    try {
      const res = await fetch("/api/auth/phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "request", phone: phone.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر إرسال الرمز");
        return;
      }
      setPhoneStage("await-code");
      toast.success(`أُرسل الرمز إلى ${json?.sentHint ?? "هاتفك"}`);
    } catch {
      toast.error("تعذر الاتصال — أعد المحاولة");
    } finally {
      setPhonePending(false);
    }
  }

  async function verifyPhoneCode(e: FormEvent) {
    e.preventDefault();
    if (phonePending) return;
    setPhonePending(true);
    try {
      const res = await fetch("/api/auth/phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "verify", code: phoneCode.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "الرمز غير صحيح");
        return;
      }
      toast.success("توثّق رقمك ✓ — الدخول برقمك أصبح متاحاً");
      setPhoneStage("idle");
      setPhone("");
      setPhoneCode("");
      await refresh();
    } finally {
      setPhonePending(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (passPending) return;
    setPassPending(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: currentPassword || undefined, newPassword }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر تغيير كلمة المرور");
        return;
      }
      toast.success("أُعيدت تعيين كلمة مرورك وبُطلت كل الجلسات القديمة — جلسة جديدة فُتحت لك");
      setCurrentPassword("");
      setNewPassword("");
      await refresh();
    } finally {
      setPassPending(false);
    }
  }

  async function submitAppeal(e: FormEvent) {
    e.preventDefault();
    if (appealPending) return;
    setAppealPending(true);
    try {
      const res = await fetch("/api/appeals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: appealMessage.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر الإرسال");
        return;
      }
      toast.success(json?.message ?? "استُلم اعتذارك");
      setAppealMessage("");
      await loadAppeals();
    } finally {
      setAppealPending(false);
    }
  }

  async function registerPasskey() {
    if (passkeyPending) return;
    setPasskeyPending(true);
    try {
      if (!window.PublicKeyCredential) throw new Error("هذا الجهاز لا يدعم مفاتيح المرور");
      const optionsResponse = await fetch("/api/auth/passkey/options", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "register", password: passkeyPassword || undefined }),
      });
      const optionsData = await optionsResponse.json().catch(() => null);
      if (!optionsResponse.ok) throw new Error(optionsData?.error ?? "تعذر بدء تفعيل مفتاح المرور");
      const { startRegistration } = await import("@simplewebauthn/browser");
      const response = await startRegistration({ optionsJSON: optionsData.options });
      const completeResponse = await fetch("/api/auth/passkey/complete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "register", response }),
      });
      const completeData = await completeResponse.json().catch(() => null);
      if (!completeResponse.ok) throw new Error(completeData?.error ?? "تعذر حفظ مفتاح المرور");
      setPasskeyBackupCodes(completeData?.backupCodes ?? []);
      setPasskeyPassword("");
      await refresh();
      toast.success("تم تفعيل مفتاح المرور لحسابك");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تفعيل مفتاح المرور");
    } finally {
      setPasskeyPending(false);
    }
  }

  const roleLabel = user.role === "admin" ? "مدير" : user.role === "moderator" ? "مشرف" : null;

  return (
    <div className="space-y-4">
      {/* حالة الحساب الإشرافية */}
      {user.status !== "active" && (
        <div className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${user.status === "banned" ? "border-red-500/40 bg-red-500/8 text-red-200" : "border-amber-500/40 bg-amber-500/8 text-amber-200"}`}>
          <p className="font-black">{user.status === "banned" ? "حسابك محظور بعد مراجعة إشرافية" : `حسابك معلّق مؤقتاً${user.status === "suspended" ? "" : ""}`}</p>
          {lastAction?.reason && <p className="mt-1 text-[11px] opacity-90">سبب آخر إجراء: {lastAction.reason}</p>}
          <p className="mt-1 text-[11px] opacity-80">لديك حق اعتذار يراجعه إنسان — النموذج أدناه.</p>
        </div>
      )}

      {/* توثيق الهاتف */}
      <div className="rounded-xl border border-primary/25 bg-background/50 p-3.5">
        <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
          <Phone className="size-4 text-primary" aria-hidden />
          توثيق ملكية الهاتف {user.phoneVerified && <span className="text-emerald-400">✓ موثق</span>}
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {phoneAvailable ? "توثيق الرقم يفتح الدخول به بدل المعرف — لا تشارك رمز التحقق مع أي شخص." : "توثيق الهاتف غير متاح حالياً لأن إرسال رموز التحقق لم يُفعّل بعد."}
        </p>
        {phoneStage === "idle" ? (
          <form onSubmit={requestPhoneCode} className="mt-2.5 flex gap-2">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              dir="ltr"
              inputMode="tel"
              placeholder={user.phoneVerified ? "رقم جديد لتوثيقه" : "رقم هاتفك"}
              className="h-10 flex-1 rounded-lg border border-primary/25 bg-background/60 px-3 text-left text-sm outline-none focus:border-primary/60"
            />
            <button type="submit" disabled={phonePending || !phoneAvailable || phone.trim().length < 7} className="rounded-lg border border-primary/35 bg-primary/10 px-3.5 text-[11px] font-extrabold text-primary disabled:opacity-50">
              {phonePending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : "أرسل الرمز"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyPhoneCode} className="mt-2.5 flex gap-2">
            <input
              value={phoneCode}
              onChange={(e) => setPhoneCode(e.target.value)}
              dir="ltr"
              inputMode="numeric"
              maxLength={6}
              placeholder="الرمز (6 أرقام)"
              className="h-10 flex-1 rounded-lg border border-primary/25 bg-background/60 px-3 text-left text-sm tracking-[0.3em] outline-none focus:border-primary/60"
            />
            <button type="submit" disabled={phonePending || phoneCode.trim().length !== 6} className="rounded-lg border border-primary/35 bg-primary/10 px-3.5 text-[11px] font-extrabold text-primary disabled:opacity-50">
              {phonePending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : "تحقق"}
            </button>
          </form>
        )}
      </div>

      {/* كلمة المرور */}
      <form onSubmit={changePassword} className="rounded-xl border border-primary/25 bg-background/50 p-3.5">
        <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
          <KeyRound className="size-4 text-primary" aria-hidden />
          {user.hasPassword ? "تغيير كلمة المرور (Argon2id)" : "ضبط كلمة مرور لحسابك (حسابات Google)"}
        </p>
        {user.hasPassword && (
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            dir="ltr"
            placeholder="كلمة المرور الحالية"
            autoComplete="current-password"
            className="mt-2.5 h-10 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-left text-sm outline-none focus:border-primary/60"
          />
        )}
        {!user.hasPassword && (
          <div className="mt-2.5 space-y-2">
            <p className="text-[11px] leading-relaxed text-muted-foreground">إذا طلب منك تأكيد الهوية قبل ضبط أول كلمة مرور، سجل الدخول عبر Google من جديد. ستعود إلى الإعدادات لإكمال التغيير.</p>
            <button
              type="button"
              disabled={passPending || !googleAvailable}
              onClick={() => window.location.assign(new URL("/api/auth/google/start?intent=security", window.location.origin).toString())}
              className="rounded-lg border border-primary/35 px-3 py-2 text-[11px] font-bold text-primary disabled:opacity-50"
            >
              {googleAvailable ? "تأكيد الهوية عبر Google" : "إعادة الدخول عبر Google غير متاحة حالياً"}
            </button>
          </div>
        )}
        <input
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          dir="ltr"
          placeholder="كلمة المرور الجديدة (10+ محارف، فئتان)"
          autoComplete="new-password"
          className="mt-2 h-10 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-left text-sm outline-none focus:border-primary/60"
        />
        <button
          type="submit"
          disabled={passPending || newPassword.length < 10 || (user.hasPassword && !currentPassword)}
          className="mt-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary text-xs font-extrabold text-primary-foreground disabled:opacity-50"
        >
          {passPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          تغيير كلمة المرور — يُبطل كل الجلسات القديمة
        </button>
      </form>

      {["admin", "moderator", "authority"].includes(user.role) && (
        <div className="rounded-xl border border-primary/25 bg-background/50 p-3.5">
          <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
            <Fingerprint className="size-4 text-primary" aria-hidden />
            مفتاح المرور لحساب الإشراف
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            يمكنك تفعيل بصمة جهازك أو Windows Hello كعامل تحقق إضافي بعد تسجيل الدخول. لا تشارك رموز الاسترداد مع أحد.
          </p>
          {passkeyBackupCodes !== null ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-bold text-emerald-400">تم تفعيل مفتاح المرور بنجاح.</p>
              {passkeyBackupCodes.length > 0 ? (
                <>
                  <p className="text-xs text-muted-foreground">احفظ هذه الرموز الاحتياطية في مكان آمن؛ لن تُعرض مرة أخرى:</p>
                  <div className="grid grid-cols-2 gap-2" dir="ltr">
                    {passkeyBackupCodes.map((code) => <span key={code} className="rounded-lg border border-border/70 p-2 text-center text-xs font-mono">{code}</span>)}
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">احتفظ برموز الاسترداد الموجودة لديك سابقًا؛ لم تُنشأ رموز جديدة.</p>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {user.hasPassword ? (
                <input
                  type="password"
                  value={passkeyPassword}
                  onChange={(e) => setPasskeyPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="كلمة المرور الحالية لتأكيد الهوية"
                  className="h-10 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-sm outline-none focus:border-primary/60"
                />
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">يجب إعادة تأكيد حساب Google قبل تسجيل مفتاح مرور جديد.</p>
                  <button
                    type="button"
                    disabled={passkeyPending || !googleAvailable}
                    onClick={() => window.location.assign(new URL("/api/auth/google/start?intent=security", window.location.origin).toString())}
                    className="rounded-lg border border-primary/35 px-3 py-2 text-xs font-bold text-primary disabled:opacity-50"
                  >
                    {googleAvailable ? "تأكيد الهوية عبر Google" : "إعادة الدخول عبر Google غير متاحة"}
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={passkeyPending || (user.hasPassword && !passkeyPassword)}
                onClick={() => void registerPasskey()}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-primary/50 bg-primary/10 text-xs font-extrabold text-primary disabled:opacity-50">
              {passkeyPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Fingerprint className="size-4" aria-hidden />}
              تفعيل مفتاح المرور (Windows Hello / بصمة الجهاز)
              </button>
            </div>
          )}
        </div>
      )}

      {/* دورك + لوحة الإشراف للإدوار المصرّحة */}
      {roleLabel && (
        <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-[11px] font-bold text-amber-200">
          دورك في المنصة: {roleLabel} — لوحة الأمن والإشراف على الرابط <span dir="ltr" className="font-mono">#security-admin</span>
        </p>
      )}

      {/* الاعتذارات */}
      <div className="rounded-xl border border-primary/25 bg-background/50 p-3.5">
        <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
          <ShieldQuestion className="size-4 text-primary" aria-hidden />
          اعتذاراتي — مراجعة بشرية بلا قرار آلي
        </p>
        {appeals && appeals.length > 0 ? (
          <ul className="mt-2.5 space-y-2">
            {appeals.map((a) => (
              <li key={a.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${a.status === "approved" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : a.status === "rejected" ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300"}`}>
                    {a.status === "approved" ? "قُبل" : a.status === "rejected" ? "رُفض" : "قيد المراجعة"}
                  </span>
                  <span className="text-[10px] text-muted-foreground/60">{new Date(a.createdAt).toLocaleDateString("ar")}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-muted-foreground">{a.message}</p>
                {a.decisionReason && <p className="mt-1 text-[10px] font-bold text-foreground/80">القرار: {a.decisionReason}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground/70">لا اعتذارات سابقة.</p>
        )}
        <form onSubmit={submitAppeal} className="mt-2.5 space-y-2">
          <textarea
            value={appealMessage}
            onChange={(e) => setAppealMessage(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="اعتذار جديد — اشرح سياقك بوضوح…"
            className="w-full rounded-lg border border-primary/25 bg-background/60 p-3 text-xs outline-none focus:border-primary/60"
          />
          <button
            type="submit"
            disabled={appealPending || appealMessage.trim().length < 20}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/35 bg-primary/10 text-xs font-extrabold text-primary disabled:opacity-50"
          >
            {appealPending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            إرسال الاعتذار
          </button>
        </form>
      </div>
    </div>
  );
}
