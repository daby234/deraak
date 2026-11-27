"use client";

/**
 * شريط التنقل السفلي الثابت — مواصفة v3.2: خمسة عناصر RTL متساوية:
 * الرئيسية • مركز الابتزاز • تقديم بلاغ (زر ذهبي دائري مركزي مرتفع) • بلاغاتي • المزيد.
 *
 * - خلفية داكنة، إطار ذهبي رفيع، زوايا علوية مستديرة، ويحترم safe-area.
 * - «تقديم بلاغ» تفتح نافذة اختيار بين بلاغ الابتزاز الإلكتروني (المساعد
 *   المحادثي + النموذج الكلاسيكي القائم) وبلاغ عام (رابط/رقم مشبوه) —
 *   دون استبدال أي تدفق قائم.
 * - «بلاغاتي» تفتح لوحة: متابعة بلاغ + إدارة/حذف بلاغاتي + إدارة البلاغات
 *   المجتمعية (نفس آليات رمز التتبع ورمز الحذف وقفل المعالجة الرسمية).
 * - «المزيد» لوحة سفلية RTL تتضمن قسم «الميزات الإضافية» كاملاً (نُقل من
 *   الصفحة الرئيسية إلى هنا) + أقسام سريعة + باقي المشاهد والأدوات (كلها
 *   محفوظة بروابطها القديمة). الوحدات المخفية مستبعدة إطلاقاً — بروتوكول
 *   القفل المزدوج كما هو.
 */

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  BadgeCheck,
  BookOpen,
  BrainCircuit,
  ChevronLeft,
  ClipboardList,
  Crosshair,
  Headset,
  Home,
  LogIn,
  Megaphone,
  SearchCheck,
  Settings,
  ShieldAlert,
  ShieldPlus,
  Sparkles,
  TerminalSquare,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { NAV_EVENT } from "@/lib/ai/handoff";
import { useShell } from "./shell-context";
import { useOnline } from "./use-online";
import { APP_VERSION, navItemForView, type ViewId } from "./nav-config";
import { MySavedReports } from "@/components/reports/mine-panels";

/** المشاهد التي تُضاء عبر عنصر «المزيد» في الشريط */
const MORE_VIEWS: ViewId[] = [
  "tools",
  "tips",
  "settings",
  "reports",
  "check",
  "advanced",
  "social-verify",
  "accounts",
  "ai",
  "stats",
  "vault",
  "help",
];

/**
 * المشاهد الثانوية المحفوظة داخل لوحة «المزيد» — كلها بروابطها القديمة.
 * social-verify وblackmail انتقلا إلى مجموعة «الميزات الإضافية» أعلاها
 * (بطاقات منقولة من الرئيسية) فلا تكرار داخل اللوحة.
 */
const EXTRA_VIEWS: ViewId[] = [
  "help",
  "vault",
  "check",
  "advanced",
  "accounts",
  "ai",
  "stats",
];

/**
 * المدخلات الخمسة للشريط — GHOST PROTOCOL (DOM بهذا الترتيب يعرض RTL من اليمين لليسار):
 * الرئيسية • الفحص • GHOST AI (الزر المركزي المرتفع) • النظام • الإعدادات.
 * «تقديم بلاغ» و«بلاغاتي» نُقلتا إلى صدر لوحة «النظام» — بلا فقدان لأي مسار.
 */
const BAR_ITEMS: Array<{
  key: string;
  label: string;
  icon: LucideIcon;
  kind: "home" | "check" | "ai" | "system" | "settings";
}> = [
  { key: "home", label: "الرئيسية", icon: Home, kind: "home" },
  { key: "check", label: "الفحص", icon: Crosshair, kind: "check" },
  { key: "ai", label: "GHOST AI", icon: BrainCircuit, kind: "ai" },
  { key: "system", label: "النظام", icon: TerminalSquare, kind: "system" },
  { key: "settings", label: "الإعدادات", icon: Settings, kind: "settings" },
];

/**
 * بطاقات «الميزات الإضافية» — نُقلت من الصفحة الرئيسية إلى لوحة «المزيد»
 * بنفس التسميات والأيقونات والأوصاف والوجهات دون أي تغيير في المشاهد.
 */
