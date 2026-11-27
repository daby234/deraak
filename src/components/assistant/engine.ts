/**
 * محرك محادثة مساعد درعك — آلة حالات خالصة بلا واجهة.
 * سؤال واحد في كل مرة، تفريعات واعية بالسياق، إجابات سريعة أو نص حر،
 * وزر رجوع يعيد خطوة واحدة للخلف دون فقدان الإجابات السابقة.
 * لا يسأل عن صور حميمة أو كلمات مرور أو رموز تحقق — إطلاقاً.
 */

export type IncidentType =
  | "publish"
  | "money"
  | "hack"
  | "impersonation"
  | "harassment"
  | "other";

export type TriState = "yes" | "no" | "unsure";

export interface AssistantAnswers {
  incidentType?: IncidentType;
  danger?: TriState;
  published?: TriState;
  platform?: string;
  threatNature?: string;
  accountsControl?: "yes" | "partial" | "no" | "not-applicable";
  helpWant?: "plan" | "report" | "referral" | "secure";
}

/** ملاحظات نصية حرة لكل خطوة — تُدرج في مسودة البلاغ دون تحويلها لإجابات مصطنعة */
export type StepNotes = Partial<Record<StepId, string>>;

export type StepId =
  | "incident"
  | "danger"
  | "published"
  | "platform"
  | "nature"
  | "accounts"
  | "help";

export const STEP_ORDER: StepId[] = [
  "incident",
  "danger",
  "published",
  "platform",
  "nature",
  "accounts",
  "help",
];

export const STEP_META: Record<StepId, { no: number; question: string; hint: string }> = {
  incident: {
    no: 1,
    question: "ما المشكلة التي تواجهها؟",
    hint: "اختر الأقرب لحالتك، أو اكتب وصفك بكلماتك أنت",
  },
  danger: {
    no: 2,
    question: "هل يوجد خطر مباشر على سلامتك الآن؟",
    hint: "مثال: تهديد بإيذائك، أو معرفة مكان سكنك أو عملك",
  },
  published: {
    no: 3,
    question: "هل نشر الشخص أو وزّع أي محتوى بالفعل؟",
    hint: "أي حساب، مجموعة، أو جهة وصلها شيء منك — حتى لو جزءاً صغيراً",
  },
  platform: {
    no: 4,
    question: "عبر أي منصة أو تطبيق يحدث هذا؟",
    hint: "الأكثر شيوعاً حسب حالاتنا: واتساب، إنستغرام، فيسبوك",
  },
  nature: {
    no: 5,
    question: "", // يُبنى حسب نوع الحادث — انظر natureQuestion()
    hint: "اختيار واحد يكفي، ويمكنك التوضيح بكلماتك",
  },
  accounts: {
    no: 6,
    question: "هل ما زلت تتحكم بحسابك أو حساباتك المتأثرة؟",
    hint: "أي: تستطيع الدخول وتغيير كلمة المرور واستعادة الحساب",
  },
  help: {
    no: 7,
    question: "كيف تحب أن نساعدك الآن؟",
    hint: "يمكنك تغيير اختيارك في أي وقت — لا شيء نهائي هنا",
  },
};

export const INCIDENT_OPTIONS: Array<{ id: IncidentType; label: string }> = [
  { id: "publish", label: "شخص يهدد بنشر صوري أو محادثاتي" },
  { id: "money", label: "شخص يطلب مني المال مقابل عدم النشر" },
  { id: "hack", label: "شخص اخترق حسابي" },
  { id: "impersonation", label: "شخص ينتحل شخصيتي" },
  { id: "harassment", label: "شخص يهددني أو يضايقني عبر الإنترنت" },
  { id: "other", label: "مشكلة أخرى" },
];

export const PLATFORM_OPTIONS = ["واتساب", "إنستغرام", "فيسبوك", "تيليجرام", "تيك توك", "أخرى"];

export const DANGER_OPTIONS: Array<{ id: TriState; label: string }> = [
  { id: "yes", label: "نعم" },
  { id: "no", label: "لا" },
  { id: "unsure", label: "لست متأكدًا" },
];

export const PUBLISHED_OPTIONS: Array<{ id: TriState; label: string }> = [
  { id: "yes", label: "نعم، نشر أو وزّع" },
  { id: "no", label: "لا، ما زال يهدد فقط" },
  { id: "unsure", label: "لا أعلم" },
];

export const ACCOUNTS_OPTIONS: Array<{
  id: "yes" | "partial" | "no" | "not-applicable";
  label: string;
}> = [
  { id: "yes", label: "نعم، ما زلت متحكماً" },
  { id: "partial", label: "جزئياً — الدخول صار صعباً" },
  { id: "no", label: "لا — فقدت الوصول" },
  { id: "not-applicable", label: "لا ينطبق على حالتي" },
];

export const HELP_OPTIONS: Array<{ id: "plan" | "report" | "referral" | "secure"; label: string }> = [
  { id: "plan", label: "أريد خطة حماية فقط" },
  { id: "report", label: "أريد تجهيز بلاغ" },
  { id: "referral", label: "أريد طلب مساعدة من جهة مختصة" },
  { id: "secure", label: "أريد تأمين حساباتي" },
];

