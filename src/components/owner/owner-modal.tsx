"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2, X } from "lucide-react";
import { CyberShieldLogo } from "@/components/shield-logo";

/**
 * نافذة بوابة المالك — v3.3.9: RTL داكنة بتفاصيل ذهبية على هوية المنصة.
 * الإدخال مقنّع مع زر كشف، تحميل، ورسالة خطأ عامة واحدة — لا أي معلومة
 * دور أو حالة قبل نجاح المصادقة، ولا أي سر في العميل. النجاح ينتقل إلى
 * /owner حيث الإذن يتحقق خادمياً من جديد.
 */
export function OwnerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <OwnerModalForm onClose={onClose} /> : null;
}

// Mount a fresh form for each opening so credentials and challenges never survive closing.
function OwnerModalForm({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const closeRef = useRef(onClose);

  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => { if (challengeToken) codeRef.current?.focus(); }, [challengeToken]);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      requestRef.current?.abort();
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || (challengeToken ? !code.trim() : !password)) return;
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const res = await fetch(challengeToken ? "/api/owner/2fa/verify" : "/api/owner/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(challengeToken ? { challengeToken, code: code.trim() } : { password }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; needs2fa?: boolean; challengeToken?: string; error?: string } | null;
      if (controller.signal.aborted) return;
      if (res.ok && data?.needs2fa && typeof data.challengeToken === "string") {
        setChallengeToken(data.challengeToken);
        setPassword("");
        setShow(false);
        setCode("");
        return;
      }
      if (res.ok && data?.ok && !data.needs2fa) {
        window.location.assign(new URL("/owner", window.location.origin).href);
        return;
      }
      setError(data?.error ?? "بيانات الدخول غير صحيحة");
    } catch {
      if (!controller.signal.aborted) setError("تعذر الاتصال — أعد المحاولة");
    } finally {
      if (requestRef.current === controller) setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="بوابة المالك"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-3xl border border-primary/40 bg-[#141109] p-7 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]">
        <div className="flex items-start justify-between">
          <span className="flex size-14 items-center justify-center rounded-2xl border border-primary/45 bg-primary/10 shadow-[0_0_30px_-8px] shadow-primary/45">
            <CyberShieldLogo className="size-9" />
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="إغلاق"
            className="rounded-lg p-1.5 text-primary/60 transition-colors hover:bg-primary/10 hover:text-primary disabled:opacity-40"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <h2 className="gold-text mt-4 text-xl font-black">بوابة المالك</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {challengeToken ? "أدخل الرمز الحالي من تطبيق المصادقة أو أحد رموزك الاحتياطية." : "الدخول مقصور على صاحب المنصة — أدخل كلمة المرور الخاصة للمتابعة."}
        </p>

        <form onSubmit={submit} className="mt-5 space-y-4">
          {challengeToken ? (
            <input ref={codeRef} value={code} onChange={(event) => setCode(event.target.value)}
              type="text" dir="ltr" maxLength={12} autoComplete="one-time-code" spellCheck={false}
              aria-label="رمز التحقق بخطوتين للمالك" placeholder="123456 أو رمز احتياطي"
              className="h-12 w-full rounded-2xl border border-primary/35 bg-black/40 px-4 font-mono text-sm tracking-wider text-foreground focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/25" />
          ) : <div className="relative">
            <input
              ref={inputRef}
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              dir="ltr"
              autoComplete="current-password"
              maxLength={256}
              spellCheck={false}
              enterKeyHint="go"
              aria-label="كلمة مرور المالك"
              className="h-12 w-full rounded-2xl border border-primary/35 bg-black/40 px-4 pe-12 font-mono text-sm tracking-wider text-foreground placeholder:text-muted-foreground/50 transition-all focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/25"
              placeholder="••••••••••••"
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
              className="absolute end-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-primary/60 transition-colors hover:text-primary"
            >
              {show ? <EyeOff className="size-4.5" aria-hidden /> : <Eye className="size-4.5" aria-hidden />}
            </button>
          </div>}

          {error && (
            <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold leading-relaxed text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || (challengeToken ? !code.trim() : !password)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-primary/60 bg-primary/15 font-extrabold text-primary transition-all hover:bg-primary/25 disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 className="size-4.5 animate-spin" aria-hidden />
                جارٍ التحقق…
              </>
            ) : (
              challengeToken ? "تحقق وافتح البوابة" : "فتح البوابة"
            )}
          </button>
          {challengeToken && <button type="button" disabled={busy}
            onClick={() => { setChallengeToken(null); setCode(""); setError(null); }}
            className="w-full text-xs text-muted-foreground underline underline-offset-4 disabled:opacity-50">
            العودة إلى كلمة المرور
          </button>}
        </form>
      </div>
    </div>
  );
}
