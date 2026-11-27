import type { AssistantAnswers } from "./engine";

/**
 * التقييم الأولي للحالة — قواعد سلامة حتمية شفافة (بلا ذكاء اصطناعي في قرارات
 * التصعيد الحرجة): كل تصنيف مربوط بعوامل قالها صاحب البلاغ بنفسه، ويُعرض
 * القائمة أمامه. ليس حكماً قانونياً ولا يحدد ذنب أي طرف.
 */

export type AssessmentCategory = "guidance" | "specialist" | "urgent";

export interface Assessment {
  category: AssessmentCategory;
  title: string;
  description: string;
  /** العوامل التي بُني عليها التوصية — من إجابات المستخدم حصراً */
  factors: string[];
  disclaimer: string;
}

export const ASSESSMENT_DISCLAIMER =
  "هذا تقييم أولي آلي مبني على إجاباتك في المحادثة فقط — وليس حكماً قانونياً أو أمنياً نهائياً ولا يحدد ذنب أي طرف. القرار النهائي دائماً لمراجع بشري مختص.";

const LABELS: Record<AssessmentCategory, { title: string; description: string }> = {
  guidance: {
    title: "يحتاج إلى إرشادات حماية",
    description:
      "حالتك تمر بمرحلة يمكن التعامل معها بخطوات ذاتية منظمة. خطة الحماية التالية تغطي أهم الإجراءات، ويمكنك طلب بلاغ رسمي في أي وقت إن تغيّر الوضع.",
  },
  specialist: {
    title: "يحتاج إلى مراجعة مختص",
    description:
      "توجد في حالتك عناصر تستحق مراجعة فريقنا المختص: تهديد متقدم أو نشر فعلي أو حساب خارج سيطرتك. ننصح بتجهيز بلاغ بعد تطبيق خطوات التأمين العاجلة.",
  },
  urgent: {
    title: "يحتاج إلى تدخل عاجل بسبب خطر مباشر",
    description:
      "أفادتَ بوجود خطر مباشر على سلامتك. سلامتك الشخصية أولاً قبل أي خطوة رقمية — راجع إرشادات الأمان الفورية ثم طبّق الخطة بمساعدة شخص تثق به.",
  },
};

export function assessAnswers(a: AssistantAnswers): Assessment {
  const factors: string[] = [];

  if (a.danger === "yes") factors.push("أفادتَ بوجود خطر مباشر على سلامتك الآن");
  if (a.danger === "unsure") factors.push("لست متأكداً من وجود خطر مباشر");

  const nature = a.threatNature ?? "";
  if (nature.includes("إيذاء") || nature.includes("جسدي")) {
    factors.push("ذكري تهديداً بالإيذاء الجسدي");
  }
  if (nature.includes("عائلتي") || nature.includes("أهلي") || nature.includes("معارفي")) {
    factors.push("تهديد بإشراك العائلة أو المعارف");
  }
  if (a.incidentType === "publish" || nature.includes("نشر")) {
    factors.push("تهديد بنشر محتوى خاص");
  }
  if (a.incidentType === "money" || nature.includes("مقابل") || nature.includes("دفعات")) {
    factors.push("طلب مالي أو مقابل مقابل عدم النشر");
  }
  if (a.published === "yes") factors.push("تم نشر أو توزيع محتوى فعلاً");
  if (a.published === "unsure") factors.push("عدم التأكد من حالة النشر");
  if (a.incidentType === "hack") {
    factors.push(a.accountsControl === "yes" ? "حساب مخترَق لكنك ما زلت متحكماً" : "حساب مخترَق خارج السيطرة");
  }
  if (a.incidentType === "impersonation") factors.push("انتحال شخصية نشط");

  // ===== قواعد السلامة الحتمية — تصعيد الخطر المباشر لا يُترك للذكاء الاصطناعي =====
  const physicalRisk =
    a.danger === "yes" ||
    (a.danger === "unsure" && (nature.includes("إيذاء") || nature.includes("جسدي")));

  if (physicalRisk) {
    return {
      category: "urgent",
      ...LABELS.urgent,
      factors,
      disclaimer: ASSESSMENT_DISCLAIMER,
    };
  }

  const specialist =
    a.published === "yes" ||
    a.incidentType === "money" ||
    a.incidentType === "impersonation" ||
    (a.incidentType === "hack" && a.accountsControl !== "yes") ||
    nature.includes("عائلتي") ||
    nature.includes("أهلي");

  if (specialist) {
    return {
      category: "specialist",
      ...LABELS.specialist,
      factors,
      disclaimer: ASSESSMENT_DISCLAIMER,
    };
  }

  return {
    category: "guidance",
    ...LABELS.guidance,
    factors,
    disclaimer: ASSESSMENT_DISCLAIMER,
  };
}
