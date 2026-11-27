/**
 * ثوابت مركز مكافحة الابتزاز الإلكتروني — نصوص عربية موحدة بين النموذج والتتبع والخزانة.
 * الحد من البيانات بالتصميم: لا حقول إلزامية تُعرِّف الضحية (اسم/رقم/عنوان).
 */

export const BLACKMAIL_CATEGORIES = [
  "تهديدات مباشرة",
  "ابتزاز مالي",
  "تهديد بنشر صور أو فيديو حميم",
  "اختراق حساب أو سرقة بيانات",
  "انتحال شخصية أو ملفات مزيفة",
  "حالة أخرى",
] as const;

export const BLACKMAIL_PLATFORMS = [
  "واتساب",
  "تيليجرام",
  "إنستغرام",
  "فيسبوك",
  "X (تويتر)",
  "تيك توك",
  "سناب شات",
  "رسائل SMS / مكالمات",
  "ألعاب أو تطبيقات أخرى",
  "لا أعرف",
] as const;

export const ASSISTANCE_TOPICS = [
  "استشارة أمنية — تأمين حساباتي وبياناتي",
  "إرشاد لحفظ الأدلة وتوثيقها",
  "الدعم النفسي والتشجير على التعامل مع الضغط",
  "سؤال عن خطوات الإبلاغ الرسمي",
  "موضوع آخر",
] as const;

export const CONTACT_PREFS = {
  none: "بدون تواصل — أتعامل مع الموضوع بنفسي",
  email: "بريد إلكتروني مؤقت / خاص",
  messenger: "تطبيق مراسلة (اسم مستخدم فقط)",
  inapp: "رسالة خاصة داخل المنصة عند توفرها",
} as const;

export type ContactPref = keyof typeof CONTACT_PREFS;

/** مراحل تتبع البلاغ — لا نعلن إرساله لأي جهة رسمية، ولا نزوّر حالة الاكتمال */
export const TRACK_STAGES = [
  {
    id: "received",
    label: "تم الاستلام",
    description: "وصل البلاغ إلى قاعدة البيانات المحمية وتولّد رقمه المرجعي.",
  },
  {
    id: "review",
    label: "قيد المراجعة",
    description: "فريق المراجعة يقرأ البلاغ ويرتّب أولوياته — قد نحتاج أدلة إضافية من خزانتك.",
  },
  {
    id: "action",
    label: "إجراء مطلوب / جارٍ التنسيق",
    description: "إن لزم إجراء منك (تأمين حساب، إبلاغ داخل المنصة) نطلبه عبر رسالة خاصة بالبلاغ.",
  },
  {
    id: "resolved",
    label: "مُعالج ومغلق",
    description: "تُغلق الحالة بعد انتهاء الإجراءات الممكنة مع حفظ خصوصيتك.",
  },
] as const;

/** إرشادات خزانة الأدلة — ما يستحق الحفظ وكيف */
export const EVIDENCE_CATEGORIES = [
  "لقطة شاشة",
  "صورة",
  "مستند",
  "رابط",
  "أخرى",
] as const;

export const VAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB لكل ملف
export const VAULT_MAX_FILES_PER_KEY = 24; // حد تخزين نسخة العرض
export const REPORT_MAX_ATTACHMENTS = 3;

export const ALLOWED_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
