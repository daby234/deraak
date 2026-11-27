"use client";

/**
 * مركز مكافحة الابتزاز الإلكتروني — القسم المستقل داخل درعك (CYBER GUARD).
 * يضم: لوحة ترحيب، تقديم بلاغ مجهول، خزانة أدلة، تتبع بلاغ، طلب مساندة، مركز توعية.
 *
 * سلامة نفسية وتصميمية:
 * - «خروج سريع» يغادر المنصة فوراً لصفحة محايدة (زر ثابت + Escape ثلاث مرات).
 * - «الوضع المتحفظ» يحذف العبارات الحساسة من العناوين المرئية وعنوان التبويب.
 * - لا ادعاءات أمان مطلق: كل عبارة سرية مرفقة بحدودها التقنية الصادقة.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { EyeOff, LifeBuoy, LogOut, ShieldQuestion } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { NAV_EVENT } from "@/lib/ai/handoff";
import { useShell } from "@/components/shell/shell-context";
import { BlackmailDashboard } from "@/components/blackmail/blackmail-dashboard";
import { BlackmailReportForm } from "@/components/blackmail/blackmail-report-form";
import { BlackmailVault } from "@/components/blackmail/blackmail-vault";
import { BlackmailTrack } from "@/components/blackmail/blackmail-track";
import { BlackmailAssist } from "@/components/blackmail/blackmail-assist";
import { BlackmailAwareness } from "@/components/blackmail/blackmail-awareness";
import { MyReportsManager } from "@/components/blackmail/my-reports-manager";

export type BlackmailTab = "overview" | "report" | "vault" | "track" | "assist" | "awareness" | "manage";

const TAB_LABELS: Record<BlackmailTab, { full: string; discreet: string }> = {
  overview: { full: "نظرة عامة", discreet: "البداية" },
  report: { full: "تقديم بلاغ", discreet: "نموذج" },
  vault: { full: "خزانة الأدلة", discreet: "ملفاتي" },
  track: { full: "تتبع بلاغ", discreet: "متابعة" },
  assist: { full: "طلب مساندة", discreet: "دعم" },
  awareness: { full: "التوعية والنصائح", discreet: "نصائح" },
  manage: { full: "إدارة / حذف بلاغاتي", discreet: "إداري" },
};

const HOME_TITLE = "درعك | فاحص الروابط والأرقام المشبوهة";

export function BlackmailSection() {
  const { activeView } = useShell();
  const [tab, setTab] = useState<BlackmailTab>("overview");
  const [discreet, setDiscreet] = useState(false);

  // الوضع المتحفظ: عنوان تبويب محايد لا يكشف محتوى الصفحة لمن يمر خلفك —
  // لا يُطبق إلا حين يكون هذا القسم هو المشهد النشط فعلاً.
  useEffect(() => {
    if (activeView !== "blackmail") return;
    document.title = discreet ? HOME_TITLE : "مركز مكافحة الابتزاز | درعك";
    return () => {
      document.title = HOME_TITLE;
    };
  }, [discreet, activeView]);

  // خروج سريع: استبدال الإدخال الحالي حتى لا يعيد زر «رجوع» الزائر إلى هذا القسم
  const quickExit = useCallback(() => {
    window.location.replace("https://www.google.com/search?q=%D8%A7%D9%84%D8%B7%D9%82%D8%B3+%D8%A7%D9%84%D9%8A%D9%88%D9%85");
  }, []);

  // استماع لوحة المفاتيح: Escape ثلاث مرات خلال ثانيتين
  const escTimes = useRef<number[]>([]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const now = Date.now();
      escTimes.current = [...escTimes.current.filter((t) => now - t < 2000), now];
      if (escTimes.current.length >= 3) quickExit();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quickExit]);

  // استماع لحدث التنقل الداخلي من أقسام أخرى (مثل CYBER AI) — إضافة لا تغيّر أي سلوك قائم
  useEffect(() => {
    function onNav(e: Event) {
      const detail = (e as CustomEvent<{ section?: string; tab?: string }>).detail;
      if (detail?.section === "blackmail" && detail.tab && detail.tab in TAB_LABELS) {
        setTab(detail.tab as BlackmailTab);
      }
    }
    window.addEventListener(NAV_EVENT, onNav);
    return () => window.removeEventListener(NAV_EVENT, onNav);
  }, []);

  return (
    <section id="blackmail" className="mx-auto w-full max-w-7xl scroll-mt-24 px-4" aria-labelledby="blackmail-title">
      {/* ترويسة القسم */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: 0.35 }}
        className="card-lux relative rounded-2xl border border-primary/20 bg-gradient-to-b from-primary/8 to-transparent p-5 shadow-[0_18px_50px_-24px_rgb(0_0_0/62%)] sm:p-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/25 to-primary/8 shadow-[0_0_35px_-10px] shadow-primary/55 ring-1 ring-primary/30">
              <LifeBuoy className="size-8 text-amber-300" aria-hidden />
            </span>
            <div>
              <h2 id="blackmail-title" className="text-2xl font-black text-foreground sm:text-3xl">
                {discreet ? "مركز الدعم والمساندة" : "مركز مكافحة الابتزاز الإلكتروني"}
              </h2>
              {!discreet && (
                <p className="mt-1 text-sm font-semibold text-amber-200/90" dir="ltr">
                  Anti-Blackmail Center — Taiz · Yemen
                </p>
              )}
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                مساحة هادئة لمن يتعرض للتهديد أو الابتزاز الرقمي: بلاغ مجهول بلا اسم ولا رقم هاتف،
                خزانة أدلة خاصة بجهازك، وتتبع آمن برقم مرجعي ورمز خاص تختاره أنت وحدك.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-border bg-background/50 px-3 py-2">
            <EyeOff className="size-4 text-muted-foreground" aria-hidden />
            <Label htmlFor="discreet-mode" className="text-xs font-bold text-foreground">
              الوضع المتحفظ
            </Label>
            <Switch id="discreet-mode" checked={discreet} onCheckedChange={setDiscreet} aria-label="تشغيل الوضع المتحفظ" />
          </div>
        </div>

        {/* وعد الخصوصية — مختصر وصادق */}
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="وعود الخصوصية الأساسية">
          {(discreet
            ? ["بلا اسم", "بلا رقم هاتف", "لا يُنشر أي شيء", "مفتاح جهازك فقط"]
            : ["لا نطلب اسمك أو رقمك", "بلاغك لا يُنشر ولا يُشارك", "الأدلة بمفتاح جهازك فقط", "تواصل اختياري كلياً"]
          ).map((p) => (
            <li key={p} className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-bold text-amber-200">
              {p}
            </li>
          ))}
        </ul>
      </motion.div>

      {/* التبويبات */}
      <div className="mt-6">
        <div role="tablist" aria-label="أقسام مركز مكافحة الابتزاز" className="flex flex-wrap gap-1.5">
          {(Object.keys(TAB_LABELS) as BlackmailTab[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-lg border px-3.5 py-2 text-sm font-bold transition-all duration-300 ${
                tab === id
                  ? "border-primary/45 bg-primary/15 text-amber-200 shadow-[inset_0_1px_0_0_rgb(229_199_121/12%)]"
                  : "border-transparent text-muted-foreground hover:bg-primary/10 hover:text-foreground"
              }`}
            >
              {discreet ? TAB_LABELS[id].discreet : TAB_LABELS[id].full}
            </button>
          ))}
        </div>

        <div className="mt-4" role="tabpanel" aria-label={TAB_LABELS[tab].full}>
          {tab === "overview" && <BlackmailDashboard onNavigate={setTab} discreet={discreet} />}
          {tab === "report" && <BlackmailReportForm onNavigate={setTab} />}
          {tab === "vault" && <BlackmailVault />}
          {tab === "track" && <BlackmailTrack />}
          {tab === "assist" && <BlackmailAssist />}
          {tab === "awareness" && <BlackmailAwareness discreet={discreet} />}
          {tab === "manage" && <MyReportsManager scope="blackmail" />}
        </div>
      </div>

      {/* خروج سريع — ثابت في أسفل الشاشة، يعمل فوراً بلا تأكيد */}
      <button
        type="button"
        onClick={quickExit}
        className="fixed bottom-4 left-4 z-50 flex items-center gap-1.5 rounded-xl border border-border bg-background/90 px-3.5 py-2.5 text-xs font-extrabold text-muted-foreground shadow-lg backdrop-blur transition-colors hover:border-red-500/50 hover:text-red-300"
        aria-label="خروج سريع — الانتقال فوراً لصفحة محايدة"
        title="خروج سريع — ينقلك فوراً لصفحة محايدة، وEscape ثلاث مرات يعمل نفس العمل"
      >
        <LogOut className="size-4" aria-hidden />
        خروج سريع
      </button>

      {/* تذكير بصري غير صارخ بخيار الخروج السريع بلوحة المفاتيح */}
      <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
        <ShieldQuestion className="size-3.5" aria-hidden />
        اضغط Escape ثلاث مرات متتالية للخروج الفوري من أي مكان في هذا القسم
      </p>
    </section>
  );
}
