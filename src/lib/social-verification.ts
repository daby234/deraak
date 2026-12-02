/**
 * محرك التحقق من الحسابات الرسمية «أوسرة وورم» (OsraWorm Verification Engine)
 * ---------------------------------------------------------------------------
 * مبني على كود المستخدم المرسل (app.js) ومحوَّل إلى معمارية درعك:
 *  - extractSocialUrls: استخراج روابط المنصات الاجتماعية من نص الرسالة
 *  - parseSocialLink:   تحديد المنصة + اسم المستخدم من أي رابط
 *  - verifyAccount:     التحقق من قائمة الحسابات الرسمية (تُمرَّر جاهزة من قاعدة
 *                       بيانات درعك الحقيقية — جدول VerifiedAccount — بنفس
 *                       نمط scanner.ts النقي الذي لا يلمس قاعدة البيانات مباشرة)
 */

export const SOCIAL_PLATFORMS = ["instagram", "twitter", "tiktok", "youtube", "facebook", "linkedin", "snapchat", "telegram", "reddit", "threads", "pinterest", "twitch"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export interface SocialLinkInfo {
  original_url: string;
  platform: SocialPlatform | null;
  username: string;
}

export interface AccountVerdict extends SocialLinkInfo {
  isVerified: boolean;
  status: "official" | "unverified";
  warning: string | null;
  source: string;
  lastChecked: string; // ISO timestamp
}

/** بيانات عرض لكل منصة (الواجهة تستخدمها لعرض الاسم والأيقونة) */
export const PLATFORM_META: Record<
  SocialPlatform,
  { label: string; emoji: string }
> = {
  instagram: { label: "انستقرام", emoji: "📸" },
  twitter: { label: "إكس (تويتر)", emoji: "🐦" },
  tiktok: { label: "تيك توك", emoji: "🎵" },
  youtube: { label: "يوتيوب", emoji: "▶️" },
  facebook: { label: "فيسبوك", emoji: "📘" },
  linkedin: { label: "لينكدإن", emoji: "💼" },
  snapchat: { label: "سناب شات", emoji: "👻" },
  telegram: { label: "تيليجرام", emoji: "✈️" },
  reddit: { label: "ريديت", emoji: "👽" },
  threads: { label: "ثريدز", emoji: "🧵" },
  pinterest: { label: "بنترست", emoji: "📌" },
  twitch: { label: "تويتش", emoji: "🎮" },
};

/**
 * قائمة الحسابات الرسمية الافتراضية — نفس بيانات الكود الأصلي.
 * تُستخدم للتهيئة الأولية لقاعدة البيانات وكخطة احتياط إن كان الجدول فارغاً.
 */
export const FALLBACK_VERIFIED_ACCOUNTS: Record<SocialPlatform, string[]> = {
  instagram: ["cristiano", "nike", "netflix", "instagram", "nasa"],
  twitter: ["elonmusk", "google", "microsoft", "NASA", "YouTube"],
  tiktok: ["charlidamelio", "khaby.lame", "tiktok"],
  youtube: ["MrBeast", "PewDiePie", "YouTube", "NASA"],
  facebook: ["facebook", "netflix", "nasa"],
  linkedin: ["microsoft", "google", "linkedin"],
  snapchat: ["snapchat"],
  telegram: ["telegram"],
  reddit: ["reddit"],
  threads: ["instagram"],
  pinterest: ["pinterest"],
  twitch: ["twitch"],
};

/* ------------------------------------------------------------------ */
/* 1. استخراج الروابط من النص                                          */
/* ------------------------------------------------------------------ */

export function extractSocialUrls(text: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];

  const push = (m: string) => {
    const cleaned = m.replace(/[.,;:!؟)\]}]+$/, "");
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      urls.push(cleaned);
    }
  };

  // المرحلة 1 — الروابط ذات البروتوكول (نمط الكود الأصلي)
  const protocolRe = /(https?:\/\/[^\s]+)|(www\.[^\s]+)/gi;
  let masked = text;
  let m: RegExpExecArray | null;
  while ((m = protocolRe.exec(text)) !== null) {
    push(m[0]);
    // إخفاء المُلتقط ليعاد التقاطه كنطاق مجرد دون تكرار
    masked = masked.replace(m[0], " ".repeat(m[0].length));
  }

  // المرحلة 2 — النطاقات المجردة للمنصات المدعومة فقط، شائعة في SMS/واتساب:
  // «instagram.com/fake.win لاستلام جائزتك» دون https://
  // Require a true domain boundary. Without it, "evilinstagram.com/nasa"
  // could be sliced into a trusted-looking "instagram.com/nasa".
  const bareRe =
    /(^|[\s("'“«])((?:m\.youtube\.com|youtube\.com|youtu\.be|instagram\.com|twitter\.com|x\.com|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com|facebook\.com|fb\.com|linkedin\.com|snapchat\.com|t\.me|telegram\.me|reddit\.com|threads\.net|threads\.com|pinterest\.com|twitch\.tv)\/[^\s]+)/gi;
  while ((m = bareRe.exec(masked)) !== null) {
    push(m[2]);
  }

  return urls.slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* 2. تحليل الرابط: المنصة + اسم المستخدم                              */
/* ------------------------------------------------------------------ */

/** مسارات ليست ملفات شخصية — تستبعد حتى لا نُحسب منشوراً كحساب */
const NON_PROFILE_PATHS = new Set([
  "p", "reel", "reels", "explore", "stories", "tv", "post", "posts",
  "watch", "shorts", "playlist", "results", "search", "home", "i",
  "feed", "notifications", "messages", "settings", "login",
]);

export function parseSocialLink(rawUrl: string): SocialLinkInfo {
  let platform: SocialPlatform | null = null;
  let username = "";

  let host = "";
  let path = "";
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : "https://" + rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Invalid URL scheme");
    if (u.username || u.password || u.port) throw new Error("Unexpected URL authority");
    host = u.hostname.toLowerCase().replace(/^www\./, "");
    path = u.pathname.replace(/\/+$/, ""); // إزالة الشرطات الطرفية
  } catch {
    return { original_url: rawUrl, platform: null, username: "" };
  }

  const segments = path.split("/").filter(Boolean);
  const last = segments.length ? segments[segments.length - 1] : "";

  if (host === "instagram.com" || host === "m.instagram.com") {
    platform = "instagram";
    // استبعاد روابط المنشورات والاستكشاف — ليست ملفات شخصية
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) {
      username = last;
    }
  } else if (host === "twitter.com" || host === "mobile.twitter.com" || host === "x.com" || host === "mobile.x.com") {
    platform = "twitter";
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) {
      username = last;
    }
  } else if (host === "tiktok.com" || host === "m.tiktok.com" || host === "www.tiktok.com") {
    platform = "tiktok";
    // الصيغة الرسمية: tiktok.com/@username — بعض الروابط تأتي بصيغة segments=["@username"]
    const candidate = last.startsWith("@") ? last.slice(1) : "";
    if (candidate && segments.length === 1) {
      username = candidate;
    }
  } else if (host === "facebook.com" || host === "m.facebook.com" || host === "fb.com") {
    platform = "facebook";
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) username = last;
  } else if (host === "linkedin.com") {
    platform = "linkedin";
    if (segments.length === 2 && ["company", "in", "school"].includes(segments[0].toLowerCase())) username = last;
  } else if (host === "snapchat.com") {
    platform = "snapchat";
    if (segments.length === 2 && segments[0].toLowerCase() === "add") username = last;
  } else if (host === "t.me" || host === "telegram.me") {
    platform = "telegram";
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase()) && !last.startsWith("+")) username = last;
  } else if (host === "reddit.com" || host === "old.reddit.com") {
    platform = "reddit";
    if (segments.length === 2 && ["user", "u"].includes(segments[0].toLowerCase())) username = last;
  } else if (host === "threads.net" || host === "threads.com") {
    platform = "threads";
    if (segments.length === 1 && last.startsWith("@")) username = last.slice(1);
  } else if (host === "pinterest.com") {
    platform = "pinterest";
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) username = last;
  } else if (host === "twitch.tv") {
    platform = "twitch";
    if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) username = last;
  } else if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    platform = "youtube";
    if (host === "youtu.be") {
      // روابط youtu.be هي فيديوهات وليست قنوات — لا حساب يُتحقق منه
      username = "";
    } else if (segments.length >= 2 && ["c", "user", "channel"].includes(segments[0].toLowerCase())) {
      // /c/name أو /user/name — قناة؛ أما /channel/UCxxxx فهي معرّف تقني نعرضه كما هو
      username = segments[1];
    } else if (segments.length === 1 && last.startsWith("@")) {
      // المعرفات الحديثة: youtube.com/@handle
      username = last.slice(1);
    }
  }

  // Reject encoded separators, control chars and dangerous or ambiguous handles.
  try { username = decodeURIComponent(username).trim(); } catch { username = ""; }
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(username)) username = "";
  // منصة معروفة بدون حساب شخصي (منشور/فيديو) → تُعامل كرابط عادي
  return { original_url: rawUrl, platform: username ? platform : null, username };
}

