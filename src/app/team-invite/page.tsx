"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, Loader2, ShieldAlert, ShieldCheck, UserRoundCheck, XCircle } from "lucide-react";
import { CyberShieldLogo } from "@/components/shield-logo";

/**
 * صفحة استقبال دعوة الفريق — v3.4.1، مجددة في v3.4.5 (عامة، محدودة، بلا أسرار).
 * - تعرض الدعوة: الدور، الهوية المستهدفة، الصلاحية المتبقية.
 * - القبول يتطلب جلسة مطابقة للهوية المستهدفة — من دونها تظهر إرشادات الدخول
 *   عبر واجهة المنصة الرئيسية.
 * - النجاح يُبطل الجلسة الحالية ويطلب دخولاً جديداً يُلزم تهيئة TOTP الإلزامي.
 * - v3.4.5 — لا تسريب للرمز: يُمسح من شريط العنوان فور الالتقاط عبر
 *   history.replaceState (بلا فقدان حالة)، ويُرسل للمعاينة بترويسة حصراً
 *   (لا URL)، ولا يلمس localStorage ولا أي سجل/analytics/console.
 *   الصفحة نفسها بلا Referrer وبلا تخزين وبلا تأطير (ترويسات next.config).
 */

type Phase = "loading" | "invalid" | "valid" | "accepting" | "accepted";

interface InvitePreview {
  role: string;
  targetUsername: string;
  note: string | null;
  expiresAt: string;
}

interface SessionUser {
  id: string;
  name: string;
  username: string | null;
}

const ROLE_LABELS: Record<string, string> = {
  admin: "مدير المنصة",
  moderator: "مشرف مراجعة",
};

