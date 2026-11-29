"use client";

/**
 * الرئيسية — GHOST PROTOCOL: مركز القيادة السيبرانية (شبح هندسي أبيض +
 * رادار 360° + شبكة إلكترونية + مسح ضوئي)، واجهة طرفية DERAAK OS
 * بأوامر محلية آمنة (help/status/clear/version) مربوطة بالبيانات الحقيقية
 * فقط، وشبكة وحدات سيبرانية تنقل إلى الأقسام الفعلية كلها.
 *
 * كل البيانات حقيقية من واجهات المنصة نفسها (/api/stats و/api/reports) —
 * لا أرقام ملفقة ولا وعود حماية غير مؤكدة، والطرفية عرض محلي لا ينفذ أي
 * شيء على الخادم. التنقل عبر آلية الهاش القائمة: بطاقات المراحل تحمل
 * أغراضها (chat/analyze/draft/track) وبطاقات الإحصاءات تُبرز فئتها وصفوف
 * البلاغات تفتح بلاغها بالمعرّف — كما في إصلاح التنقل المعتمد.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import {
  AlertOctagon,
  ArrowLeft,
  BookOpen,
  BrainCircuit,
  ChevronLeft,
  ClipboardList,
  Crosshair,
  FileSearch,
  FolderLock,
  Info,
  Link2,
  Megaphone,
  MessageSquareText,
  Phone,
  Radar,
  ScanSearch,
  ShieldAlert,
  Siren,
  TerminalSquare,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useShell } from "@/components/shell/shell-context";
import { useOnline } from "@/components/shell/use-online";
import { APP_VERSION } from "@/components/shell/nav-config";
import { ModernHome } from "./modern-home";
import { HELP_STAGES } from "@/components/assistant/assistant-section";
import { VERDICT_META } from "@/lib/constants";

interface StatsData {
  totalChecks: number;
  reportsTotal: number;
  verdictCounts: Record<string, number>;
}

interface ReportItem {
  id: string;
  kind: string;
  value: string;
  category: string;
  severity: string;
  createdAt: string;
}

const KIND_ICONS = { url: Link2, phone: Phone, message: MessageSquareText } as const;

/** حلقة تركيز موحدة لكل بطاقات الرئيسية القابلة للنقر والتركيز بلوحة المفاتيح */
const CARD_FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] focus-visible:rounded-2xl";

/**
 * فتح بطاقات المراحل الأربع — التنقل عبر آلية الهاش الموجودة (رجوع المتصفح
 * والروابط العميقة يعملان كما هما)، والنية تُبث لقسم المساعد قبل التنقل:
 * chat: السؤال الحالي أو الأول في جلسة جديدة · analyze: التقييم أو أول سؤال
 * ناقص · draft: المسودة الجاهزة أو استكمال المعلومات — الإرسال بيد زر صريح.
 */
function openStage(stage: 0 | 1 | 2 | 3): void {
  if (stage === 3) {
    window.location.hash = "#track"; // نفس وجهة زر «متابعة بلاغ»
    return;
  }
  const intents = ["chat", "analyze", "draft"] as const;
  window.dispatchEvent(
    new CustomEvent("deraak:assistant-focus", { detail: { intent: intents[stage] } })
  );
  window.location.hash = "#help";
}

/** بطاقة إحصائية: فتح مركز العمليات مع إبراز الفئة المطلوبة (بما فيها الإجمالي) */
function openStat(cat: "total" | "safe" | "suspicious" | "dangerous"): void {
  window.dispatchEvent(new CustomEvent("deraak:stats-highlight", { detail: { cat } }));
  window.location.hash = "#stats";
}

/** صف بلاغ مجتمعي: فتح البلاغ بالمعرّف داخل قسم البلاغات وتوسيعه — إجراء داخلي */
function openReport(id: string): void {
  window.dispatchEvent(new CustomEvent("deraak:report-open", { detail: { id } }));
  window.location.hash = "#reports";
}

