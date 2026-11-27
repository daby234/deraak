"use client";

/**
 * لوحة ذكاء اصطناعي — نظرة عامة على أدوات CYBER AI الخمس، مع حالة المحرك
 * الحقيقية (نموذج متصل أو وضع تجريبي) ومبادئ الخصوصية، وبطاقة ربط بمركز الابتزاز.
 */
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  Bot,
  BrainCircuit,
  FlaskConical,
  Gauge,
  LifeBuoy,
  Loader2,
  MessageSquareHeart,
  Radar,
  ScanSearch,
  ShieldCheck,
  Siren,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModeBadge } from "@/components/ai/ai-shared";
import type { CyberAiTab } from "@/components/ai/cyber-ai-section";

interface EngineStatus {
  overall: "configured" | "responding" | "degraded" | "unavailable";
  overallLabel: string;
  vision: boolean;
}

const TOOLS: Array<{ id: CyberAiTab; icon: React.ReactNode; title: string; desc: string; cta: string }> = [
  {
    id: "agent",
    icon: <Bot className="size-6 text-amber-300" aria-hidden />,
    title: "الوكيل السيبراني (جديد)",
    desc: "حوار سؤال-سؤال يصنّف حالتك مبدئياً ويستخرج المؤشرات الدفاعية ويرتب خطوات السلامة — بلا أي تخزين خادمي للمحادثة.",
    cta: "ابدأ الحوار",
  },
  {
    id: "assistant",
    icon: <MessageSquareHeart className="size-6 text-cyan-300" aria-hidden />,
    title: "المساعد الذكي",
    desc: "محادثة عربية فورية — اسأل عن الابتزاز والنصب واختراق الحسابات واحصل على إرشاد عملي خطوة بخطوة.",
    cta: "افتح المحادثة",
  },
  {
    id: "detector",
    icon: <Radar className="size-6 text-cyan-300" aria-hidden />,
    title: "كاشف التهديدات",
    desc: "أدخل رابطاً أو رقماً أو رسالة مشبوهة — يحللها ويشرح أسباب الاشتباه ومستوى الخطورة بمؤشرات واضحة.",
    cta: "افحص الآن",
  },
  {
    id: "analyzer",
    icon: <ShieldCheck className="size-6 text-cyan-300" aria-hidden />,
    title: "محلل الابتزاز",
    desc: "الصق محادثة أو ارفع صورة — يستخرج مؤشرات الابتزاز والمعلومات المهمة ويجهّز مسودة بلاغ جاهزة للتقديم.",
    cta: "حلل رسائل المُبتزّ",
  },
  {
    id: "assessment",
    icon: <Gauge className="size-6 text-cyan-300" aria-hidden />,
    title: "تقييم الخطورة",
    desc: "تصنيف آلي مبدئي للحالات (منخفضة، متوسطة، مرتفعة، عاجلة) يساعد فريق المراجعة على ترتيب الأولويات.",
    cta: "قيّم حالة",
  },
  {
    id: "guide",
    icon: <Sparkles className="size-6 text-cyan-300" aria-hidden />,
    title: "دليل الحماية الشخصية",
    desc: "خطوات حماية مخصصة لمشكلتك: حفظ الأدلة، تأمين الحسابات، التعامل الصحيح مع المُبتزّ، ومسارات الإبلاغ.",
    cta: "احصل على خطتك",
  },
  {
    id: "lab",
    icon: <FlaskConical className="size-6 text-cyan-300" aria-hidden />,
    title: "مختبر الأمن الأخلاقي",
    desc: "مراجعة دفاعية لأصولك أنت: فحص ساكن لملف كود أو إعدادات، وإثبات ملكية نطاق ثم مراجعة ترويساته — لا فحص لمواقع الآخرين إطلاقاً.",
    cta: "افتح المختبر",
  },
  {
    id: "analysis",
    icon: <ScanSearch className="size-6 text-cyan-300" aria-hidden />,
    title: "التحليل الأمني الشامل",
    desc: "صف نظامك أو شبكتك — تحصل على تقرير استشاري: نقاط الضعف بدرجاتها، التهديدات المحتملة، توصيات بالأولوية، وأدوات الفحص المناسبة.",
    cta: "افحص وضع نظامك",
  },
  {
    id: "incident",
    icon: <Siren className="size-6 text-cyan-300" aria-hidden />,
    title: "خطة الاستجابة للحوادث",
    desc: "عند وقوع حادث: خطة عملية من خمس مراحل وفق منهجية الاستجابة المعتادة — اكتشاف، احتواء، استئصال، استعادة، ودروس.",
    cta: "جهّز خطة الاستجابة",
  },
  {
    id: "intel",
    icon: <Radar className="size-6 text-cyan-300" aria-hidden />,
    title: "استخبارات التهديدات",
    desc: "تقارير تعريفية شاملة عن التهديدات والبرمجيات الخبيثة: آلية عملها، علاماتها المميزة، وكيف تكشفها وتحمي نفسك منها.",
    cta: "اعرف التهديد",
  },
];

