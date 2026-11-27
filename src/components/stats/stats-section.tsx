"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ar } from "date-fns/locale";
import {
  AlertOctagon,
  BarChart3,
  RefreshCw,
  SearchCheck,
  ShieldCheck,
  Siren,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { KIND_LABELS, VERDICT_META } from "@/lib/constants";

interface StatsData {
  totalChecks: number;
  reportsTotal: number;
  verdictCounts: Record<string, number>;
  kindCounts: Record<string, number>;
  topCategories: Array<{ category: string; count: number }>;
  daily: Array<{ date: string; safe: number; suspicious: number; dangerous: number }>;
}

const VERDICT_ORDER = ["safe", "suspicious", "dangerous"] as const;

/** صف رقم واحد في القائمة العمودية — بلا بطاقات، فاصل شعري فقط · v3.6.1: قابل للإبراز من بطاقات الرئيسية */
function StatRow({
  icon: Icon,
  label,
  value,
  color,
  rowKey,
  highlighted,
}: {
  icon: typeof SearchCheck;
  label: string;
  value: number;
  color: string;
  rowKey: "total" | "safe" | "suspicious" | "dangerous";
  highlighted: boolean;
}) {
  return (
    <div
      id={`stat-row-${rowKey}`}
      className={`flex items-center gap-3.5 rounded-xl px-2 py-3.5 transition-all duration-300 ${
        highlighted
          ? "bg-primary/12 ring-2 ring-[var(--primary)]/70 ring-inset"
          : ""
      }`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">
        <Icon className={`size-5 ${color}`} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-bold text-muted-foreground">{label}</span>
      <span className="shrink-0 text-2xl font-extrabold tabular-nums text-foreground">
        {value.toLocaleString("ar-EG")}
      </span>
    </div>
  );
}

/** قسم رسم بياني — عنوان ذهبي + الرسم، بلا صندوق */
function ChartBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="gold-hairline pt-4 pb-2">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-foreground">
        <BarChart3 className="size-4 text-primary" aria-hidden />
        {title}
      </h3>
      {children}
    </section>
  );
}

type StatCat = "total" | "safe" | "suspicious" | "dangerous";