/** الوحدات السيبرانية — أسماء تصميمية فقط، كل وحدة تنقل إلى قسم فعلي قائم */
const GHOST_MODULES: Array<{
  unit: string;
  en: string;
  ar: string;
  desc: string;
  icon: typeof Crosshair;
  view:
    | "check"
    | "ai"
    | "stats"
    | "reports"
    | "vault"
    | "blackmail"
    | "social-verify"
    | "tips"
    | "advanced"
    | "track";
}> = [
  { unit: "M-01", en: "URL INTELLIGENCE", ar: "استخبارات الروابط", desc: "فحص الروابط والأرقام والرسائل المشبوهة فوراً", icon: Crosshair, view: "check" },
  { unit: "M-02", en: "DERAAK AI", ar: "المساعد الذكي", desc: "المساعد الذكي وكاشف التهديدات ومحلل الابتزاز", icon: BrainCircuit, view: "ai" },
  { unit: "M-03", en: "THREAT RADAR", ar: "رادار التهديدات", desc: "مركز العمليات: إحصاءات الفحص والتهديدات المرصودة", icon: Radar, view: "stats" },
  { unit: "M-04", en: "SECURITY REPORTS", ar: "تقارير أمنية", desc: "بلاغات المجتمع وتحذيرات الفخاخ الموثقة", icon: Megaphone, view: "reports" },
  { unit: "M-05", en: "EVIDENCE VAULT", ar: "خزانة الأدلة", desc: "حفظ الأدلة بمفتاح جهازك وحدك — تشفير محلي", icon: FolderLock, view: "vault" },
  { unit: "M-06", en: "BLACKMAIL RESPONSE", ar: "الاستجابة للابتزاز", desc: "المساعد المحادثي والنموذج السري ومتابعة البلاغ", icon: ShieldAlert, view: "blackmail" },
  { unit: "M-07", en: "ACCOUNT VERIFY", ar: "التحقق من الحسابات", desc: "هل الحساب رسمي أم منتحل؟ فحص فوري", icon: FileSearch, view: "social-verify" },
  { unit: "M-08", en: "AWARENESS DATABASE", ar: "قاعدة التوعية", desc: "قواعد ذهبية وأخبار الاحتيال المحدّثة", icon: BookOpen, view: "tips" },
  { unit: "M-09", en: "ADVANCED SCAN", ar: "الفحص الشامل", desc: "فحص متقدم متعدد الطبقات للروابط والملفات", icon: ScanSearch, view: "advanced" },
  { unit: "M-10", en: "INCIDENT TRACKING", ar: "تتبع الحوادث", desc: "متابعة بلاغك بالرقم المرجعي ورمز التتبع", icon: ClipboardList, view: "track" },
];

/* ===== الطرفية — DERAAK OS: عرض محلي آمن بلا أي تنفيذ فعلي ===== */

type TermKind = "boot" | "cmd" | "ok" | "info" | "err";
interface TermLine {
  text: string;
  kind: TermKind;
}

const BOOT_LINES: TermLine[] = [
  { text: "DERAAK OS", kind: "boot" },
  { text: "> Initializing interface...", kind: "boot" },
  { text: "> Loading security modules...", kind: "boot" },
  { text: "> Checking system status...", kind: "boot" },
];

const TERM_HELP: TermLine[] = [
  { text: "الأوامر المتاحة:", kind: "info" },
  { text: "  help     عرض هذه القائمة", kind: "ok" },
  { text: "  status   حالة النظام الفعلية (الاتصال، الإصدار، الفحوصات، البلاغات)", kind: "ok" },
  { text: "  version  إصدار الواجهة المعروضة", kind: "ok" },
  { text: "  clear    تفريغ الشاشة", kind: "ok" },
];

