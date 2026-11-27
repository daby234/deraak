"use client";

/**
 * مركز التوعية — أدلة عملية قصيرة تنقذ الواقع: حفظ الأدلة، تأمين الحسابات،
 * لماذا لا تدفع، الإبلاغ عن الحسابات المسيئة، والبحث عن دعم موثوق.
 * لا أسماء جهات مُختلقة — كل توصية خارجية تُصاغ بشكل عام وصادق.
 */
import { AlertTriangle, BookOpen, Camera, DollarSign, Flag, LifeBuoy, LockKeyhole } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

interface Guide {
  id: string;
  title: string;
  icon: typeof Camera;
  steps: string[];
  warning?: string;
}

const GUIDES: Guide[] = [
  {
    id: "evidence",
    title: "حفظ الأدلة وتوثيقها — قبل أي شيء آخر",
    icon: Camera,
    steps: [
      "لا تحذف أي رسالة أو صورة مهما كان ألمها — الأدلة الكاملة أقوى عند المراجعة أو الإبلاغ الرسمي.",
      "صوّر لقطات شاشة تُظهر معاً: اسم الحساب، الوقت والتاريخ، ونص الرسالة كاملاً.",
      "صدّر نسخة كاملة من المحادثة من داخل التطبيق إن دعم ذلك (واتساب وتيليجرام يوفران تصدير المحادثة).",
      "احفظ الأدلة في مكانين على الأقل — خزانة الأدلة هنا + نسخة على جهاز آخر تثق به.",
      "لا تقتص من الصور ولا تعِدّل الملفات الأصلية — النسخة الكاملة غير المعدّلة هي الدليل الصالح.",
      "اكتب ملاحظة قصيرة بجانب كل دليل (ماذا يُثبت؟ ومتى حدث؟) — ستساعدك أو تساعد أي جهة مراجعة لاحقاً.",
    ],
  },
  {
    id: "security",
    title: "تأمين حساباتك وبياناتك فوراً",
    icon: LockKeyhole,
    steps: [
      "فعّل التحقق بخطوتين (2FA) على كل حساب مهم — التطبيق مُهدَّد أولاً: واتساب، بريدك، إنستغرام.",
      "غيّر كلمات المرور من جهاز آمن، واجعل لكل حساب كلمة مرور فريدة لا تُشارك مع غيره.",
      "افحص «الأجهزة والجلسات النشطة» في إعدادات حساباتك وسجّل الخروج من أي جهاز لا تعرفه.",
      "فعّل «الرسائل المبلَّغ عنها» أو قيود الرسائل من أرقام غير محفوظة على المنصات الاجتماعية.",
      "فعّل ميزة التشفير الكامل للمحادثات إن توفرت (محادثات واتساب المشفّرة مثلًا).",
      "راجع إعدادات الخصوصية: من يرى منشوراتك؟ من يمكنه إرسال رسالة لك؟ اجعلها أضيق من السابق.",
    ],
  },
  {
    id: "nopay",
    title: "لماذا لا تدفع ولا تستجيب للمُبتزّ؟",
    icon: DollarSign,
    steps: [
      "الدفع لا يُنهي الابتزاز — في معظم الحالات يعود المُبتزّ بمطالب جديدة أكبر بعد أول تحويل.",
      "كل محتوى إضافي ترسله (صورة، رسالة اعتذار، وعد) يصبح سلاحاً جديداً يستخدمه ضدك.",
      "استجابتك السريعة تخبر المُبتزّ أنك تحت ضغط — والضغط هو سلاحه الأساسي.",
      "بدل الرد: توقف عن التفاعل، احجب الحساب، واحفظ كل رسالة جديدة كدليل إضافي.",
      "لا تستخدم «وسيطاً» يعرض حل المشكلة مقابل مال — هذه خدعة متكررة تستهدف الضحايا نفسهم.",
    ],
    warning: "الأسوأ ما تفعله: السكوت عن كل شيء والدفع في صمت. الأسلم: توقف التفاعل + حفظ الأدلة + إخبار شخص تثق به.",
  },
  {
    id: "report",
    title: "الإبلاغ عن الحسابات المسيئة داخل المنصات",
    icon: Flag,
    steps: [
      "بلّغ عن الحساب داخل التطبيق نفسه — كل منصة كبرى لديها زر «الإبلاغ عن حساب» في الملف الشخصي أو الرسالة.",
      "اختر سبب الإبلاغ الأدق المتاح: التحرش، الانتحال، محتوى حميم مُشارك، أو تهديد.",
      "احجب الحساب بعد الإبلاغ — الحجب يمنع وصول رسائل جديدة إليك دون أن يحذف أدلتك.",
      "صوّر لقطة شاشة لتأكيد عملية الإبلاغ — تثبت أنك تصرفت بالقنوات الصحيحة ومنذ متى.",
      "إن كان المحتوى المنشور مخيلاً لوجهة أو علامة، يمكن طلب إزالته من المنصة مباشرة عبر نماذج إزالة المحتوى الخاصة بها.",
    ],
  },
  {
    id: "support",
    title: "الطلب من دعم موثوق — أنت لست وحدك",
    icon: LifeBuoy,
    steps: [
      "أخبر شخصاً واحداً على الأقل تثق به اليوم — قول «أنا أعاني من ابتزاز» نصف الطريق إلى الأمان.",
      "الضيق النفسي بعد الابتزاز حقيقي وليس ضعفاً — التحدث مع مختص نفسي عند توفره استثمار في سلامتك.",
      "توثيق الحالة هنا في درعك يمنحك سجلاً منظماً يمكنك عرضه لاحقاً لأي جهة دعم أو قضائية تصلي أنت الاختيار.",
      "إن رغبت مستقبلاً بلوغ الجهات الرسمية، راجع أقرب مكتب أمني أو نيابة مختصة في محافظتك ومعك أدلتك مرتبة.",
      "احذر من أي شخص يظهر فجأة «ليساعدك» مقابل مال أو بيانات — المُبتزّ أو شركاؤه قد يجربون هذه الطريقة.",
    ],
    warning: "لا أحد يستحق ما يحدث له — وما فعله المُبتزّ جريمة عليه هو، وليست عيباً فيك أنت.",
  },
];

