import type { AssistantAnswers } from "./engine";
import type { Assessment } from "./assessment";

/**
 * مولّد خطة الحماية الشخصية — خطوات عملية من واقع الإجابات فقط،
 * مع روابط إرشاد رسمية معروفة ومستقرة، وتوضيح عاجل/مهم/متبع.
 * الخطة متاحة لصاحب الحالة دون تقديم أي بلاغ.
 */

export interface PlanStep {
  id: string;
  title: string;
  detail: string;
  urgency: "now" | "soon" | "later";
  /** رابط إرشاد رسمي مستقر — روابط نطاقات رسمية علوية معروفة فقط */
  link?: { label: string; href: string };
}

export interface ProtectionPlan {
  intro: string;
  steps: PlanStep[];
  note: string;
}

export const URGENCY_META: Record<PlanStep["urgency"], { label: string; cls: string }> = {
  now: { label: "عاجل — اليوم", cls: "border-red-500/50 bg-red-500/10 text-red-300" },
  soon: { label: "مهم — هذا الأسبوع", cls: "border-amber-400/50 bg-amber-400/10 text-amber-300" },
  later: { label: "متبع — عند توفّر الوقت", cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300" },
};

/** روابط الإبلاغ الرسمية حسب المنصة — نطاقات رسمية علوية ثابتة */
const PLATFORM_RESOURCES: Record<string, { label: string; href: string }> = {
  واتساب: { label: "إرشادات أمان واتساب الرسمية", href: "https://www.whatsapp.com/safety" },
  إنستغرام: { label: "مركز مساعدة إنستغرام الرسمي", href: "https://help.instagram.com" },
  فيسبوك: { label: "مركز مساعدة فيسبوك الرسمي", href: "https://www.facebook.com/help" },
  تيليجرام: { label: "الموقع الرسمي لتيليجرام", href: "https://telegram.org" },
  "تيك توك": { label: "مركز مساعدة تيك توك الرسمي", href: "https://support.tiktok.com" },
};

export function buildPlan(a: AssistantAnswers, assessment: Assessment): ProtectionPlan {
  const steps: PlanStep[] = [];
  const involvesPrivateContent =
    a.incidentType === "publish" || (a.threatNature ?? "").includes("نشر");

  // 1) القاعدة الذهبية الأولى في كل حالات الابتزاز
  steps.push({
    id: "no-pay",
    title: "لا تدفع ولا ترسل أي محتوى إضافي — مهما كان الضغط",
    detail:
      "الدفع أو الاستجابة لا يوقف المُبتزّ؛ يفتح الباب لطلبات جديدة ولا نهائية. الابتزاز ينهي نفسه حين يفقد المُبتزّ أداة الضغط، والاستجابة تمنحه أداة جديدة.",
    urgency: "now",
  });

  // 2) عدم المواجهة
  steps.push({
    id: "no-confront",
    title: "لا تواجه المُبتزّ ولا تناقشه بأسلوب غاضب",
    detail:
      "الغضب أو التهديد المضاد يزيد التصعيد ويُستخدم ضدك. حافظ على تواصل رسمي هادئ أو أوقف الرد كلياً — صمتك ليس اعترافاً ولا ضعفاً.",
    urgency: "now",
  });

  // 3) حفظ الأدلة — الأساس لأي إجراء لاحق
  steps.push({
    id: "preserve",
    title: "احفظ الأدلة كما هي — دون تعديل أو حذف",
    detail:
      "لقطة شاشة للرسائل والملف الشخصي وأوقاتها، ثم خزّنها في خزانة الأدلة بمفتاح جهازك. الأدلة الأصلية أقوى دائماً من النسخ المعدّلة.",
    urgency: "now",
    link: { label: "افتح خزانة الأدلة", href: "#vault" },
  });

  // 4) تأمين الحسابات إن كان هناك اختراق أو فقدان سيطرة أو طلب تأمين صريح
  if (a.incidentType === "hack" || a.incidentType === "impersonation" || a.helpWant === "secure") {
    const lost = a.accountsControl === "no" || a.accountsControl === "partial";
    steps.push({
      id: "secure-accounts",
      title: lost ? "استعد حسابك وغيّر كل بيانات الدخول من جهاز آمن" : "ثبّت أمان حسابك الآن",
      detail: lost
        ? "استخدم جهازاً آخر موثوقاً واتصالاً آمناً، وفعّل استعادة الحساب عبر المنصة نفسها، ثم غيّر كلمة المرور وسجّل الخروج من كل الأجهزة النشطة."
        : "غيّر كلمة المرور فوراً، وسجّل الخروج من كل الأجهزة النشطة، وراجع التطبيقات المرتبطة بالحساب وأزل غير المعروفة.",
      urgency: "now",
    });
    steps.push({
      id: "2fa",
      title: "فعّل التحقق بخطوتين على كل حساباتك المهمة",
      detail:
        "التحقق بخطوتين يغلق أهم أبواب الاختراق حتى لو تسرّبت كلمة المرور. ابدأ بالبريد ثم المنصة التي حدث فيها الحادث ثم البقية تدريجياً.",
      urgency: "soon",
      link: { label: "دليل التحقق بخطوتين لكل الخدمات", href: "https://2fa.directory" },
    });
  }

  // 5) حسب حالة النشر
  if (a.published === "yes") {
    steps.push({
      id: "takedown",
      title: "اطلب إزالة المحتوى المنشور عبر القنوات الرسمية للمنصة",
      detail:
        "بلّغ عن المنشور/الحساب من داخل التطبيق مباشرة (زر الإبلاغ)، واحفظ رقم الطلب. الإبلاغ الرسمي هو الطريق الوحيد للإزالة — لا وكيل خارجي يضمنها.",
      urgency: "now",
      link: a.platform && PLATFORM_RESOURCES[a.platform] ? PLATFORM_RESOURCES[a.platform] : undefined,
    });
    steps.push({
      id: "reputation",
      title: "أخبر دائرة صغيرة تثق بها قبل أن يسبقك الآخرون",
      detail:
        "سطر واحد صادق («تعرضت لابتزاز وجرى نشر شيء — تجاهلوا أي شيء مشبوه باسمي») يقلل أثر التهديد نفسه: المُبتزّ يفقد سلاح الفضيحة جزئياً.",
      urgency: "soon",
    });
  } else if (a.published === "unsure") {
    steps.push({
      id: "check-published",
      title: "تحقق بهدوء مما إذا كان شيئاً قد نُشر فعلاً",
      detail:
        "راجع الحسابات والمجموعات المرتبطة بمن حدث، واسأل شخصاً تثق به ليتابع معك — لكن دون مواجهة المُبتزّ أو سؤاله عن ذلك.",
      urgency: "soon",
    });
  }

  // 6) أدوات إزالة المحتوى الحميم الرسمية — عند وجود تهديد نشر محتوى خاص
  if (involvesPrivateContent) {
    steps.push({
      id: "ncii",
      title: "اطّلع على خدمتي الإزالة الرسميتين المجانيتين للمحتوى الحميم",
      detail:
        "StopNCII للبالغين 18+ (يبني بصمة رقمية للصورة دون رفعها للنشر) وTake It Down لمن هم تحت 18. كلتاهما رسميتان ومجانتان وتعملان دون إرسال الصورة نفسها.",
      urgency: "soon",
      link: { label: "StopNCII.org (18+)", href: "https://stopncii.org" },
    });
    steps.push({
      id: "takeitdown",
      title: "إن كنت تحت 18 عاماً — خدمة Take It Down مخصصة لحالتك",
      detail:
        "خدمة رسمية تساعد في إزالة صور الأشخاص تحت 18 عاماً من المنصات الكبرى، دون الحاجة لإرسال الصورة لأي شخص، ويمكنك الاستعانة ببالغ تثق به فيها.",
      urgency: "soon",
      link: { label: "Take It Down (تحت 18)", href: "https://takeitdown.ncmec.org" },
    });
    steps.push({
      id: "trusted-adult",
      title: "لا تحمل هذا وحدك — شارك شخصاً تثق به",
      detail:
        "مشاركة شخص موثوق (قريب صديق مرشد) ليست فضيحة ولا إضعافاً — هي خطوة حماية موثوقة فعلياً، ومن حقك اختيار من يخبر ومن لا تخبره.",
      urgency: "later",
    });
  }

  // 7) الإبلاغ عبر المنصة نفسها
  const platformRes = a.platform ? PLATFORM_RESOURCES[a.platform] : undefined;
  steps.push({
    id: "platform-report",
    title: a.platform ? `بلّغ داخل ${a.platform} عن الحساب والرسائل` : "بلّغ داخل المنصة التي حدث فيها الحادث",
    detail:
      "زر الإبلاغ داخل التطبيق يوثق الحالة عند مالك المنصة ويساعد على تقييد الحساب المسيء — أبلغ حتى لو أوقفت الحساب، فالسجل يحميك وحمى غيرك.",
    urgency: "soon",
    link: platformRes,
  });

  // 8) الأمان الجسدي — فقط عند وجود خطر
  if (assessment.category === "urgent") {
    steps.push({
      id: "physical-safety",
      title: "سلامتك الجسدية أولاً — قبل كل خطوة رقمية",
      detail:
        "ابقَ في مكان آمن، وشارك شخصاً تثق به ما يحدث فوراً، وإن شعرت بخطر حقيقي على حياتك فتواصل مع جهات الطوارئ المحلية المتاحة لك. لا نستطيع الاتصال بالطوارئ نيابةً عنك.",
      urgency: "now",
    });
  }

  // 9) خطوة متابعة
  steps.push({
    id: "keep-following",
    title: "لا تعطِ المُبتزّ معلومات جديدة عنك من أي نوع",
    detail:
      "أوقف الردود الشخصية، وراجع إعدادات خصوصية حساباتك (من يرى منشوراتك وقوائمك)، وأخبر دائرك المقربة بألا يشاركوا معلومات عنك مع الغرباء.",
    urgency: "later",
  });

  return {
    intro:
      assessment.category === "urgent"
        ? "خطتك أدناه تبدأ بحماية سلامتك الشخصية ثم الجانب الرقمي — الطبّق بترتيب العاجل أولى وبدون ضغط على نفسك."
        : "خطتك أدناه مبنية على إجاباتك أنت فقط — ابدأ بالعاجل، وأنجز المتبع على مهلك، وتقدّم بطلب بلاغ متى أردت.",
    steps,
    note:
      "لا يمكن لأي جهة أن تضمن إزالة محتوى منشور أو ملاحقة المُبتزّ — لكن هذه الخطوات تقلل الضرر الفعلي وتحمي حساباتك وخصوصيتك مستقبلاً. هذه الخطة إرشادية وليست أمراً إلزامياً؛ أنت من يقرر ما يناسبه.",
  };
}