const FEATURE_CARDS: Array<{
  view: ViewId;
  label: string;
  description: string;
  icon: LucideIcon;
  muted?: boolean;
}> = [
  {
    view: "tools",
    label: "فحص الروابط والأرقام والحسابات",
    description: "فحص سريع، فحص شامل، فاحص الحسابات، CYBER AI، والبلاغات المجتمعية",
    icon: SearchCheck,
  },
  {
    view: "social-verify",
    label: "فاحص الحسابات",
    description: "هل الحساب رسمي أم منتحل؟ الصق الرسالة وافحصها فوراً",
    icon: BadgeCheck,
  },
  {
    view: "blackmail",
    label: "مركز التقديم التقليدي",
    description: "النموذج الكلاسيكي الكامل لمن يفضّله — المساعد المحادثي هو المسار الموصى به",
    icon: ShieldAlert,
    muted: true,
  },
];

/** أقسام سريعة داخل لوحة «المزيد» — وجهات قائمة كما هي */
const MORE_PRIMARY: Array<{ label: string; description: string; icon: LucideIcon; action: ViewId }> = [
  {
    label: "البلاغات العامة",
    description: "أضف بلاغك وتصفّح تحذيرات المجتمع",
    icon: Megaphone,
    action: "reports",
  },
  {
    label: "التوعية الرقمية",
    description: "درعك المعرفي — قواعد ذهبية وأخبار الاحتيال",
    icon: BookOpen,
    action: "tips",
  },
  {
    label: "الإعدادات",
    description: "حسابك وهويتك المجهولة وتفضيلاتك",
    icon: Settings,
    action: "settings",
  },
  {
    label: "الدخول والحساب",
    description: "سجّل أو أنشئ حساباً — لسجل بلاغات يعود إليك من أي جهاز",
    icon: LogIn,
    action: "auth",
  },
];