function GhostTerminal({
  stats,
  statsLoading,
  online,
}: {
  stats?: StatsData;
  statsLoading: boolean;
  online: boolean;
}) {
  const [lines, setLines] = useState<TermLine[]>([]);
  const [input, setInput] = useState("");
  const [booted, setBooted] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // تسلسل الإقلاع — فوري كلياً مع تقليل الحركة
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      // بلا حركة: سطور الإقلاع تُطبع دفعة واحدة — خارج المزامنة إرضاءً لقاعدة اللينت
      const t = window.setTimeout(() => {
        setLines(BOOT_LINES);
        setBooted(true);
      }, 0);
      return () => window.clearTimeout(t);
    }
    const timers: number[] = [];
    BOOT_LINES.forEach((l, i) => {
      timers.push(
        window.setTimeout(() => {
          setLines((prev) => [...prev, l]);
          if (i === BOOT_LINES.length - 1) setBooted(true);
        }, 350 * (i + 1))
      );
    });
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  // التمرير داخل الطرفية حصراً — لا يزاحم تمرير الصفحة
  useEffect(() => {
    const box = bodyRef.current;
    if (!box) return;
    box.scrollTo({ top: box.scrollHeight });
  }, [lines]);

  /** أوامر محلية معلوماتية فقط — تقرأ بيانات حقيقية ولا تنفذ أي شيء */
  function runCommand(raw: string) {
    const cmd = raw.trim().toLowerCase();
    const echo: TermLine = { text: `root@deraak:~$ ${raw}`, kind: "cmd" };
    if (!cmd) return;
    if (cmd === "help") {
      setLines((prev) => [...prev, echo, ...TERM_HELP]);
      return;
    }
    if (cmd === "clear") {
      setLines(BOOT_LINES);
      return;
    }
    if (cmd === "version") {
      setLines((prev) => [
        ...prev,
        echo,
        { text: `DERAAK ${APP_VERSION} — واجهة العرض الحالية`, kind: "ok" },
      ]);
      return;
    }
    if (cmd === "status") {
      setLines((prev) => [
        ...prev,
        echo,
        { text: `  network   : ${online ? "متصل" : "مقطوع"}`, kind: online ? "ok" : "err" },
        { text: `  build     : ${APP_VERSION}`, kind: "ok" },
        {
          text: `  checks    : ${statsLoading ? "يقيس…" : `${(stats?.totalChecks ?? 0).toLocaleString("ar-EG")} فحص مسجل`}`,
          kind: "info",
        },
        {
          text: `  reports   : ${statsLoading ? "يقيس…" : `${(stats?.reportsTotal ?? 0).toLocaleString("ar-EG")} بلاغ مجتمعي`}`,
          kind: "info",
        },
        { text: "  طبيعة النظام: واجهة عرض محلية — لا تنفيذ على الخادم", kind: "info" },
      ]);
      return;
    }
    setLines((prev) => [
      ...prev,
      echo,
      { text: `أمر غير معروف: ${cmd} — اكتب help لعرض الأوامر المتاحة`, kind: "err" },
    ]);
  }

  const KIND_CLASS: Record<TermKind, string> = {
    boot: "text-muted-foreground",
    cmd: "text-foreground",
    ok: "text-slate-300",
    info: "text-muted-foreground",
    err: "text-red-300",
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-[#0B1629]/85 shadow-[0_18px_50px_-24px_rgb(0_0_0/62%)]">
      {/* شريط العنوان — نقاط النافذة الثلاث + الاسم */}
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5" dir="ltr">
        <span className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-red-400/70" />
          <span className="size-2.5 rounded-full bg-amber-400/70" />
          <span className="size-2.5 rounded-full bg-emerald-400/70" />
        </span>
        <span className="font-mono text-[10px] font-bold tracking-[0.25em] text-muted-foreground">
          DERAAK OS — TERMINAL
        </span>
        <span className="size-2.5" aria-hidden />
      </div>

      {/* الجسم — سجل الأسطر + الإدخال */}
      <div
        ref={bodyRef}
        className="custom-scrollbar h-44 overflow-y-auto px-4 py-3 font-mono text-[12px] leading-relaxed"
        dir="ltr"
        aria-live="polite"
        aria-label="طرفية عرض محلية — أوامر معلوماتية فقط"
      >
        {lines.map((l, i) => (
          <p key={i} className={`whitespace-pre-wrap ${KIND_CLASS[l.kind]}`}>{l.text}</p>
        ))}
        {booted && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runCommand(input);
              setInput("");
            }}
            className="mt-1 flex items-center gap-2"
          >
            <span className="shrink-0 font-mono font-bold text-foreground" aria-hidden>
              root@deraak:~$
            </span>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-label="إدخال أوامر الطرفية المحلية — help أو status أو version أو clear"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 border-none bg-transparent font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground/50"
              placeholder="اكتب help ثم Enter"
            />
            <span className="terminal-caret shrink-0 font-mono text-foreground" aria-hidden>
              ▊
            </span>
          </form>
        )}
      </div>
      <p className="border-t border-border px-4 py-2 text-[10px] leading-relaxed text-muted-foreground">
        طرفية عرض محلية بأوامر معلوماتية فقط — لا تنفذ أي أمر على الخادم، وstatus يقرأ أرقام المنصة الحقيقية.
      </p>
    </div>
  );
}