export default function TeamInvitePage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [invalidReason, setInvalidReason] = useState<string>("");
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tokenRef = useRef<string>("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      const params = new URLSearchParams(window.location.search);
      const t = (params.get("token") ?? "").trim();
      tokenRef.current = t;
      // v3.4.5 — امسح الرمز من شريط العنوان فوراً بعد الالتقاط (قبل أي انتظار):
      // replaceState لا يضيف مدخلاً لسجل التنقل ولا يفقد حالة الصفحة — لا بقاء
      // للرمز في العنوان ولا نسخة منه عند مشاركة/نسخ العنوان لاحقاً.
      if (t) {
        try {
          window.history.replaceState(null, "", "/team-invite");
        } catch {
          /* بيئات نادرة تمنع replaceState — الرمز لا يُرسل في أي URL على كل حال */
        }
      }
      const sess = await fetch("/api/auth/session", { cache: "no-store" })
        .then(async (r) => (r.ok ? ((await r.json()) as { user: SessionUser }) : null))
        .catch(() => null);
      if (!alive) return;
      if (sess) setSessionUser(sess.user);
      setSessionChecked(true);
      if (!t) {
        setInvalidReason("رابط الدعوة ناقص — أعد فتح الرابط من رسالة المالك كاملة");
        setPhase("invalid");
        return;
      }
      // الرمز في ترويسة حصراً — لا يظهر في أي URL أو سجل وصول أو Referer
      const res = await fetch("/api/team/invite", {
        cache: "no-store",
        headers: { "x-invite-token": t },
      }).catch(() => null);
      if (!alive) return;
      if (!res || !res.ok) {
        setInvalidReason(res?.status === 410 ? "انتهت صلاحية هذه الدعوة — اطلب دعوة جديدة من المالك" : "الدعوة غير صالحة — تأكد من فتح الرابط كاملاً دون تعديل");
        setPhase("invalid");
        return;
      }
      const data = (await res.json().catch(() => null)) as InvitePreview | null;
      if (!alive) return;
      if (!data) {
        setInvalidReason("الدعوة غير صالحة — تأكد من فتح الرابط كاملاً دون تعديل");
        setPhase("invalid");
        return;
      }
      setInvite(data);
      setPhase("valid");
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function accept() {
    if (phase !== "valid") return;
    setPhase("accepting");
    setError(null);
    try {
      const res = await fetch("/api/team/invite/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenRef.current }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (res.ok && data?.ok) {
        setPhase("accepted");
        return;
      }
      setError(data?.error ?? "تعذر قبول الدعوة — أعد المحاولة");
      setPhase("valid");
    } catch {
      setError("تعذر الاتصال — أعد المحاولة");
      setPhase("valid");
    }
  }

  const roleLabel = invite ? (ROLE_LABELS[invite.role] ?? invite.role) : "";
  const sameIdentity =
    sessionChecked && !!sessionUser && !!invite && (sessionUser.username ?? "").trim().toLowerCase() === invite.targetUsername.toLowerCase();

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0b0a06] px-4 py-10" dir="rtl">
      <div className="w-full max-w-md rounded-3xl border border-primary/25 bg-card/40 p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-2xl border border-primary/45 bg-primary/10">
            <CyberShieldLogo className="size-7" />
          </span>
          <div>
            <p className="gold-text text-base font-black leading-none">دعوة فريق درعك</p>
            <p className="mt-1 text-[10px] font-bold text-primary/60">إدارة الفريق والصلاحيات — v3.4.5</p>
          </div>
        </div>

        {phase === "loading" && (
          <div className="flex items-center justify-center py-12" role="status" aria-label="جارٍ التحقق من الدعوة">
            <Loader2 className="size-7 animate-spin text-primary" aria-hidden />
          </div>
        )}

        {phase === "invalid" && (
          <div className="mt-6 rounded-2xl border border-red-500/30 bg-red-500/5 p-5 text-center">
            <ShieldAlert className="mx-auto size-9 text-red-400" aria-hidden />
            <p className="mt-3 text-sm font-black text-foreground">الدعوة غير متاحة</p>
            <p className="mt-2 text-xs font-bold leading-relaxed text-muted-foreground">{invalidReason}</p>
            <Link href="/" className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl border border-primary/50 bg-primary/15 px-4 text-xs font-extrabold text-primary hover:bg-primary/25">
              <ArrowRight className="size-4" aria-hidden />
              العودة إلى المنصة
            </Link>
          </div>
        )}

        {phase === "accepted" && (
          <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-center">
            <CheckCircle2 className="mx-auto size-9 text-emerald-400" aria-hidden />
            <p className="mt-3 text-sm font-black text-foreground">قُبلت الدعوة — أنت الآن {roleLabel}</p>
            <p className="mt-2 text-xs font-bold leading-relaxed text-muted-foreground">
              انتهت جلسك الحالية إلزامياً. سجّل الدخول من جديد — سيسألك النظام عن تهيئة التحقق بخطوتين (تطبيق مصادقة) قبل أن تفتح صلاحياتك الإشرافية.
            </p>
            <Link href="/" className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl border border-primary/50 bg-primary/15 px-4 text-xs font-extrabold text-primary hover:bg-primary/25">
              <ArrowRight className="size-4" aria-hidden />
              الانتقال لتسجيل الدخول
            </Link>
          </div>
        )}

        {(phase === "valid" || phase === "accepting") && invite && (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-primary/25 bg-black/30 p-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-primary" aria-hidden />
                <span className="text-xs font-black text-foreground">أنت مدعو إلى دور:</span>
                <span className="gold-text text-sm font-black">{roleLabel}</span>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <UserRoundCheck className="size-4 text-primary/70" aria-hidden />
                <span className="text-xs font-bold text-muted-foreground">الحساب المستهدف:</span>
                <span className="font-mono text-xs font-black text-foreground" dir="ltr">
                  {invite.targetUsername}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Clock className="size-3.5 text-primary/70" aria-hidden />
                <span className="text-[10px] font-bold text-muted-foreground">
                  تنتهي الصلاحية: {new Date(invite.expiresAt).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
              {invite.note && <p className="mt-2 rounded-xl bg-primary/5 px-3 py-2 text-[11px] font-bold leading-relaxed text-muted-foreground">{invite.note}</p>}
            </div>

            {!sessionChecked && <p className="text-center text-xs font-bold text-muted-foreground">جارٍ فحص جلسك…</p>}

            {sessionChecked && !sessionUser && (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
                <p className="text-xs font-black leading-relaxed text-amber-300">
                  هذه الدعوة مرتبطة بالحساب ذي المعرف <span className="font-mono" dir="ltr">{invite.targetUsername}</span>.
                </p>
                <p className="mt-2 text-[11px] font-bold leading-relaxed text-muted-foreground">
                  سجّل الدخول بهذا المعرف من الواجهة الرئيسية ثم عد إلى رابط الدعوة هذا واضغط «قبول الدعوة». لا يمكن لأي حساب آخر قبولها — إن لم يُنشأ هذا الحساب بعد فاطلب من المالك إعادة إرسال الدعوة بعد إنشائه.
                </p>
                <Link href="/" className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/15 text-xs font-extrabold text-primary hover:bg-primary/25">
                  الذهاب إلى تسجيل الدخول
                </Link>
              </div>
            )}

            {sessionChecked && sessionUser && !sameIdentity && (
              <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-4 text-center">
                <XCircle className="mx-auto size-6 text-red-400" aria-hidden />
                <p className="mt-2 text-xs font-black text-foreground">جلسك الحالية بمعرف آخر</p>
                <p className="mt-1 text-[11px] font-bold leading-relaxed text-muted-foreground">
                  الدعوة مقيّدة بالمعرف <span className="font-mono" dir="ltr">{invite.targetUsername}</span> — سجّل الخروج ثم ادخل بذلك المعرف قبل القبول.
                </p>
              </div>
            )}

            {sessionChecked && sessionUser && sameIdentity && (
              <>
                {error && (
                  <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300">
                    {error}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void accept()}
                  disabled={phase === "accepting"}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary/15 text-sm font-black text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
                >
                  {phase === "accepting" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  <ShieldCheck className="size-4.5" aria-hidden />
                  قبول الدعوة وتفعيل الدور
                </button>
                <p className="text-center text-[10px] font-bold leading-relaxed text-muted-foreground">
                  القبول وحيد الاستخدام — بعده تُبطل كل جلسات الحساب ويُطلب تهيئة التحقق بخطوتين عند الدخول التالي.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