/** سؤال طبيعة التهديد يتفرع حسب نوع الحادث — دون أسئلة متطفلة */
export function natureQuestion(incidentType: IncidentType | undefined): { question: string; options: string[] } {
  switch (incidentType) {
    case "publish":
      return {
        question: "كيف يهددك بالضبط؟",
        options: [
          "يهدد بنشر المحتوى لمعارفي أو عائلتي",
          "يطلب شيئاً مقابل عدم النشر",
          "يهدد بإرسالها لجهة عملي أو دراستي",
          "شيء آخر",
        ],
      };
    case "money":
      return {
        question: "ما شكل الطلب المالي؟",
        options: ["طلب مبلغاً واحداً", "يطلب دفعات متكررة", "لم يحدد طلبه بوضوح بعد", "شيء آخر"],
      };
    case "hack":
      return {
        question: "ماذا يحدث في الحساب المخترَق الآن؟",
        options: [
          "غيّر بيانات الدخول ومنعني من الوصول",
          "ما زال يصل إلى الحساب",
          "سرق صوراً أو معلومات منه",
          "شيء آخر",
        ],
      };
    case "impersonation":
      return {
        question: "كيف ينتحل شخصيتك؟",
        options: [
          "أنشأ حساباً باسمي",
          "يتواصل مع أهلي ومعارفي منتحلاً شخصيتي",
          "ينشر محتوى منتحلاً شخصيتي",
          "شيء آخر",
        ],
      };
    case "harassment":
      return {
        question: "ما شكل التهديد أو الإزعاج؟",
        options: ["رسائل أو مكالمات متكررة", "تهديد بإيذاء جسدي", "تهديد بالإبلاغ كذبًا ضدي", "شيء آخر"],
      };
    default:
      return {
        question: "أوضح لي طبيعة التهديد بكلماتك",
        options: ["سأشرح بنفسي في خانة الكتابة"],
      };
  }
}

/** رسائل ترحيب المساعد — نص الافتتاح المعتمد في المواصفة */
export const GREETING_LINES: string[] = [
  "أهلًا بك في درعك 🛡️",
  "أنا هنا لمساعدتك في التعامل مع التهديدات الإلكترونية خطوة بخطوة.",
  "يمكنك الحصول على إرشادات أولًا دون تقديم بلاغ أو مشاركة هويتك.",
  "ما المشكلة التي تواجهها؟",
];

/** ردود استقبال قصيرة بعد كل إجابة — هادئة، بلا لوم، بلا وعود مطلقة */
export function ackFor(step: StepId, answer: string): string {
  switch (step) {
    case "incident":
      return "شكراً لثقتك. ما تمر به أصعب مما يبدو من الخارج، ولا ذنب لك في حدوثه. سنتعامل معه خطوة خطوة.";
    case "danger":
      return answer === "yes"
        ? "حسناً — سأتوقف قليلاً هنا لأمر مهم قبل أي شيء آخر."
        : answer === "no"
          ? "أخفتني هذه الإجابة. نكمل معاً بهدوء."
          : "من الطبيعي ألا تكون متأكداً. سأعطيك إرشادات احترازية قصيرة، ونكمل المحادثة.";
    case "published":
      return answer === "yes"
        ? "فهمت. نشر شيء لا يعني نهاية الأمر — هناك قنوات رسمية لإزالة المحتوى وسنمر عليها في خطتك."
        : "جيد أنك لم تنشر بعد — كل إجراء الآن أقوى وأسهل قبل أي نشر.";
    case "platform":
      return "تسجيل المنصة يساعدني أعطيك خطوات الإبلاغ الصحيحة عندها تحديداً.";
    case "nature":
      return "ملاحظة دقيقة — سأبني عليها خطواتك.";
    case "accounts":
      return answer === "no"
        ? "فهمت، سنضع تأمين الحساب في مقدمة خطتك."
        : answer === "partial"
          ? "سنثبّت وصولك أولًا ثم نغلق الأبواب على المتطفل."
          : "خبر جيد — التحكم بالحساب يسهّل التأمين كثيراً.";
    case "help":
      return "اختيار واضح. هذا ملخص ما جمعناه معاً — وقرارك بلا أي التزام.";
    default:
      return "تم.";
  }
}

/** خطوات تقبل النص الحر كإجابة مباشرة، وأي خطوات تتطلب اختيار الأزرار */
export function acceptsFreeText(step: StepId): boolean {
  return step === "incident" || step === "platform" || step === "nature";
}

/** رسالة عندما يكتب المستخدم نصاً في خطوة تتطلب اختياراً */
export const FREE_TEXT_FALLBACK =
  "سجّلت ملاحظتك وسأحفظها مع بلاغك إن جهّزته لاحقاً ✓ — لكن هذه الخطوة تحتاج اختياراً من الأزرار للمتابعة.";
