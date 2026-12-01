"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ScrollText, XCircle } from "lucide-react";

/**
 * سجل تدقيق المالك — v3.4.0: عرض OwnerAuditLog للمالك حصراً مع ترشيح
 * (النوع/النتيجة) وترقيم (تحميل المزيد). بلا أسرار إطلاقاً: بصمة IP مقنّعة
 * وmeta آمنة بالتصميم (بلا كلمات ولا رموز جلسات).
 */

const ACTION_LABELS: Record<string, string> = {
  "owner-setup": "إسناد حساب المالك",
  "owner-login": "دخول ناجح",
  "owner-login-fail": "محاولة دخول فاشلة",
  "owner-logout": "خروج",
  "owner-password-change": "تغيير كلمة المرور",
  "owner-recovery": "استعادة متعمدة",
  "owner-session-revoke": "إبطال جلسة",
  "owner-session-expired": "انتهاء جلسة بالخمول",
};

interface AuditEvent {
  id: string;
  action: string;
  ok: boolean;
  meta: Record<string, unknown>;
  ipPrefix: string | null;
  createdAt: string;
}

const PAGE = 30;

export function OwnerAudit() {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [action, setAction] = useState("");
  const [okFilter, setOkFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = (offset: number): string => {
    const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (action) p.set("action", action);
    if (okFilter) p.set("ok", okFilter);
    return p.toString();
  };

  const load = useCallback(
    async (offset: number, append: boolean, signal?: AbortSignal) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/owner/audit?${query(offset)}`, { cache: "no-store", signal });
        if (signal?.aborted) return;
        if (!res.ok) {
          setError(res.status === 401 ? "الجلسة غير صالحة — أعد الدخول عبر البوابة" : "تعذر جلب السجل");
          if (!append) setEvents(null);
          return;
        }
        const data = (await res.json()) as { events?: AuditEvent[]; total?: number; nextOffset?: number | null };
        if (signal?.aborted) return;
        setEvents((prev) => (append ? [...(prev ?? []), ...(data.events ?? [])] : data.events ?? []));
        setTotal(data.total ?? 0);
        setNextOffset(data.nextOffset ?? null);
      } catch {
        if (!signal?.aborted) setError("تعذر الاتصال بالخادم — أعد المحاولة");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [action, okFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(0, false, controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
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
          onClick={() => void load(0, false)}
          className="mt-3 inline-flex h-10 items-center gap-2 rounded-xl border border-primary/50 bg-primary/15 px-4 text-xs font-extrabold text-primary hover:bg-primary/25"
        >
          <RefreshCw className="size-4" aria-hidden />
          إعادة المحاولة
        </button>
      </div>
    );
  }

  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={action}
          onChange={(e) => setAction(e.target.value)}
          aria-label="ترشيح حسب النوع"
          className="h-9 rounded-xl border border-primary/30 bg-black/40 px-2 text-xs font-bold text-foreground focus:outline-none"
        >
          <option value="">كل الأنواع</option>
          {Object.entries(ACTION_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          value={okFilter}
          onChange={(e) => setOkFilter(e.target.value)}
          aria-label="ترشيح حسب النتيجة"
          className="h-9 rounded-xl border border-primary/30 bg-black/40 px-2 text-xs font-bold text-foreground focus:outline-none"
        >
          <option value="">كل النتائج</option>
          <option value="true">الناجحة</option>
          <option value="false">الفاشلة</option>
        </select>
        <span className="text-[11px] font-bold text-muted-foreground">
          {new Intl.NumberFormat("ar-EG").format(total)} حدثاً موثقاً
        </span>
      </div>

      {(events ?? []).length === 0 ? (
        <p className="rounded-2xl border border-primary/20 bg-card/40 p-6 text-center text-xs font-bold text-muted-foreground">
          لا أحداث مطابقة للترشيح الحالي
        </p>
      ) : (
        <ul className="space-y-2">
          {(events ?? []).map((e) => (
            <li key={e.id} className="rounded-2xl border border-primary/15 bg-card/40 p-3">
              <div className="flex items-start gap-2.5">
                {e.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-label="ناجح" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-red-400" aria-label="فاشل" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-xs font-black ${e.ok ? "text-foreground" : "text-red-300"}`}>
                      {ACTION_LABELS[e.action] ?? e.action}
                    </span>
                    <span className="text-[10px] font-bold text-muted-foreground/70">
                      {new Date(e.createdAt).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                    {e.ipPrefix && <span className="font-mono text-[10px] text-muted-foreground/60">IP: {e.ipPrefix}…</span>}
                  </div>
                  {Object.keys(e.meta).length > 0 && (
                    <p className="mt-1 break-all font-mono text-[10px] leading-relaxed text-muted-foreground/70">
                      {JSON.stringify(e.meta)}
                    </p>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {nextOffset !== null && (
        <button
          type="button"
          onClick={() => void load(nextOffset, true)}
          disabled={loadingMore}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 text-xs font-extrabold text-primary hover:bg-primary/20 disabled:opacity-50"
        >
          {loadingMore ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ScrollText className="size-4" aria-hidden />}
          تحميل المزيد
        </button>
      )}
    </div>
  );
}