export function BlackmailAwareness({ discreet }: { discreet: boolean }) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
        <BookOpen className="mt-0.5 size-6 shrink-0 text-violet-300" aria-hidden />
        <div>
          <p className="text-sm font-extrabold text-foreground">
            {discreet ? "نصائح عملية" : "أدلة عملية — اقرأ دقيقتين وطبّق اليوم"}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            مرتبة حسب الأولوية: احفظ الأدلة أولاً، ثم أمن حساباتك، ثم توقف عن الاستجابة — وبالتوازي أبلغ واطلب دعماً.
          </p>
        </div>
      </div>

      <Accordion type="multiple" className="space-y-3">
        {GUIDES.map((g) => {
          const Icon = g.icon;
          return (
            <AccordionItem key={g.id} value={g.id} className="rounded-xl border border-border bg-card px-4 last:border-b sm:px-5">
              <AccordionTrigger className="gap-3 py-4 text-right hover:no-underline">
                <span className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 ring-1 ring-violet-500/25">
                    <Icon className="size-4.5 text-violet-300" aria-hidden />
                  </span>
                  <span className="text-sm font-extrabold text-foreground sm:text-base">{g.title}</span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="pb-4">
                <ol className="space-y-2.5">
                  {g.steps.map((s, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground/90">
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-[11px] font-extrabold text-violet-300">
                        {i + 1}
                      </span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
                {g.warning && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-bold leading-relaxed text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {g.warning}
                  </p>
                )}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </div>
  );
}
