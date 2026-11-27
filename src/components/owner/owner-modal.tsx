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
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setShow(false);
    setError(null);
    setBusy(false);
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        window.location.assign("/owner");
        return;
      }
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? "بيانات الدخول غير صحيحة");
    } catch {
      setError("تعذر الاتصال — أعد المحاولة");
    } finally {
      setBusy(false);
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
          الدخول مقصور على صاحب المنصة — أدخل كلمة المرور الخاصة للمتابعة.
        </p>

        <form onSubmit={submit} className="mt-5 space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              dir="ltr"
              autoComplete="off"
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
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold leading-relaxed text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !password}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-primary/60 bg-primary/15 font-extrabold text-primary transition-all hover:bg-primary/25 disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 className="size-4.5 animate-spin" aria-hidden />
                جارٍ التحقق…
              </>
            ) : (
              "فتح البوابة"
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
