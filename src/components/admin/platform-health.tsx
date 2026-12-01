"use client";

/**
 * بطاقة صحة النظام والإحصاءات المجهولة — ضمن قسم الإدارة الإشرافي (admin).
 * منذ v3.3.6: بلا مفتاح في المتصفح — الطلب يُوثَّق بجلسة الحساب الإشرافي
 * (كوكي HttpOnly) ويُرفض خادمياً لغير المشرف. عدّادات فقط + صحة النظام.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useShell } from "@/components/shell/shell-context";
import { getSupervisorAccess, subscribeUnlock } from "@/components/shell/hidden-unlock";
import { Activity, Loader2, RefreshCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

interface PlatformData {
  counts: {
    users: number;
    blackmailTotal: number;
    assistantReports: number;
    formReports: number;
    referralConsents: number;
    communityReports: number;
    checks: number;
    urlScans: number;
    evidenceFiles: number;
    authorityDemo: number;
    authorityReal: number;
  };
  health: { db: string; mode: string; at: string };
}

export function PlatformHealth() {
  const { activeView } = useShell();
  const access = useSyncExternalStore(subscribeUnlock, getSupervisorAccess, getSupervisorAccess);
  return activeView === "admin" && access.canAdmin ? <PlatformHealthData /> : null;
}

function PlatformHealthData() {
  const [data, setData] = useState<PlatformData | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setDenied(false);
    try {
      // الإذن بجلسة الحساب الإشرافي حصراً — لا مفتاح في الترويسات ولا في التخزين
      const res = await fetch("/api/admin/platform", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
      const json = await res.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (res.status === 401) setDenied(true);
        else toast.error(json?.error ?? "تعذر جلب الإحصاءات");
        return;
      }
      setData(json as PlatformData);
    } catch {
      if (!controller.signal.aborted) toast.error("تعذر الاتصال بالخادم");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); requestRef.current?.abort(); };
  }, [load]);

  const cells: Array<{ label: string; value?: number }> = data
    ? [
        { label: "المستخدمون المسجلون", value: data.counts.users },
        { label: "بلاغات الابتزاز", value: data.counts.blackmailTotal },
        { label: "— عبر مساعد درعك", value: data.counts.assistantReports },
        { label: "— عبر النموذج الكلاسيكي", value: data.counts.formReports },
        { label: "موافقات الإحالة المستقبلية", value: data.counts.referralConsents },
        { label: "البلاغات المجتمعية", value: data.counts.communityReports },
        { label: "عمليات الفحص", value: data.counts.checks },
        { label: "فحوص الروابط الشاملة", value: data.counts.urlScans },
        { label: "ملفات الخزانة", value: data.counts.evidenceFiles },
        { label: "حالات الجهة التجريبية", value: data.counts.authorityDemo },
        { label: "إحالات حقيقية مقفلة", value: data.counts.authorityReal },
      ]
    : [];

  return (
    <div className="mx-auto mt-4 w-full max-w-7xl px-4" aria-labelledby="platform-health-title">
      <div className="rounded-2xl border border-primary/25 bg-card/50 p-5 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <h3 id="platform-health-title" className="flex items-center gap-2 text-sm font-black text-foreground">
            <Activity className="size-4.5 text-primary" aria-hidden />
            إدارة المنصة — إحصاءات مجهولة وصحة النظام
          </h3>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCcw className="size-3.5" aria-hidden />}
            تحديث
          </button>
        </div>

        {denied ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert className="size-4 text-amber-400" aria-hidden />
            الوصول بحساب إشرافي (مشرف أو مدير) مع تحقق بخطوتين مفعّل حصراً — سجّل الدخول ثم أعد المحاولة.
          </p>
        ) : data ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {cells.map((c) => (
                <div key={c.label} className="rounded-xl border border-border/60 bg-background/50 p-3 text-center">
                  <p className="text-lg font-black tabular-nums text-foreground" dir="ltr">
                    {c.value?.toLocaleString("ar-EG") ?? "—"}
                  </p>
                  <p className="mt-0.5 text-[10px] font-bold leading-snug text-muted-foreground">{c.label}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
              صحة النظام: قاعدة البيانات <span className="font-black text-emerald-400">{data.health.db === "ok" ? "سليمة" : data.health.db}</span> •
              وضع الإحالات: <span className="font-black text-amber-200">تجريبي — لا جهة رسمية متصلة</span> •
              آخر فحص: <span dir="ltr" className="font-mono">{new Date(data.health.at).toLocaleTimeString("ar-EG")}</span> •
              هذه العدّادات مجهولة بالكامل ولا تعرض أي محتوى بلاغات.
            </p>
          </>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">{loading ? "جارٍ التحميل…" : "لا بيانات بعد."}</p>
        )}
      </div>
    </div>
  );
}
