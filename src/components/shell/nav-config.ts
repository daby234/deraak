import {
  BadgeCheck,
  BookOpen,
  BrainCircuit,
  BarChart3,
  ClipboardList,
  FileWarning,
  FolderLock,
  History,
  LayoutDashboard,
  LifeBuoy,
  LogIn,
  Megaphone,
  Radar,
  ScanSearch,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Siren,
  UserSearch,
  Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * تعريف مشاهد منصة درعك (CYBER GUARD) — وفق التحول لمنصة مساندة ضحايا الابتزاز:
 * التنقل الأساسي ستة عناصر (الرئيسية • أحتاج مساعدة الآن • متابعة بلاغ • خزانة
 * الأدلة • أدوات الحماية • التوعية الرقمية) وكل الأدوات الثانوية مجمّعة تحت
 * «أدوات الحماية» وتبقى مركّبة ومتاحة بروابطها القديمة كما هي.
 *
 * كل مشاهة تقابل قسم <section> موجود فعلياً في الصفحة الواحدة؛
 * التنقل يغيّر الهاش كما كان تماماً فلا تنكسر أي روابط قديمة أو عميقة.
 */
export type ViewId =
  | "dashboard"
  | "help"
  | "track"
  | "vault"
  | "tools"
  | "check"
  | "advanced"
  | "social-verify"
  | "accounts"
  | "reports"
  | "stats"
  | "tips"
  | "blackmail"
  | "ai"
  | "auth"
  | "admin"
  | "abuse-admin"
  | "security-admin"
  | "settings";

export interface NavItem {
  view: ViewId;
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  group: string;
  /** عنصر في التنقل الأساسي — يظهر أولاً في لوحة «المزيد» */
  primary?: boolean;
  /**
   * وحدة مخفية تماماً — لا تظهر في أي قائمة أو شريط تنقل ولا تُفتح
   * بروابط عميقة. وحدتان فقط بهذا الوصف، ولكل واحدة مفتاح بحث سري منفصل
   * وحالة جلسة مستقلة (فتح إحداهما لا يفتح الأخرى):
   *  - لوحة إدارة التوثيق (#admin): بجلسة إشرافية (admin/moderator + 2FA)
   *  - لوحة بلاغات الابتزاز (#abuse-admin): بجلسة إشرافية كذلك — منذ v3.3.6 لا
   *    توجد أي مفاتيح فتح في العميل، والرؤية من الخادم (/api/me/role)
   *  - بوابة الجهة الأمنية خارج الصفحة تماماً على /authority بمفتاحها المستقل.
   */
  hidden?: boolean;
}

/** إصدار المنصة المعروض في واجهة المستخدم (لوحة «المزيد») */
export { APP_VERSION } from "@/lib/version";

export const NAV_ITEMS: NavItem[] = [
  {
    view: "dashboard",
    href: "#top",
    label: "الرئيسية",
    description: "لست وحدك — درعك معك ضد الابتزاز الإلكتروني",
    icon: LayoutDashboard,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "help",
    href: "#help",
    label: "تجهيز البلاغ خطوة بخطوة",
    description: "نموذج إرشادي لتجهيز بلاغ الابتزاز بموافقتك",
    icon: Siren,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "track",
    href: "#track",
    label: "متابعة بلاغ",
    description: "تابع حالتك بالرقم المرجعي ورمز التتبع الخاص بك",
    icon: ClipboardList,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "vault",
    href: "#vault",
    label: "خزانة الأدلة",
    description: "احفظ لقطات الشاشة والمستندات بمفتاح جهازك وحدك",
    icon: FolderLock,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "tools",
    href: "#tools",
    label: "أدوات الحماية",
    description: "فحص الروابط والأرقام والحسابات وبلاغات المجتمع",
    icon: Wrench,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "tips",
    href: "#tips",
    label: "التوعية الرقمية",
    description: "درعك المعرفي — قواعد ذهبية وأخبار الاحتيال",
    icon: BookOpen,
    group: "الأساسي",
    primary: true,
  },
  {
    view: "settings",
    href: "#settings",
    label: "الإعدادات والملف الشخصي",
    description: "حسابك وهويتك المجهولة وتفضيلاتك",
    icon: Settings,
    group: "الأساسي",
    primary: true,
  },
  // ===== الدخول والحساب — اختياري كلياً: الإرشاد والفحص والبلاغ تعمل بلا حساب =====
  {
    view: "auth",
    href: "#auth",
    label: "الدخول والحساب",
    description: "تسجيل الدخول أو حساب جديد أو استعادته — واعتذار للمحظورين",
    icon: LogIn,
    group: "الأساسي",
  },
  // ===== أدوات الحماية الثانوية — متاحة كاملة، بعد الخدمة الأساسية =====
  {
    view: "check",
    href: "#check",
    label: "الفحص السريع",
    description: "افحص رابطاً أو رقماً أو رسالة فوراً",
    icon: ScanSearch,
    group: "أدوات الحماية",
  },
  {
    view: "advanced",
    href: "#advanced",
    label: "الفحص الشامل للروابط",
    description: "تحليل عميق للروابط بمعايير متعددة",
    icon: Radar,
    group: "أدوات الحماية",
  },
  {
    view: "social-verify",
    href: "#social-verify",
    label: "فاحص الحسابات",
    description: "هل الحساب رسمي أم منتحل؟ افحص الرسالة فوراً",
    icon: BadgeCheck,
    group: "أدوات الحماية",
  },
  {
    view: "accounts",
    href: "#accounts",
    label: "البحث عن حساب",
    description: "قاعدة توثيق الحسابات الرسمية",
    icon: UserSearch,
    group: "أدوات الحماية",
  },
  {
    view: "ai",
    href: "#ai",
    label: "DERAAK AI — المساعد الذكي",
    description: "المساعد الأساسي لمساندة ضحايا الابتزاز والتهديد الإلكتروني",
    icon: BrainCircuit,
    group: "أدوات الحماية",
  },
  {
    view: "reports",
    href: "#reports",
    label: "البلاغات المجتمعية",
    description: "أضف بلاغك وتصفّح تحذيرات الآخرين",
    icon: Megaphone,
    group: "أدوات الحماية",
  },
  {
    view: "stats",
    href: "#stats",
    label: "مركز العمليات",
    description: "إحصائيات حية للفحص والتهديدات",
    icon: BarChart3,
    group: "أدوات الحماية",
  },
  // ===== المسار الكلاسيكي — يبقى متاحاً بروابطه القديمة، خارج التنقل الأساسي =====
  {
    view: "blackmail",
    href: "#blackmail",
    label: "مركز بلاغات الابتزاز",
    description: "تقديم بلاغ ابتزاز ومتابعته والإرشادات وإدارة الأدلة",
    icon: History,
    group: "مسارات سابقة",
  },
  {
    view: "admin",
    href: "#admin",
    label: "لوحة إدارة التوثيق",
    description: "مراجعة وتوثيق البلاغات — محمية بمفتاح سري",
    icon: ShieldCheck,
    group: "النظام",
    hidden: true,
  },
  {
    view: "abuse-admin",
    href: "#abuse-admin",
    label: "لوحة بلاغات الابتزاز",
    description: "مراجعة البلاغات الخاصة والرد على أصحابها — محمية بمفتاح سري منفصل",
    icon: FileWarning,
    group: "النظام",
    hidden: true,
  },
  // ===== لوحة الأمن والإشراف v3.3 — محمية بالأدوار خادمياً (admin/moderator)
  // لا بمفتاح سري؛ غير مدرجة في أي قائمة، والوصول المباشر يفحص الدور في
  // الواجهة والخادم معاً — غير المصرّح له يرى «غير مصرّح» حصراً =====
  {
    view: "security-admin",
    href: "#security-admin",
    label: "لوحة الأمن والإشراف",
    description: "المستخدمون والأعلام والاعتذارات والتدقيق — للأدوار المصرّحة",
    icon: ShieldAlert,
    group: "النظام",
  },
];

export const NAV_GROUPS = [
  "الأساسي",
  "أدوات الحماية",
  "مسارات سابقة",
] as const;

/** العناصر الظاهرة في القوائم فقط — المخفية تُفتح بروتوكول القفل المزدوج */
export function visibleNavItems(): NavItem[] {
  return NAV_ITEMS.filter((n) => !n.hidden);
}

export function itemsByGroup(group: string): NavItem[] {
  return NAV_ITEMS.filter((n) => n.group === group && !n.hidden);
}

/** تحويل هاش الرابط إلى مشاهة — الهاش غير المعروف يعود للرئيسية */
export function viewFromHash(hash: string): ViewId {
  const id = hash.replace(/^#/, "").split("?", 1)[0];
  const found = NAV_ITEMS.find((n) => n.href === `#${id}`);
  return found ? found.view : "dashboard";
}

export function navItemForView(view: ViewId): NavItem {
  return NAV_ITEMS.find((n) => n.view === view) ?? NAV_ITEMS[0];
}
