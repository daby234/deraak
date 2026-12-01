"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";

/**
 * بطاقات نظرة عامة للوحة المالك — v3.4.0.
 * كل قيمة من /api/owner/overview (استعلام قاعدة حقيقي مصرّح به).
 * الصدق العرضي: القيمة غير المتاحة (تعثر استعلام) تُعرض «غير متاحة الآن»
 * ولا تُعرض صفراً أبداً — التمييز بين «لا يوجد» و«لا نعرف» إلزامي.
 */

interface Metric {
  key: string;
  label: string;
  value: number | null;
  available: boolean;
}

const GROUPS: Array<{ title: string; match: (k: string) => boolean }> = [
  { title: "بلاغات الابتزاز", match: (k) => k.startsWith("blackmail-") },
  { title: "البلاغات المجتمعية", match: (k) => k.startsWith("threat-") },
  { title: "المستخدمون", match: (k) => k.startsWith("users-") },
  { title: "الأمن والإشراف", match: (k) => !k.startsWith("blackmail-") && !k.startsWith("threat-") && !k.startsWith("users-") },
];

function fmt(n: number): string {
  return new Intl.NumberFormat("ar-EG").format(n);
}

export function OwnerOverview() {
  const [metrics, setMetrics] = useState<Metric[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [at, setAt] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/overview", { cache: "no-store", signal });
      if (signal?.aborted) return;
      if (!res.ok) {
        setError(res.status === 401 ? "الجلسة غير صالحة — أعد الدخول عبر البوابة" : "تعذر جلب النظرة العامة");
        setMetrics(null);
        return;
      }
      const data = (await res.json()) as { metrics?: Metric[]; at?: string };
      if (signal?.aborted) return;
      setMetrics(data.metrics ?? []);
      setAt(data.at ?? null);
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

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status" aria-label="جارٍ التحميل">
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

  return (
    <div dir="rtl" className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-muted-foreground">
          مصدر الأرقام: استعلامات قاعدة حقيقية مصرّح بها — لا تقديرات
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 text-xs font-extrabold text-primary hover:bg-primary/20"
        >
          <RefreshCw className="size-3.5" aria-hidden />
          تحديث
        </button>
      </div>
      {GROUPS.map((g) => {
        const group = (metrics ?? []).filter((m) => g.match(m.key));
        if (group.length === 0) return null;
        return (
          <section key={g.title} aria-label={g.title}>
            <h3 className="gold-text mb-2 text-sm font-black">{g.title}</h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {group.map((m) => (
                <div key={m.key} className="rounded-2xl border border-primary/20 bg-card/50 p-3.5">
                  <p className="text-[11px] font-bold leading-snug text-muted-foreground">{m.label}</p>
                  {m.available ? (
                    <p className="mt-1.5 text-2xl font-black text-foreground" aria-label={`${m.label}: ${m.value}`}>
                      {fmt(m.value ?? 0)}
                    </p>
                  ) : (
                    <p className="mt-1.5 flex items-center gap-1.5 text-sm font-black text-amber-400/90">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                      غير متاحة الآن
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {at && <p className="text-[10px] text-muted-foreground/60">آخر تحديث: {new Date(at).toLocaleString("ar-EG")}</p>}
    </div>
  );
}