export function BottomNav() {
  const { activeView, navigate } = useShell();
  const [reportOpen, setReportOpen] = useState(false);
  const [mineOpen, setMineOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const online = useOnline();

  const extras = useMemo(() => EXTRA_VIEWS.map((v) => navItemForView(v)), []);

  const isHome = activeView === "dashboard";
  const isCheck = activeView === "check";
  const isAi = activeView === "ai";
  const isSettings = activeView === "settings";
  const isSystem = MORE_VIEWS.includes(activeView);

  function openView(view: ViewId) {
    setMoreOpen(false);
    setMineOpen(false);
    navigate(view);
  }

  /** بلاغ الابتزاز — المساعد المحادثي والنموذج الكلاسيكي القائمان كما هما */
  function openBlackmailReport() {
    setReportOpen(false);
    window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail: { section: "blackmail", tab: "report" } }));
    toast.message("مركز مكافحة الابتزاز — نموذج البلاغ", {
      description: "بلاغ مجهول بلا اسم ولا رقم هاتف إلزامياً.",
    });
  }

  /** بلاغ عام — تدفق البلاغات المجتمعية القائم كما هو */
  function openPublicReport() {
    setReportOpen(false);
    navigate("reports");
  }

  /** إدارة/حذف البلاغات السرية — تبويب الإدارة في مركز الابتزاز (نفس آليات PIN والقفل) */
  function openMyReportsManage() {
    setMineOpen(false);
    window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail: { section: "blackmail", tab: "manage" } }));
  }

  /** إدارة البلاغات المجتمعية — بطاقة الإدارة في قسم البلاغات العامة */
  function openCommunityManage() {
    setMineOpen(false);
    navigate("reports");
    window.setTimeout(() => {
      window.dispatchEvent(new Event("deraak:reports-manage-open"));
    }, 450);
  }

  function barAction(kind: (typeof BAR_ITEMS)[number]["kind"]) {
    switch (kind) {
      case "home":
        return navigate("dashboard");
      case "check":
        return navigate("check");
      case "ai":
        return navigate("ai");
      case "system":
        return setMoreOpen(true);
      case "settings":
        return navigate("settings");
    }
  }

  return (
    <>
      <nav
        aria-label="التنقل الرئيسي السفلي"
        className="bottom-nav-enter fixed inset-x-0 bottom-0 z-40"
      >
        <div className="mx-auto w-full max-w-xl rounded-t-3xl border-x border-t border-border bg-[#050c1c]/96 shadow-[0_-14px_50px_-18px_rgb(0_0_0/88%)] backdrop-blur-xl">
          <div className="flex items-end px-1.5 pt-1.5 pb-[max(env(safe-area-inset-bottom),0.625rem)]">
            {BAR_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                (item.kind === "home" && isHome) ||
                (item.kind === "check" && isCheck) ||
                (item.kind === "ai" && isAi) ||
                (item.kind === "system" && isSystem) ||
                (item.kind === "settings" && isSettings);

              if (item.kind === "ai") {
                /* الزر المركزي المرتفع — دائري أبيض تكتيكي لدخول GHOST AI */
                return (
                  <div key={item.key} className="relative flex min-w-0 flex-1 justify-center">
                    <button
                      type="button"
                      onClick={() => barAction("ai")}
                      aria-current={active ? "page" : undefined}
                      aria-label="GHOST AI — الذكاء الاصطناعي للحماية"
                      className="group relative flex size-15 translate-y-[-1.05rem] flex-col items-center justify-center gap-0 rounded-full bg-gradient-to-b from-white via-[#dbe6f8] to-[#b9c8e0] text-[#050C1C] shadow-[0_12px_32px_-8px_rgb(154_172_199/60%),inset_0_1px_0_rgb(255_255_255/60%)] ring-2 ring-white/55 outline-none transition-all duration-300 hover:translate-y-[-1.15rem] hover:shadow-[0_16px_38px_-8px_rgb(154_172_199/75%)] focus-visible:ring-4 focus-visible:ring-white/60 active:scale-95"
                    >
                      <BrainCircuit className="size-6" aria-hidden />
                      <span className="text-[9px] font-black leading-tight">GHOST AI</span>
                      <span
                        aria-hidden
                        className="absolute inset-x-3 -bottom-1 h-px bg-gradient-to-r from-transparent via-white/60 to-transparent"
                      />
                    </button>
                  </div>
                );
              }

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => barAction(item.kind)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex min-h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 transition-colors duration-300 outline-none focus-visible:ring-2 focus-visible:ring-white/40",
                    active ? "text-foreground" : "text-muted-foreground/75 hover:text-foreground"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="bottom-nav-indicator"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      aria-hidden
                      className="absolute inset-x-4 top-1 h-[3px] rounded-full bg-white shadow-[0_0_14px_2px_rgb(244_247_255/45%)]"
                    />
                  )}
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-[22px] transition-colors duration-300",
                      active ? "text-foreground" : "text-muted-foreground/70"
                    )}
                  />
                  <span
                    className={cn(
                      "truncate text-[10px] font-extrabold leading-none",
                      active && "drop-shadow-[0_0_8px_rgb(244_247_255/35%)]"
                    )}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* نافذة «تقديم بلاغ» — اختيار نوع البلاغ، كلا التدفقين القائمان كما هما */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-w-sm rounded-2xl border-primary/30 bg-[#0c0f16]">
          <DialogHeader className="text-center sm:text-center">
            <DialogTitle className="gold-text text-lg font-black">تقديم بلاغ جديد</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              اختر نوع البلاغ المناسب لحالتك — كلا الخيارين مجهول وآمن، ولا يطلب اسمك ولا رقم هاتفك
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={openBlackmailReport}
              className="group flex w-full items-center gap-3 rounded-2xl border border-red-500/35 bg-red-500/8 p-3.5 text-start transition-all duration-300 hover:border-red-400/60 hover:bg-red-500/14 focus-visible:ring-2 focus-visible:ring-primary/40 outline-none"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-red-500/12 ring-1 ring-red-400/40">
                <Headset className="size-5.5 text-red-300" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-foreground">بلاغ ابتزاز إلكتروني</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  مساعد درعك المحادثي للإرشاد والتصنيف + النموذج السري الكامل — تتبع بالمرجع ورمز خاص
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={openPublicReport}
              className="group flex w-full items-center gap-3 rounded-2xl border border-primary/30 bg-card/60 p-3.5 text-start transition-all duration-300 hover:border-primary/60 hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary/40 outline-none"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/12 ring-1 ring-primary/40">
                <Megaphone className="size-5.5 text-primary" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-foreground">بلاغ عام — رابط أو رقم مشبوه</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  سجّل تحذيراً مجتمعياً عن رابط أو رقم أو رسالة نصب ليستفيد الآخرون
                </span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* لوحة «بلاغاتي» — متابعة + إدارة/حذف (رمز التتبع ورمز الحذف وقفل المعالجة كما هي) */}
      <Sheet open={mineOpen} onOpenChange={setMineOpen}>
        <SheetContent side="bottom" dir="rtl" className="rounded-t-3xl border-primary/25 bg-[#0c0f16] px-4 pb-7">
          <div aria-hidden className="gold-hairline mx-auto mt-3 w-24" />
          <SheetHeader className="pt-4 text-center sm:text-center">
            <SheetTitle className="gold-text text-xl font-black">بلاغاتي</SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              تابع بلاغك برمز التتبع، أو أدِره واحذفه بمرجعه ورمز الحذف — وبسجلك المحفوظ بحسابك
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              onClick={() => openView("track")}
              className="group flex w-full items-center gap-3 rounded-2xl border border-primary/25 bg-card/60 p-3.5 text-start transition-all duration-300 hover:border-primary/55 hover:bg-primary/8"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">
                <ClipboardList className="size-5 text-primary" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-foreground">متابعة بلاغ</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  حالة بلاغك بالرقم المرجعي ورمز التتبع الخاص بك
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={openMyReportsManage}
              className="group flex w-full items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/6 p-3.5 text-start transition-all duration-300 hover:border-red-400/55 hover:bg-red-500/12"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 ring-1 ring-red-400/30">
                <ShieldPlus className="size-5 text-red-300" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-foreground">إدارة / حذف بلاغاتي</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  حذف ذاتي بالرمز السري — يُغلق نهائياً بعد بدء معالجة الجهة المختصة رسمياً
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={openCommunityManage}
              className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-card/50 p-3.5 text-start transition-all duration-300 hover:border-primary/45 hover:bg-primary/8"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/8 ring-1 ring-primary/20">
                <Megaphone className="size-5 text-primary" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-foreground">بلاغاتي المجتمعية</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  إدارة وحذف البلاغات العامة التي قدمتها — بنفس آلية الرمز السري
                </span>
              </span>
            </button>

            {/* v3.3: السجل المحفوظ بالحساب — للزائر توضيح اختياري، وللمسجل بلاغاته وحالة كل واحدة */}
            <MySavedReports />
          </div>
        </SheetContent>
      </Sheet>

      {/* لوحة «النظام» — البلاغات في الصدر + الأقسام المعتمدة + باقي المشاهد المحفوظة */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" dir="rtl" className="rounded-t-3xl border-border bg-[#050c1c] px-4 pb-7 sm:max-h-[85vh]">
          <div aria-hidden className="gold-hairline mx-auto mt-3 w-24" />
          <SheetHeader className="pt-4 text-center sm:text-center">
            <SheetTitle className="gold-text text-xl font-black">النظام</SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              البلاغات والميزات الإضافية وكل أقسام DERAAK — لا شيء حُذف، كل شيء بمكانه
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 max-h-[55vh] space-y-4 overflow-y-auto pe-1">
            {/* صدر اللوحة: تقديم بلاغ وبلاغاتي — المساران القائمان بلا أي تغيير */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setReportOpen(true);
                }}
                aria-haspopup="dialog"
                className="group flex items-center gap-2.5 rounded-2xl border border-red-500/35 bg-red-500/8 p-3 text-start transition-all duration-300 hover:border-red-400/60 hover:bg-red-500/14 outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-500/12 ring-1 ring-red-400/40">
                  <ShieldPlus className="size-5 text-red-300" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-extrabold text-foreground">تقديم بلاغ</span>
                  <span className="block text-[10px] text-muted-foreground">ابتزاز أو بلاغ عام</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setMineOpen(true);
                }}
                aria-haspopup="dialog"
                className="group flex items-center gap-2.5 rounded-2xl border border-border bg-card/50 p-3 text-start transition-all duration-300 hover:border-white/40 hover:bg-white/8 outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/8 ring-1 ring-white/25">
                  <ClipboardList className="size-5 text-foreground" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-extrabold text-foreground">بلاغاتي</span>
                  <span className="block text-[10px] text-muted-foreground">متابعة وإدارة وحذف</span>
                </span>
              </button>
            </div>
            {/* الميزات الإضافية — نُقلت كاملة من الصفحة الرئيسية إلى هذه اللوحة */}
            <div>
              <p className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-primary/60">
                <Sparkles className="size-3.5" aria-hidden />
                الميزات الإضافية
              </p>
              <div className="space-y-2.5">
                {FEATURE_CARDS.map((item) => (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => openView(item.view)}
                    aria-label={`${item.label} — ${item.description}`}
                    className={cn(
                      "group flex w-full items-center gap-3 rounded-2xl border p-3.5 text-start backdrop-blur transition-all duration-300",
                      item.muted
                        ? "border-border/60 bg-card/40 hover:border-primary/45"
                        : "border-primary/25 bg-card/50 hover:border-primary/55 hover:bg-primary/8"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-11 shrink-0 items-center justify-center rounded-full ring-1 transition-colors duration-300",
                        item.muted ? "bg-primary/10 ring-primary/25" : "bg-primary/12 ring-primary/40"
                      )}
                    >
                      <item.icon
                        className={cn("size-5.5", item.muted ? "text-muted-foreground" : "text-primary")}
                        aria-hidden
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block text-sm font-extrabold",
                          item.muted ? "text-muted-foreground" : "text-foreground"
                        )}
                      >
                        {item.label}
                      </span>
                      <span
                        className={cn(
                          "block truncate text-[11px]",
                          item.muted ? "text-muted-foreground/70" : "text-muted-foreground"
                        )}
                      >
                        {item.description}
                      </span>
                    </span>
                    <ChevronLeft
                      className={cn(
                        "size-4 shrink-0",
                        item.muted ? "text-muted-foreground/50" : "text-primary/60"
                      )}
                      aria-hidden
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* أقسام سريعة — الوجهات القائمة كما هي */}
            <div>
              <p className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-primary/60">
                <span aria-hidden className="gold-hairline w-6" />
                أقسام سريعة
              </p>
              <div className="space-y-2">
                {MORE_PRIMARY.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => openView(item.action)}
                    aria-label={`${item.label} — ${item.description}`}
                    className="group flex w-full items-center gap-3 rounded-2xl border border-primary/30 bg-card/60 p-3.5 text-start backdrop-blur transition-all duration-300 hover:border-primary/60 hover:bg-primary/10"
                  >
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-primary/30 transition-colors duration-300 group-hover:bg-primary/18">
                      <item.icon className="size-5 text-primary" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-extrabold text-foreground">{item.label}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {item.description}
                      </span>
                    </span>
                    <ChevronLeft className="size-4 shrink-0 text-primary/60" aria-hidden />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-primary/60">
                <span aria-hidden className="gold-hairline w-6" />
                مشاهد وأدوات أخرى
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {extras.map((item) => (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => openView(item.view)}
                    aria-label={`${item.label} — ${item.description}`}
                    className="group flex flex-col items-start gap-2 rounded-2xl border border-primary/25 bg-card/60 p-3.5 text-start backdrop-blur transition-all duration-300 hover:border-primary/55 hover:bg-primary/8"
                  >
                    <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25 transition-colors duration-300 group-hover:bg-primary/16">
                      <item.icon className="size-[18px] text-primary" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-extrabold text-foreground">
                        {item.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {item.description}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-center gap-2 border-t border-primary/15 pt-4 text-[10px] font-bold text-muted-foreground">
            <span
              aria-hidden
              className={cn("size-1.5 rounded-full", online ? "bg-emerald-400" : "bg-red-400")}
            />
            <span>{online ? "متصل" : "غير متصل"}</span>
            <span className="text-primary/40">•</span>
            <span dir="ltr" className="font-mono font-extrabold text-amber-200/80">
              CYBER GUARD {APP_VERSION}
            </span>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