export function CyberAiDashboard({ onNavigate }: { onNavigate: (t: CyberAiTab) => void }) {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/ai/status");
        const data = (await res.json()) as EngineStatus;
        if (alive) setStatus(data);
      } catch {
        if (alive) setStatus({ overall: "unavailable", overallLabel: "محرك قواعد محلي (وضع تجريبي)", vision: false });
      } finally {
        if (alive) setStatusLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-4">
      {/* حالة المحرك — بصدق دائماً */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
            {statusLoading ? (
              <Loader2 className="size-5 animate-spin text-cyan-300" aria-hidden />
            ) : (
              <Activity className="size-5 text-cyan-300" aria-hidden />
            )}
          </span>
          <div>
            <p className="text-sm font-extrabold text-foreground">حالة محرك التحليل</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {status
                ? status.overallLabel + (status.vision ? " — تحليل الصور بالرؤية متاح" : "")
                : statusLoading
                  ? "جارٍ فحص الخدمة…"
                  : "غير معروف حالياً"}
            </p>
          </div>
        </div>
        {!statusLoading && <ModeBadge mode={status && status.overall !== "unavailable" ? "ai" : "local"} />}
      </motion.div>

      {/* الأدوات — قائمة عمودية بفواصل شعرية، بلا شبكة بطاقات */}
      <div className="rounded-2xl border border-border/70 bg-card/60 px-4 sm:px-5">
        {TOOLS.map((tool, i) => (
          <motion.div
            key={tool.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className={`flex items-center gap-3.5 py-4 ${i > 0 ? "border-t border-border/50" : ""}`}
          >
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">{tool.icon}</span>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-extrabold text-foreground">{tool.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{tool.desc}</p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => onNavigate(tool.id)}
              className="shrink-0 gap-1.5 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
            >
              {tool.cta}
              <Sparkles className="size-3.5" aria-hidden />
            </Button>
          </motion.div>
        ))}

        {/* ربط مركز مكافحة الابتزاز — صف أخير في نفس القائمة */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex items-center gap-3.5 border-t border-border/50 py-4"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">
            <LifeBuoy className="size-5 text-primary" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-extrabold text-foreground">مكاملة مع مركز مكافحة الابتزاز</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              نتائج محلل الابتزاز تتحول تلقائياً إلى مسودة بلاغ مجهول، وكل بلاغ جديد يُقيَّم آلياً لحظة التقديم
              ليصل للمراجعة بدرجة خطورة مبدئية.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              window.dispatchEvent(new CustomEvent("deraak:nav", { detail: { section: "blackmail", tab: "overview" } }));
              document.getElementById("blackmail")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="btn-lux shrink-0 gap-1.5 rounded-lg px-3 text-xs font-extrabold"
          >
            افتح المركز
            <LifeBuoy className="size-3.5" aria-hidden />
          </Button>
        </motion.div>
      </div>

      {/* كيف يعمل — صدق تقني، قائمة عمودية */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <BrainCircuit className="size-4 text-primary" aria-hidden />
          كيف يعمل التحليل — بصدق وبلا ادعاءات
        </p>
        <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-muted-foreground">
          <li className="rounded-lg border border-border/60 bg-background/50 p-3">
            <span className="font-extrabold text-foreground">طبقتان تحليليتان:</span> محرك قواعد محلي حقيقي يعمل دائماً
            (معجم عربي للمؤشرات + محرك الفحص الأساسي)، ونموذج لغوي يضيف فهماً للسياق عند توفر خدمته — وتُعلن
            الواجهة أي طبقة استُخدمت في كل نتيجة.
          </li>
          <li className="rounded-lg border border-border/60 bg-background/50 p-3">
            <span className="font-extrabold text-foreground">لا يقين مطلق:</span> كل نتيجة «مؤشرات واحتمالات».
            لا يقول لك النظام إن جريمة وقعت قطعاً — الحكم النهائي يتطلب رأياً بشرياً وسياقاً كاملاً.
          </li>
          <li className="rounded-lg border border-border/60 bg-background/50 p-3">
            <span className="font-extrabold text-foreground">خصوصية بالتصميم:</span> المحادثات والتحليلات لا تُخزَّن
            على الخادم، والصور المرفوعة تُحلل في الذاكرة لحظياً ثم تضيع — لا مسارات ولا عناوين عامة.
          </li>
          <li className="rounded-lg border border-border/60 bg-background/50 p-3">
            <span className="font-extrabold text-foreground">مفتاح الخدمة محمي:</span> الاتصال بنموذج الذكاء
            الاصطناعي يتم خلف الخادم فقط — لا يوجد أي مفتاح أو إعداد في واجهة المتصفح.
          </li>
        </ul>
      </div>
    </div>
  );
}