export function StatsSection() {
  // v3.6.1 — إبراز فئة قادمة من بطاقات الإحصاءات في الرئيسية (بما فيها الإجمالي)؛
  // يُنقى تلقائياً بعد ثوانٍ كي لا يبقى توهجاً عالقاً. البيانات تُعرض حتى عند صفر.
  const [highlight, setHighlight] = useState<StatCat | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const t1 = window.setTimeout(() => {
      document
        .getElementById(`stat-row-${highlight}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 160);
    const t2 = window.setTimeout(() => setHighlight(null), 8000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [highlight]);
  useEffect(() => {
    function onStatsHighlight(e: Event) {
      const cat = (e as CustomEvent<{ cat?: StatCat }>).detail?.cat;
      if (cat === "total" || cat === "safe" || cat === "suspicious" || cat === "dangerous") {
        setHighlight(cat);
      }
    }
    window.addEventListener("deraak:stats-highlight", onStatsHighlight);
    return () => window.removeEventListener("deraak:stats-highlight", onStatsHighlight);
  }, []);

  const { data, isLoading, isError, refetch } = useQuery<StatsData>({
    queryKey: ["stats"],
    queryFn: async () => {
      const res = await fetch("/api/stats");
      if (!res.ok) throw new Error("تعذر جلب الإحصائيات");
      return res.json();
    },
    refetchInterval: 30_000,
  });

  const header = (
    <div className="mb-6 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/12 shadow-[0_0_30px_-10px] shadow-primary/50 ring-1 ring-primary/30">
        <BarChart3 className="size-6 text-primary" aria-hidden />
      </span>
      <h2 className="text-2xl font-extrabold text-foreground sm:text-3xl">مركز العمليات</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        نافذة حية على نشاط الفحص والتهديدات المرصودة في «درعك»
      </p>
    </div>
  );

  if (isError) {
    return (
      <section id="stats" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
        {header}
        <div className="mx-auto max-w-md rounded-xl border border-amber-500/30 bg-card/80 p-6 text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10">
            <AlertOctagon className="size-7 text-amber-400" aria-hidden />
          </div>
          <p className="mt-3 font-bold text-foreground">تعذر تحميل الإحصائيات</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            قد يكون الاتصال بالخادم متقطعاً — بقية أقسام التطبيق تعمل بشكل طبيعي.
          </p>
          <Button onClick={() => refetch()} variant="outline" className="mt-4 gap-2">
            <RefreshCw className="size-4" aria-hidden />
            إعادة المحاولة
          </Button>
        </div>
      </section>
    );
  }

  if (isLoading || !data) {
    return (
      <section id="stats" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
        {header}
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-xl bg-muted/50" />
          ))}
        </div>
        <div className="mt-6 space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-xl bg-muted/50" />
          ))}
        </div>
      </section>
    );
  }

  const pieData = VERDICT_ORDER.map((v) => ({
    name: VERDICT_META[v].label,
    value: data.verdictCounts[v] ?? 0,
    color: VERDICT_META[v].hex,
  })).filter((d) => d.value > 0);

  const kindData = (["url", "phone", "message"] as const).map((k) => ({
    name: KIND_LABELS[k],
    count: data.kindCounts[k] ?? 0,
  }));

  const dailyData = data.daily.map((d) => {
    // v3.6.1 — التاريخ نصي بمفتاح عدني: نحلله بأجزائه لا بـUTC كي لا تنزلق التسمية يوماً
    const [y, m, day] = d.date.split("-").map(Number);
    return { ...d, day: format(new Date(y, m - 1, day), "d MMMM", { locale: ar }) };
  });

  const dangerous = data.verdictCounts.dangerous ?? 0;
  const suspicious = data.verdictCounts.suspicious ?? 0;

  const rows = [
    { icon: SearchCheck, label: "إجمالي الفحوصات", value: data.totalChecks, color: "text-primary", rowKey: "total" as const },
    { icon: ShieldCheck, label: "نتائج آمنة نسبياً", value: data.verdictCounts.safe ?? 0, color: "text-emerald-400", rowKey: "safe" as const },
    { icon: AlertOctagon, label: "حالات مشبوهة", value: suspicious, color: "text-amber-400", rowKey: "suspicious" as const },
    { icon: Siren, label: "تهديدات خطرة", value: dangerous, color: "text-red-400", rowKey: "dangerous" as const },
  ];

  return (
    <section id="stats" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
      {header}

      {/* قائمة الأرقام العمودية — فواصل شعرية لا بطاقات */}
      <div className="rounded-2xl border border-border/70 bg-card/60 px-4 sm:px-5">
        {rows.map((r, i) => (
          <div key={r.label} className={i > 0 ? "border-t border-border/50" : ""}>
            <StatRow icon={r.icon} label={r.label} value={r.value} color={r.color} rowKey={r.rowKey} highlighted={highlight === r.rowKey} />
          </div>
        ))}
      </div>

      {/* الرسوم البيانية — مكدسة عمودياً بعرض كامل */}
      <div className="mt-2">
        <ChartBlock title="توزيع نتائج الفحص">
          <div className="h-56" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name"
                  innerRadius={45} outerRadius={75} paddingAngle={3} strokeWidth={0}>
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </ChartBlock>

        <ChartBlock title="الفحوصات حسب النوع">
          <div className="h-56" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={kindData} barSize={40}>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(1 0 0 / 8%)" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#9299a6" }} />
                <YAxis tick={{ fontSize: 12, fill: "#9299a6" }} allowDecimals={false} />
                <Tooltip cursor={{ fill: "oklch(1 0 0 / 4%)" }} />
                <Bar dataKey="count" name="عدد الفحوصات" fill="#36b37e" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartBlock>

        <ChartBlock title="أبرز أنواع الاحتيال المبلّغ عنها">
          <div className="h-56" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.topCategories.map((c) => ({ name: c.category, count: c.count }))}
                layout="vertical"
                barSize={16}
                margin={{ left: 8, right: 12 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(1 0 0 / 8%)" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: "#9299a6" }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" width={110}
                  tick={{ fontSize: 11, fill: "#9299a6" }} />
                <Tooltip cursor={{ fill: "oklch(1 0 0 / 4%)" }} />
                <Bar dataKey="count" name="عدد البلاغات" fill="#c9a34a" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartBlock>

        <ChartBlock title="نشاط الفحص خلال آخر 7 أيام">
          <div className="h-64" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailyData}>
                <defs>
                  <linearGradient id="gSafe" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#36b37e" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#36b37e" stopOpacity={0.05} />
                  </linearGradient>
                  <linearGradient id="gSus" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#c9a34a" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#c9a34a" stopOpacity={0.05} />
                  </linearGradient>
                  <linearGradient id="gDan" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#e5484d" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#e5484d" stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(1 0 0 / 8%)" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#9299a6" }} />
                <YAxis tick={{ fontSize: 11, fill: "#9299a6" }} allowDecimals={false} />
                <Tooltip />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Area type="monotone" dataKey="safe" name={VERDICT_META.safe.label}
                  stroke="#36b37e" fill="url(#gSafe)" strokeWidth={2} />
                <Area type="monotone" dataKey="suspicious" name={VERDICT_META.suspicious.label}
                  stroke="#c9a34a" fill="url(#gSus)" strokeWidth={2} />
                <Area type="monotone" dataKey="dangerous" name={VERDICT_META.dangerous.label}
                  stroke="#e5484d" fill="url(#gDan)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartBlock>
      </div>
    </section>
  );
}
