"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Clock,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { STATUS_TO_LABEL } from "@/components/auth/auth-view";

/**
 * بلاغاتي المحفوظة بالحساب — تُعرض داخل لوحة «بلاغاتي»:
 * - للزائر: توضيح صادق أن الحساب يمنح سجلاً محفوظاً عبر الأجهزة،
 *   والتتبع بالمرجع ورمز التتبع يظل يعمل دائماً بلا حساب.
 * - للمسجل: بلاغاته المجتمعية والسرّية بحالاتها وأقفالها + نموذج
 *   ربط بلاغ سابق مجهول بإثبات ملكية (مرجع + رمز) وموافقة صريحة.
 */

interface MinePublic {
  id: string;
  reference: string;
  kind: string;
  value: string;
  category: string;
  status: string;
  verified: boolean;
  createdAt: string;
  deletable: boolean;
}

interface MineBlackmail {
  id: string;
  reference: string;
  category: string;
  platform: string;
  status: string;
  createdAt: string;
  deletable: boolean;
  timelineJson: string;
}

const KIND_LABEL: Record<string, string> = { url: "رابط", phone: "رقم", message: "رسالة" };

export function MySavedReports() {
  const { user, status } = useAuth();
  const [publicReports, setPublicReports] = useState<MinePublic[] | null>(null);
  const [secretReports, setSecretReports] = useState<MineBlackmail[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [claimRef, setClaimRef] = useState("");
  const [claimPin, setClaimPin] = useState("");
  const [claimConsent, setClaimConsent] = useState(false);
  const [claimPending, setClaimPending] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [pub, sec] = await Promise.all([
        fetch("/api/reports/mine", { cache: "no-store" }),
        fetch("/api/blackmail/mine", { cache: "no-store" }),
      ]);
      if (pub.ok) setPublicReports((await pub.json()).reports ?? []);
      else setPublicReports([]);
      if (sec.ok) setSecretReports((await sec.json()).reports ?? []);
      else setSecretReports([]);
    } catch {
      setPublicReports([]);
      setSecretReports([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  // للزائر — توضيح بلا إلحاق: حساب اختياري والتتبع بالرموز يعمل دائماً
  if (status !== "authed" || !user) {
    return (
      <div className="rounded-2xl border border-primary/20 bg-card/50 p-3.5">
        <p className="flex items-center gap-2 text-[11px] leading-relaxed text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="font-extrabold text-foreground">سجل محفوظ عبر الأجهزة؟ حساب درعك يجعل بلاغاتك تعود إليك من أي جهاز.</span>{" "}
            بلا حساب يظل التتبع بالمرجع ورمز التتبع والحذف الذاتي بالرمز السري يعمل كما هو تماماً.
          </span>
        </p>
      </div>
    );
  }

  async function submitClaim() {
    if (claimPending) return;
    const ref = claimRef.trim().toUpperCase();
    if (!/^(AB|PB)-[A-Z2-9]{6}$/.test(ref)) {
      toast.error("المرجع بصيغة AB-XXXXXX أو PB-XXXXXX");
      return;
    }
    setClaimPending(true);
    try {
      const endpoint = ref.startsWith("AB-") ? "/api/blackmail/claim" : "/api/reports/claim";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: ref, pin: claimPin.trim(), consent: claimConsent }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر الربط — تحقق من البيانات");
        return;
      }
      toast.success(json?.message ?? "تم الربط");
      setClaimOpen(false);
      setClaimRef("");
      setClaimPin("");
      setClaimConsent(false);
      await load();
    } finally {
      setClaimPending(false);
    }
  }

  const statusChip = (s: string) => {
    const label = STATUS_TO_LABEL[s] ?? s;
    const cls =
      s === "confirmed" || s === "resolved"
        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
        : s === "rejected"
          ? "border-red-500/40 bg-red-500/10 text-red-300"
          : "border-amber-500/40 bg-amber-500/10 text-amber-300";
    return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>{label}</span>;
  };

  return (
    <div className="rounded-2xl border border-primary/25 bg-card/60 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-extrabold text-foreground">
          <ShieldCheck className="size-4 text-primary" aria-hidden />
          بلاغاتي المحفوظة بالحساب
        </p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void load()}
            aria-label="تحديث القائمة"
            className="rounded-lg border border-primary/25 p-1.5 text-primary/80 hover:bg-primary/10"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setClaimOpen((v) => !v)}
            className="rounded-lg border border-primary/35 px-2.5 py-1.5 text-[10px] font-extrabold text-primary hover:bg-primary/10"
          >
            ربط بلاغ سابق
          </button>
        </div>
      </div>

      {/* نموذج الربط — إثبات ملكية + موافقة صريحة، لا ربط تلقائي أبداً */}
      {claimOpen && (
        <div className="mt-3 space-y-2.5 rounded-xl border border-primary/20 bg-background/60 p-3">
          <p className="text-[10px] leading-relaxed text-muted-foreground">
            اربط بلاغاً أنشأته سابقاً بلا حساب: أدخل المرجع (AB- أو PB-) ورمز الحذف السري الذي حصلت عليه عند التقديم.
            البلاغ المرتبط بحساب آخر لا يمكن ربطه بثاني.
          </p>
          <input
            value={claimRef}
            onChange={(e) => setClaimRef(e.target.value)}
            dir="ltr"
            maxLength={10}
            placeholder="AB-XXXXXX أو PB-XXXXXX"
            className="h-10 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-left font-mono text-sm tracking-wider text-amber-200 outline-none focus:border-primary/60"
          />
          <input
            value={claimPin}
            onChange={(e) => setClaimPin(e.target.value)}
            dir="ltr"
            maxLength={8}
            placeholder="رمز الحذف السري"
            className="h-10 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-left font-mono text-sm tracking-wider text-amber-200 outline-none focus:border-primary/60"
          />
          <label className="flex items-start gap-2 text-[10px] leading-relaxed text-muted-foreground">
            <input type="checkbox" checked={claimConsent} onChange={(e) => setClaimConsent(e.target.checked)} className="mt-0.5 size-3.5 accent-[#d4af5f]" />
            أوافق صراحة على ربط هذا البلاغ بحسابي — أفهم أن صاحبه هو من يمتلك رمز الحذف وأنا هو.
          </label>
          <button
            type="button"
            onClick={submitClaim}
            disabled={claimPending || !claimConsent || claimRef.trim().length < 9 || !claimPin.trim()}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary text-xs font-extrabold text-primary-foreground disabled:opacity-50"
          >
            {claimPending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            ربط البلاغ بحسابي
          </button>
        </div>
      )}

      {/* البلاغات السرّية */}
      {secretReports && secretReports.length > 0 && (
        <div className="mt-3 space-y-2">
          {secretReports.map((r) => {
            const timeline = JSON.parse(r.timelineJson || "[]") as Array<{ label: string }>;
            return (
              <div key={r.id} className="rounded-xl border border-primary/15 bg-background/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-xs font-black tracking-wider text-amber-200" dir="ltr">{r.reference}</p>
                  {statusChip(r.status)}
                </div>
                <p className="mt-1 truncate text-[11px] text-muted-foreground">{r.category} • {r.platform}</p>
                <div className="mt-1.5 flex items-center gap-3 text-[10px] font-bold">
                  <span className="flex items-center gap-1 text-muted-foreground/80">
                    <Clock className="size-3" aria-hidden />
                    {timeline.length} أحداث
                  </span>
                  {r.deletable ? (
                    <span className="text-emerald-300/80">الحذف الذاتي متاح</span>
                  ) : (
                    <span className="flex items-center gap-1 text-red-300/90">
                      <Lock className="size-3" aria-hidden />
                      مقفل — المعالجة الرسمية بدأت
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* البلاغات المجتمعية */}
      {publicReports && publicReports.length > 0 && (
        <div className="mt-2.5 space-y-2">
          {publicReports.map((r) => (
            <div key={r.id} className="rounded-xl border border-primary/15 bg-background/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-black tracking-wider text-amber-200" dir="ltr">{r.reference}</p>
                {statusChip(r.status)}
              </div>
              <p className="mt-1 truncate text-[11px] text-muted-foreground" title={r.value}>
                {KIND_LABEL[r.kind] ?? r.kind} • {r.category}
              </p>
              <div className="mt-1.5 flex items-center gap-3 text-[10px] font-bold">
                {r.deletable ? (
                  <span className="text-emerald-300/80">الحذف الذاتي متاح</span>
                ) : (
                  <span className="flex items-center gap-1 text-red-300/90">
                    <Lock className="size-3" aria-hidden />
                    مقفل — المعالجة الرسمية بدأت
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* بلا بلاغات بعد */}
      {!loading && publicReports?.length === 0 && secretReports?.length === 0 && (
        <p className="mt-3 text-center text-[11px] text-muted-foreground/70">
          لا بلاغات مرتبطة بحسابك بعد — بلاغك الجديد سيرتبط تلقائياً، والقديم أضفه بزر «ربط بلاغ سابق».
        </p>
      )}
    </div>
  );
}
