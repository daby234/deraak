"use client";

/**
 * لوحة مركز مكافحة الابتزاز — ترحيب يركز على الخصوصية، إرشاد طوارئ،
 * وبطاقات الانتقال لأقسام المركز الخمسة.
 * صدق مطلوب: لا نعد بسرية مطلقة، ونوضح أن المجهول لا يعني الاستحالة التقنية للتتبع.
 */
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  EyeOff,
  FileWarning,
  FolderLock,
  HeartHandshake,
  Lock,
  Route,
  ShieldAlert,
  Siren,
  UserX,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { BlackmailTab } from "@/components/blackmail/blackmail-section";

const ACTIONS: Array<{ id: Exclude<BlackmailTab, "overview">; title: string; en: string; desc: string; icon: typeof FileWarning }> = [
  {
    id: "report",
    title: "تقديم بلاغ مجهول",
    en: "Anonymous Report",
    desc: "صِف ما يحدث بلا اسم ولا رقم — واختر إن أردت قناة تواصل أو لا.",
    icon: FileWarning,
  },
  {
    id: "vault",
    title: "خزانة الأدلة",
    en: "Evidence Vault",
    desc: "احفظ لقطات الشاشة والمستندات في مكان خاص بمفتاح جهازك — بلا عناوين عامة.",
    icon: FolderLock,
  },
  {
    id: "track",
    title: "تتبع بلاغ",
    en: "Track Report",
    desc: "بالرقم المرجعي ورمز التتبع فقط — دون أي بيانات تعرّفك.",
    icon: Route,
  },
  {
    id: "assist",
    title: "طلب مساندة",
    en: "Request Help",
    desc: "استشارة أمنية أو دعم نفسي أو إرشاد — بطريقة تواصل تحددها أنت.",
    icon: HeartHandshake,
  },
  {
    id: "awareness",
    title: "التوعية والنصائح",
    en: "Awareness Guides",
    desc: "حفظ الأدلة، تأمين الحسابات، لماذا لا تدفع، والإبلاغ عن الحسابات المسيئة.",
    icon: BookOpen,
  },
];

const PROMISES = [
  { icon: UserX, text: "لا نطلب اسمك ولا رقم هاتفك — النموذج لا يسمح أصلاً بإدخالهما إلزامياً" },
  { icon: Lock, text: "بلاغك لا يُنشر ولا يُشارك مع أي مستخدم آخر — يبقى في قاعدة المنصة المحمية" },
  { icon: EyeOff, text: "الأدلة تُخزَّن بعيداً عن العناوين العامة ولا تُقدَّم إلا بمفتاح جهازك" },
  { icon: ShieldAlert, text: "لا نتواصل مع أي شخص اتهمته ولا نحاول مواجهته — دورنا استقبال وتوجيه فقط" },
];

export function BlackmailDashboard({ onNavigate, discreet }: { onNavigate: (t: BlackmailTab) => void; discreet: boolean }) {
  return (
    <div className="space-y-5">
      {/* إرشاد الطوارئ — أول ما يُقرأ */}
      <Alert className="border-red-500/40 bg-red-500/10">
        <Siren className="size-5 text-red-400" aria-hidden />
        <AlertTitle className="text-red-200">إذا كان الخطر حاضراً الآن</AlertTitle>
        <AlertDescription className="text-sm leading-relaxed text-red-100/90">
          انتقل — إن أمكن — إلى مكان يوجد فيه أشخاص تثق بهم، وأخبر شخصاً واحداً على الأقل مما يحدث.
          في حالات الخطر الجسدي المباشر اتصل برقم الطوارئ المعتمد في محافظتك فوراً.
          الإنترنت لا يحميك وحده — الناس حولك أول خط دفاع.
        </AlertDescription>
      </Alert>

      {/* تحذير الدفع — الأهم */}
      <Alert className="border-amber-500/40 bg-amber-500/10">
        <AlertTriangle className="size-5 text-amber-400" aria-hidden />
        <AlertTitle className="text-amber-200">⚠️ لا تدفع ولا ترسل شيئاً إضافياً</AlertTitle>
        <AlertDescription className="text-sm leading-relaxed text-amber-100/90">
          الدفع لا ينهي الابتزاز — يفتح الباب لمطالب جديدة، وكل محتوى إضافي ترسله يصبح سلاحاً جديداً ضدك.
          توقف عن الرد، احفظ الأدلة كما هي دون تعديل، واطلب المساعدة بدلاً من استجابة المُبتزّ.
        </AlertDescription>
      </Alert>

      {/* أقسام المركز — قائمة عمودية بفواصل شعرية، بلا شبكة بطاقات */}
      <div className="rounded-2xl border border-border/70 bg-card/60 px-4 sm:px-5" role="list" aria-label="أقسام المركز">
        {ACTIONS.map((a, i) => {
          const Icon = a.icon;
          return (
            <motion.button
              key={a.id}
              type="button"
              role="listitem"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05, duration: 0.25 }}
              onClick={() => onNavigate(a.id)}
              className={`group flex w-full items-center gap-3.5 py-4 text-right transition-colors hover:bg-primary/6 ${i > 0 ? "border-t border-border/50" : ""}`}
              aria-label={`${a.title} — ${a.desc}`}
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-primary/25 transition-colors duration-300 group-hover:bg-primary/16">
                <Icon className="size-5 text-primary" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-foreground">{a.title}</span>
                  <span className="text-[10px] font-semibold text-muted-foreground/70" dir="ltr">{a.en}</span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{a.desc}</span>
              </span>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary/50 transition-all duration-300 group-hover:bg-primary" />
            </motion.button>
          );
        })}
      </div>

      {/* وعود الخصوصية — بصياغة صادقة محدودة */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h3 className="text-sm font-extrabold text-foreground">ما نلتزم به فعلاً</h3>
        <ul className="mt-3 space-y-2.5">
          {PROMISES.map((p) => {
            const Icon = p.icon;
            return (
              <li key={p.text} className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground/90">
                <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span>{p.text}</span>
              </li>
            );
          })}
        </ul>
      </div>

      {/* حدود الصدق التقني — مطلوبة صراحة في المواصفات */}
      {!discreet && (
        <div className="rounded-xl border border-border bg-background/60 p-4 sm:p-5">
          <h3 className="text-sm font-extrabold text-foreground">بصراحة تقنية — ما لا نضمنه</h3>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
            <li>
              <span className="font-bold text-foreground">«مجهول» لا يعني مستحيل التتبع تقنياً:</span> مقدمو خدمة الإنترنت
              والمنصات قد يملكون بيانات اتصال تقنية. لا تضع في البلاغ أي معلومة لا تريد أن تُحفظ إطلاقاً.
            </li>
            <li>
              <span className="font-bold text-foreground">لا نعد بسرية مطلقة:</span> نتخذ إجراءات تقنية وتنظيمية جادة،
              لكن أي نظام رقمي له حدود — لذلك لا تخزّن في الخزانة محتوى حساساً جداً إن كان وجوده نفسه خطيراً عليك.
            </li>
            <li>
              <span className="font-bold text-foreground">هذه نسخة عرض للهاكاثون:</span> البيانات تُحفظ في قاعدة بيانات
              هذه المنصة التجريبية فقط. لا يوجد اتصال فعلي بأي جهة رسمية ولا إرسال تلقائي للبلاغات. التشفير التخزيني
              الكامل للأدلة مُخطط للنسخة الرسمية — هنا الوصول محمي بمفتاح جهازك وبلا عناوين عامة.
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