/* ------------------------------------------------------------------ */
/* 3. محرك التحقق                                                      */
/* ------------------------------------------------------------------ */

/**
 * التحقق من حساب واحد مقابل قائمة الحسابات الرسمية.
 * officialUsernames تُمرَّر بأحرف صغيرة (المطابقة غير حساسة لحالة الأحرف
 * لأن أسماء المنصات لا تفرّق بين الكبير والصغير).
 */
export function verifyAccount(
  platform: SocialPlatform,
  username: string,
  officialUsernames: string[],
  source = "OsraWorm Internal DB"
): AccountVerdict {
  const isOfficial = officialUsernames.some((name) => name.toLowerCase() === username.toLowerCase());

  // تحذير الحسابات قصيرة الاسم — نفس منطق الكود الأصلي: حساب جديد أو غير معروف
  const warning = !isOfficial ? "غير موجود في دليل درعك؛ لا نستطيع إثبات هويته أو أنه مزيف." : null;

  return {
    original_url: "",
    platform,
    username,
    isVerified: isOfficial,
    status: isOfficial ? "official" : "unverified",
    warning,
    source: isOfficial ? source : "دليل درعك (لا يوجد تطابق)",
    lastChecked: new Date().toISOString(),
  };
}

export interface MessageAnalysisSummary {
  score: number; // 0-100 — نفس مقياس درعك
  verdict: "safe" | "suspicious" | "dangerous";
  note: string;
}

