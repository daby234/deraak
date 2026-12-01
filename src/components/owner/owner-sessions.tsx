"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, LogOut, MonitorSmartphone, RefreshCw } from "lucide-react";

/**
 * إدارة جلسات المالك — v3.4.0: رؤية كل الجلسات النشطة/المنتهية/الملغاة
 * مع إبطال صريح خادمي (جلسة واحدة أو كل الجلسات الأخرى). بلا أي رمز خام:
 * المتصفح مختصر وبصمة IP مقنّعة — كما يفرض تصميم القناة.
 */

interface OwnerSessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  expired: boolean;
  userAgent: string | null;
  ipPrefix: string | null;
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });
}

function ago(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `قبل ${mins} دقيقة`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `قبل ${hrs} ساعة`;
  return `قبل ${Math.floor(hrs / 24)} يوم`;
}

function deviceLabel(ua: string | null): string {
  if (!ua) return "جهاز غير معروف";
  if (ua.includes("Bun/")) return "عميل خادمي (CLI/سكربت)";
  if (/iPhone|iPad|iPod/.test(ua)) return "آيفون / آيباد";
  if (/Android/.test(ua)) return "جهاز أندرويد";
  if (/Windows/.test(ua)) return "ويندوز";
  if (/Mac OS/.test(ua)) return "ماك";
  if (/Linux/.test(ua)) return "لينكس";
  return "متصفح";
}

export function OwnerSessions({ currentSessionId, onChanged }: { currentSessionId?: string; onChanged?: () => void }) {
  const [sessions, setSessions] = useState<OwnerSessionRow[] | null>(null);
  const [current, setCurrent] = useState<string | undefined>(currentSessionId);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/sessions", { cache: "no-store", signal });
      if (signal?.aborted) return;
      if (!res.ok) {
        setError(res.status === 401 ? "الجلسة غير صالحة — أعد الدخول عبر البوابة" : "تعذر جلب الجلسات");
        setSessions(null);
        return;
      }
      const data = (await res.json()) as { sessions?: OwnerSessionRow[]; currentSessionId?: string };
      if (signal?.aborted) return;
      setSessions(data.sessions ?? []);
      if (data.currentSessionId) setCurrent(data.currentSessionId);
    } catch {
      if (!signal?.aborted) setError("تعذر الاتصال بالخادم — أعد المحاولة");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function revoke(payload: Record<string, unknown>, busyKey: string) {
    setBusy(busyKey);
    setMsg(null);
    try {
      const res = await fetch("/api/owner/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string; revoked?: number } | null;
      if (res.ok && data?.ok) {
        setMsg(data.message ?? "تم الإبطال");
        onChanged?.();
        await load();
      } else {
        setMsg(data?.error ?? "تعذر الإبطال");
      }
    } catch {
      setMsg("تعذر الاتصال — أعد المحاولة");
    } finally {
      setBusy(null);
    }
  }

  function revokeOthers() {
    const others = (sessions ?? []).filter((s) => !s.revokedAt && !s.expired && s.id !== current);
    if (others.length === 0) {
      setMsg("لا توجد جلسات أخرى نشطة");
      return;
    }
    if (window.confirm(`إبطال ${others.length} جلسة نشطة أخرى؟ ستبقى جلستك الحالية فقط.`)) {
      void revoke({ others: true }, "others");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10" role="status" aria-label="جارٍ التحميل">
        <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-center" dir="rtl">
        <AlertTriangle className="mx-auto size-6 text-red-400" aria-hidden />
        <p className="mt-2 text-sm font-bold text-red-300">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 inline-flex h-10 items-center gap-2 rounded-xl border border-primary/50 bg-primary/15 px-4 text-xs font-extrabold text-primary hover:bg-primary/25"
        >
          <RefreshCw className="size-4" aria-hidden />
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const activeCount = (sessions ?? []).filter((s) => !s.revokedAt && !s.expired).length;

  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-muted-foreground">
          {activeCount > 0 ? `${activeCount} جلسة نشطة الآن` : "لا جلسات نشطة"}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 text-xs font-extrabold text-primary hover:bg-primary/20"
          >
            <RefreshCw className="size-3.5" aria-hidden />
            تحديث
          </button>
          <button
            type="button"
            onClick={revokeOthers}
            disabled={busy !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-extrabold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
          >
            <LogOut className="size-3.5" aria-hidden />
            إبطال الجلسات الأخرى
          </button>
        </div>
      </div>

      {msg && (
        <p role="status" className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary">
          {msg}
        </p>
      )}

      <ul className="space-y-2.5">
        {(sessions ?? []).map((s) => {
          const isCurrent = s.id === current;
          const active = !s.revokedAt && !s.expired;
          return (
            <li key={s.id} className="rounded-2xl border border-primary/20 bg-card/50 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MonitorSmartphone className="size-4 text-primary/70" aria-hidden />
                    <span className="text-sm font-black text-foreground">{deviceLabel(s.userAgent)}</span>
                    {isCurrent && (
                      <span className="rounded-lg border border-primary/50 bg-primary/15 px-2 py-0.5 text-[10px] font-black text-primary">
                        هذه الجلسة الحالية
                      </span>
                    )}
                    {active && !isCurrent && (
                      <span className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                        نشطة
                      </span>
                    )}
                    {s.revokedAt && (
                      <span className="rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[10px] font-black text-red-300">
                        ملغاة
                      </span>
                    )}
                    {!s.revokedAt && s.expired && (
                      <span className="rounded-lg border border-muted/40 bg-muted/10 px-2 py-0.5 text-[10px] font-black text-muted-foreground">
                        منتهية
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    أُنشئت {fmtTime(s.createdAt)} — آخر نشاط {ago(s.lastSeenAt)}
                    {s.ipPrefix && <span className="ms-2 font-mono">IP: {s.ipPrefix}…</span>}
                  </p>
                </div>
                {active && !isCurrent && (
                  <button
                    type="button"
                    onClick={() => void revoke({ sessionId: s.id }, s.id)}
                    disabled={busy !== null}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-xs font-extrabold text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                  >
                    {busy === s.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <LogOut className="size-3.5" aria-hidden />}
                    إبطال
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
