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

import { scanMessage, extractUrlsFromText } from "@/lib/scanner";

export type SocialPlatform = "instagram" | "twitter" | "tiktok" | "youtube";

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
};

/**
 * قائمة الحسابات الرسمية الافتراضية — نفس بيانات الكود الأصلي.
 * تُستخدم للتهيئة الأولية لقاعدة البيانات وكخطة احتياط إن كان الجدول فارغاً.
 */
export const FALLBACK_VERIFIED_ACCOUNTS: Record<SocialPlatform, string[]> = {
  instagram: ["cristiano", "nike", "netflix"],
  twitter: ["elonmusk", "google", "microsoft"],
  tiktok: ["charlidamelio", "khaby.lame"],
  youtube: ["MrBeast", "PewDiePie"],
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

  // Respect host boundaries: fakeinstagram.com is never instagram.com.
  // Mask protocol matches before collecting bare domains to avoid duplicates.
  const protocolRe = /(?:^|[^\p{L}\p{N}._@-])((?:https?:\/\/|www\.)[^\s<>"']+)/giu;
  const masked = text.replace(protocolRe, (wholeMatch: string, candidate: string) => {
    // replace callback arguments are (full match, capture 1, index, source)
    // so candidate is capture 1, NOT the numeric match index.
    push(candidate);
    return " ".repeat(wholeMatch.length);
  });
  const bareRe = /(?:^|[^\p{L}\p{N}._@-])((?:m\.youtube\.com|youtube\.com|youtu\.be|instagram\.com|twitter\.com|x\.com|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)\/[^\s<>"']+)/giu;
  let match: RegExpExecArray | null;
  while ((match = bareRe.exec(masked)) !== null) push(match[1]);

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
    if (u.username || u.password || !["http:", "https:"].includes(u.protocol)) return { original_url: rawUrl, platform: null, username: "" };
    host = u.hostname.toLowerCase().replace(/^www\./, "");
    path = u.pathname.replace(/\/+$/, ""); // إزالة الشرطات الطرفية
  } catch {
    return { original_url: rawUrl, platform: null, username: "" };
  }

  const segments = path.split("/").filter(Boolean);
  const last = segments.length ? segments[segments.length - 1] : "";

  try {
    if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      platform = "instagram";
      // استبعاد روابط المنشورات والاستكشاف — ليست ملفات شخصية
      if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) {
        username = decodeURIComponent(last);
      }
    } else if (host === "twitter.com" || host === "x.com" || host.endsWith(".x.com")) {
      platform = "twitter";
      if (segments.length === 1 && !NON_PROFILE_PATHS.has(last.toLowerCase())) {
        username = decodeURIComponent(last);
      }
    } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      platform = "tiktok";
      // الصيغة الرسمية: tiktok.com/@username — بعض الروابط تأتي بصيغة segments=["@username"]
      const candidate = last.startsWith("@") ? last.slice(1) : "";
      if (candidate) {
        username = decodeURIComponent(candidate);
      }
    } else if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
      platform = "youtube";
      if (host === "youtu.be") {
        // روابط youtu.be هي فيديوهات وليست قنوات — لا حساب يُتحقق منه
        username = "";
      } else if (segments.length >= 2 && ["c", "user", "channel"].includes(segments[0].toLowerCase())) {
        // /c/name أو /user/name — قناة؛ أما /channel/UCxxxx فهي معرّف تقني نعرضه كما هو
        username = decodeURIComponent(segments[1]);
      } else if (segments.length === 1 && last.startsWith("@")) {
        // المعرفات الحديثة: youtube.com/@handle
        username = decodeURIComponent(last.slice(1));
      }
    }
  } catch {
    return { original_url: rawUrl, platform: null, username: "" };
  }

  username = username.trim();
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
  const isOfficial = officialUsernames.includes(username.toLowerCase());

  // تحذير الحسابات قصيرة الاسم — نفس منطق الكود الأصلي: حساب جديد أو غير معروف
  const warning =
    !isOfficial && username.length < 3 ? "حساب جديد أو غير معروف" : null;

  return {
    original_url: "",
    platform,
    username,
    isVerified: isOfficial,
    status: isOfficial ? "official" : "unverified",
    warning,
    source,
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
    case "youtube":
      return `https://www.youtube.com/@${username}`;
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
  const allUrls = [...new Set([...extractSocialUrls(message), ...extractUrlsFromText(message)])].slice(0, 10);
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

  // Directory matches do not prove platform verification or whole-message safety.
  let score = 0;
  let note = "لا توجد روابط حسابات اجتماعية قابلة للمطابقة في هذه الرسالة";
  const unverified = details.filter((d) => !d.isVerified);
  if (details.length > 0 && unverified.length === 0) {
    score = 5;
    note = "الحسابات المذكورة مُدرجة في دليل درعك؛ هذا لا يثبت سلامة الرسالة أو توثيقها لحظياً من المنصة";
  } else if (unverified.length > 0) {
    score = 40;
    note = unverified.length === 1
      ? "حساب غير مُدرج في دليل درعك؛ هذا لا يثبت انتحال الهوية، فتأكد من المنصة نفسها"
      : `${unverified.length} حسابات غير مُدرجة في دليل درعك؛ تحقق منها في المنصات الرسمية`;
  }
  if (otherUrls.length > 0) {
    score = Math.max(score, 30);
    note += ` — يوجد ${otherUrls.length} رابط آخر غير مُفحوص هنا؛ افحصه قبل فتحه`;
  }
  const textRisk = scanMessage(message);
  if (textRisk.score >= 30) {
    score = Math.max(score, textRisk.score);
    note += " — يتضمن نص الرسالة مؤشرات احتيال تستدعي الحذر";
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