export interface MessageAnalysis {
  success: boolean;
  links_found: number; // كل الروابط المكتشفة (بما فيها غير الاجتماعية)
  social_found: number;
  other_urls: string[]; // روابط ليست من المنصات المدعومة — تحتاج فحص الرابط الشامل
  details: AccountVerdict[];
  summary: MessageAnalysisSummary;
}

/** بيانات الحساب الموثق للعرض العام — بلا معرّفات داخلية (لـ /api/verified-accounts والبحث) */
export interface VerifiedAccountPublic {
  platform: SocialPlatform;
  username: string;
  displayName: string | null;
  source: string;
  createdAt: string; // ISO — فارغة في وضع الاحتياط
}

/** رابط الملف الشخصي الرسمي للمنصة — للحسابات المسجلة في القاعدة (كلها حقيقية) */
export function officialProfileUrl(platform: SocialPlatform, username: string): string {
  switch (platform) {
    case "instagram":
      return `https://www.instagram.com/${username}/`;
    case "twitter":
      return `https://x.com/${username}`;
    case "tiktok":
      return `https://www.tiktok.com/@${username}`;
    case "youtube": return `https://www.youtube.com/@${username}`;
    case "facebook": return `https://www.facebook.com/${username}`;
    case "linkedin": return `https://www.linkedin.com/company/${username}`;
    case "snapchat": return `https://www.snapchat.com/add/${username}`;
    case "telegram": return `https://t.me/${username}`;
    case "reddit": return `https://www.reddit.com/user/${username}`;
    case "threads": return `https://www.threads.com/@${username}`;
    case "pinterest": return `https://www.pinterest.com/${username}`;
    case "twitch": return `https://www.twitch.tv/${username}`;
  }
}

/**
 * التحليل الكامل لرسالة: استخراج → تحليل → تحقق → حكم إجمالي.
 * verifiedByPlatform: خريطة المنصة ← أسماء رسمية (أحرف صغيرة).
 */
export function analyzeMessage(
  message: string,
  verifiedByPlatform: Record<SocialPlatform, string[]>
): MessageAnalysis {
  const allUrls = extractSocialUrls(message);
  const details: AccountVerdict[] = [];
  const otherUrls: string[] = [];

  for (const url of allUrls) {
    const { platform, username } = parseSocialLink(url);
    if (platform && username) {
      const verdict = verifyAccount(platform, username, verifiedByPlatform[platform] ?? []);
      verdict.original_url = url;
      details.push(verdict);
    } else {
      otherUrls.push(url);
    }
  }

  // الحكم الإجمالي — نفس عتبات درعك: مشبوه ≥30، خطر ≥65
  let score = 0;
  let note = "لا توجد روابط حسابات اجتماعية في هذه الرسالة — لا شيء يُتحقق منه";
  const unverified = details.filter((d) => !d.isVerified);
  // The directory is curated, not a live platform verification API.

  if (details.length > 0 && unverified.length === 0) {
    // A directory match cannot validate the entire message or guarantee
    // that the person who sent a link controls that linked account.
    score = 30;
    note = "الحسابات مدرجة في دليل درعك، لكن هذا لا يثبت سلامة الرسالة أو مرسلها؛ تحقّق قبل التفاعل";
  } else if (unverified.length > 0) {
    // Lack of a directory match is NOT evidence of fraud or high threat.
    score = 30;
    note = unverified.length === 1
      ? "هوية الحساب غير مؤكدة في دليل درعك؛ تحقق عبر موقع الجهة الرسمي"
      : `${unverified.length} حسابات لا يمكن تأكيد هويتها من دليل درعك؛ لا يعني ذلك أنها مزيفة`;
  }

  const verdict: MessageAnalysisSummary["verdict"] =
    score >= 65 ? "dangerous" : score >= 30 ? "suspicious" : "safe";

  return {
    success: true,
    links_found: allUrls.length,
    social_found: details.length,
    other_urls: otherUrls,
    details,
    summary: { score, verdict, note },
  };
}