export function DashboardView() {
  const { navigate } = useShell();
  const online = useOnline();

  // نفس مفتاح استعلام مركز العمليات — جلب واحد يخدم القسمين
  const { data: stats, isLoading: statsLoading, isError: statsError } = useQuery<StatsData>({
    queryKey: ["stats"],
    queryFn: async () => {
      const res = await fetch("/api/stats");
      if (!res.ok) throw new Error("تعذر جلب الإحصائيات");
      return res.json();
    },
  });

  const { data: latest, isLoading: latestLoading } = useQuery<{ reports: ReportItem[] }>({
    queryKey: ["home-latest-reports"],
    queryFn: async () => {
      const res = await fetch("/api/reports?limit=5");
      if (!res.ok) throw new Error("تعذر جلب البلاغات");
      return res.json();
    },
  });

  const liveStats = [
    { icon: Crosshair, label: "فحوصات", value: stats?.totalChecks, cat: "total" as const },
    { icon: Siren, label: "آمنة", value: stats?.verdictCounts.safe, cat: "safe" as const },
    { icon: AlertOctagon, label: "مشبوهة", value: stats?.verdictCounts.suspicious, cat: "suspicious" as const },
    { icon: AlertOctagon, label: "خطرة", value: stats?.verdictCounts.dangerous, cat: "dangerous" as const },
  ];

  const statColor = (label: string) =>
    label === "آمنة"
      ? "text-emerald-400"
      : label === "مشبوهة"
        ? "text-amber-400"
        : label === "خطرة"
          ? "text-red-400"
          : "text-foreground";

  const modules = useMemo(() => GHOST_MODULES, []);

  return (
    <div className="mx-auto w-full max-w-[1220px] px-3 sm:px-5">
      <ModernHome />
      {/* ===== إشعار المنصة التجريبية — صادق وغير مخيف ===== */}
      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/35 bg-amber-400/8 px-4 py-3" role="note">
        <Info className="mt-0.5 size-4 shrink-0 text-amber-400" aria-hidden />
        <p className="text-[11px] leading-relaxed text-amber-200/90">
          <span className="font-black">منصة تجريبية (Pilot):</span> DERAAK ليست خدمة طوارئ رسمية ولا جهة إنفاذ قانون،
          ولا يوجد تعاون رسمي معقود بعد مع أي جهة أمنية. في وجود خطر مباشر على حياتك تواصل فوراً مع جهات الطوارئ المحلية.
        </p>
      </div>

      <details className="d27-extras">
        <summary>الإحصائيات ومركز العمليات والخدمات الإضافية</summary>
      {/* ===== الطرفية — DERAAK OS ===== */}
      <section aria-label="طرفية النظام" className="mt-5">
        <GhostTerminal stats={stats} statsLoading={statsLoading} online={online} />
      </section>

      {/* ===== الوحدات السيبرانية — كلها أقسام فعلية قائمة ===== */}
      <section aria-labelledby="modules-title" className="mt-6">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 id="modules-title" className="text-base font-black text-foreground">
            الوحدات السيبرانية
          </h2>
          <span className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground" dir="ltr">
            CYBER MODULES — {modules.length} UNITS
          </span>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {modules.map((m, i) => (
            <li key={m.unit} className="ghost-module" style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}>
              <button
                type="button"
                onClick={() => navigate(m.view)}
                aria-label={`${m.ar} — ${m.desc}`}
                className={`group relative flex h-full w-full flex-col gap-2 rounded-2xl border border-border bg-card/60 p-3.5 text-start transition-all duration-300 hover:border-white/45 hover:bg-white/6 active:scale-[0.985] ${CARD_FOCUS}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/6 transition-colors duration-300 group-hover:border-white/40">
                    <m.icon className="size-4.5 text-foreground" aria-hidden />
                  </span>
                  <span className="font-mono text-[9px] font-bold tracking-widest text-muted-foreground/70" dir="ltr">
                    {m.unit}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-extrabold leading-snug text-foreground">{m.ar}</span>
                  <span className="mt-0.5 block font-mono text-[8.5px] font-bold uppercase tracking-[0.14em] text-muted-foreground" dir="ltr">
                    {m.en}
                  </span>
                </span>
                <span className="text-[10px] leading-relaxed text-muted-foreground">{m.desc}</span>
                <ChevronLeft
                  aria-hidden
                  className="absolute bottom-3 end-3 size-3.5 text-muted-foreground opacity-0 transition-all duration-300 group-hover:opacity-100"
                />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* ===== بروتوكول الاستجابة — أربع مراحل ببطاقات هدف واحد ===== */}
      <section aria-labelledby="stages-title" className="mt-6">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 id="stages-title" className="text-base font-black text-foreground">
            بروتوكول الاستجابة
          </h2>
          <span className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground" dir="ltr">
            RESPONSE PROTOCOL — 4 STEPS
          </span>
        </div>
        <ol className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {HELP_STAGES.map((s, i) => (
            <li key={s.title} className="relative">
              <button
                type="button"
                onClick={() => openStage(i as 0 | 1 | 2 | 3)}
                aria-label={`${s.title} — ${s.desc}`}
                className={`relative flex h-full w-full flex-col gap-2 rounded-2xl border border-border bg-card/50 p-3.5 text-start transition-all duration-300 hover:border-white/45 hover:bg-white/6 active:scale-[0.985] ${CARD_FOCUS}`}
              >
                <span className="absolute end-2.5 top-2 font-mono text-[10px] font-black text-muted-foreground/50" aria-hidden>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="flex size-8 items-center justify-center rounded-lg border border-white/20 bg-white/6">
                  <s.icon className="size-4 text-foreground" aria-hidden />
                </span>
                <span className="text-[12px] font-black leading-snug text-foreground">{s.title}</span>
                <span className="text-[10px] leading-relaxed text-muted-foreground">{s.desc}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      {/* ===== شريط HUD الإحصائي — بيانات حقيقية حتى عند الصفر ===== */}
      <section aria-label="إحصاءات النظام الحية" className="mt-6">
        <div className="grid grid-cols-4 divide-x divide-x-reverse divide-border overflow-hidden rounded-2xl border border-border bg-card/60">
          {liveStats.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => openStat(c.cat)}
              aria-label={`${c.label} — افتح مركز العمليات مع إبراز هذه الفئة`}
              className={`flex flex-1 flex-col items-center justify-center gap-1 py-3.5 transition-colors hover:bg-white/6 ${CARD_FOCUS}`}
            >
              <c.icon className={`size-4 ${statColor(c.label)}`} aria-hidden />
              {statsError ? (
                <span className="text-xs text-muted-foreground">غير متاح</span>
              ) : statsLoading || c.value === undefined ? (
                <Skeleton className="h-4.5 w-9 rounded bg-muted/50" />
              ) : (
                <span className="font-mono text-sm font-black tabular-nums text-foreground" dir="ltr">
                  {(c.value ?? 0).toLocaleString("ar-EG")}
                </span>
              )}
              <span className="text-[10px] font-bold text-muted-foreground">{c.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ===== آخر البلاغات المجتمعية — فتح بالمعرّف داخل القسم ===== */}
      <section aria-labelledby="latest-title" className="mt-6 pb-8">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="latest-title" className="text-base font-black text-foreground">
            آخر البلاغات المجتمعية
          </h2>
          <button
            type="button"
            onClick={() => navigate("reports")}
            className="flex shrink-0 items-center gap-1 text-xs font-extrabold text-slate-300 transition-colors hover:text-foreground"
          >
            عرض الكل
            <ArrowLeft className="size-3.5" aria-hidden />
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-card/50">
          {latestLoading ? (
            <div className="space-y-0">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="border-b border-border/60 px-4 py-3.5 last:border-0">
                  <Skeleton className="h-4 w-2/3 rounded bg-muted/50" />
                </div>
              ))}
            </div>
          ) : !latest || latest.reports.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              لا توجد بلاغات بعد — كن أول المبلّغين وحمي من يأتي بعدك
            </p>
          ) : (
            <ul>
              {latest.reports.map((r, i) => {
                const KindIcon = KIND_ICONS[r.kind as keyof typeof KIND_ICONS] ?? Link2;
                const sev = r.severity === "dangerous" ? VERDICT_META.dangerous : VERDICT_META.suspicious;
                return (
                  <li key={r.id} className={i > 0 ? "border-t border-border/60" : ""}>
                    <button
                      type="button"
                      onClick={() => openReport(r.id)}
                      aria-label={`فتح البلاغ: ${r.value}`}
                      className={`flex w-full items-center gap-2.5 px-4 py-3 text-start transition-colors hover:bg-white/6 ${CARD_FOCUS}`}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/8 text-foreground">
                        <KindIcon className="size-4" aria-hidden />
                      </span>
                      {/* العنوان المُبلَّغ عنه يبقى نصاً — الفتح إجراء داخلي لا رابط خارجي */}
                      <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-bold text-foreground" title={r.value}>
                        {r.value}
                      </span>
                      <span className={`hidden shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold sm:inline ${sev.className}`}>
                        {r.category}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true, locale: ar })}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* متابعة بلاغ — نفس وجهة الزر المعتاد (#track) */}
        <button
          type="button"
          onClick={() => openStage(3)}
          className={`mt-3 flex w-full items-center justify-center gap-2.5 rounded-2xl border border-border bg-card/50 px-6 py-4 text-sm font-black text-foreground transition-all hover:border-white/45 hover:bg-white/6 ${CARD_FOCUS}`}
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-white/8 ring-1 ring-white/25">
            <TerminalSquare className="size-5 text-foreground" aria-hidden />
          </span>
          متابعة بلاغ — بالرقم المرجعي ورمز التتبع
        </button>
      </section>
      </details>
    </div>
  );
}
