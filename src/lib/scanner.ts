/**
 * محرك الفحص الذكي لتطبيق «درعك»
 * يحلل الروابط وأرقام الهواتف ونصوص الرسائل ويكشف مؤشرات الانتحال وسرقة البيانات.
 * الدوال نقية (Pure) وبدون اعتماد على قاعدة البيانات — البحث المجتمعي يُمرَّر كمعامل.
 */

export type ScanKind = "url" | "phone" | "message";
export type Verdict = "safe" | "suspicious" | "dangerous";
export type CheckSeverity = "high" | "medium" | "low" | "info";

export interface ScanCheck {
  id: string;
  title: string;
  detail?: string;
  severity: CheckSeverity;
  points: number;
}

export interface CommunityInfo {
  count: number;
  categories: string[];
}

export interface ScanResult {
  kind: ScanKind;
  input: string;
  score: number; // 0-100
  verdict: Verdict;
  checks: ScanCheck[];
  positives: string[];
  advice: string[];
  community?: CommunityInfo;
}

/* ------------------------------------------------------------------ */
/* أدوات مساعدة عامة                                                   */
/* ------------------------------------------------------------------ */

const VERDICT_THRESHOLDS = { dangerous: 65, suspicious: 30 } as const;

export function normalizeDigits(str: string): string {
  return str
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function verdictFromScore(score: number, communityCount = 0): Verdict {
  if (communityCount >= 3) return "dangerous";
  if (score >= VERDICT_THRESHOLDS.dangerous) return "dangerous";
  if (score >= VERDICT_THRESHOLDS.suspicious) return "suspicious";
  return "safe";
}

/* ------------------------------------------------------------------ */
/* فحص الروابط والصفحات                                                */
/* ------------------------------------------------------------------ */

// نطاقات مختصرة تخفي الوجهة الحقيقية
const URL_SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "cutt.ly", "cutt.us", "t.co", "is.gd", "goo.gl",
  "ow.ly", "buff.ly", "rebrand.ly", "shorturl.at", "rb.gy", "gg.gg", "tiny.cc",
  "bit.do", "s.id", "lnkd.in", "shorte.st", "adf.ly", "bl.ink", "trib.al",
  "u.to", "clck.ru", "x.gd", "linktr.ee", "t.ly", "shorter.me", "v.gd", "ouo.io",
]);

// امتدادات نطاقات عالية الخطورة (شائعة جداً في التصيّد)
const HIGH_RISK_TLDS = new Set([
  "tk", "ml", "ga", "cf", "gq", "xyz", "top", "buzz", "click", "icu", "cfd",
  "work", "loan", "date", "faith", "review", "zip", "mov", "monster", "quest",
]);

// امتدادات متوسطة الخطورة
const MEDIUM_RISK_TLDS = new Set([
  "info", "link", "live", "rest", "fit", "sbs", "cam", "cyou", "bar", "gdn",
  "wang", "space", "website", "online", "site", "shop", "store", "kim", "mom",
  "party", "streaming", "country",
]);

// كلمات شائعة في روابط التصيّد
const PHISHING_KEYWORDS: Array<{ t: string; w: number }> = [
  { t: "login", w: 12 }, { t: "log-in", w: 12 }, { t: "signin", w: 12 },
  { t: "sign-in", w: 12 }, { t: "verify", w: 12 }, { t: "verification", w: 10 },
  { t: "secure", w: 10 }, { t: "security", w: 8 }, { t: "account", w: 8 },
  { t: "update", w: 8 }, { t: "confirm", w: 10 }, { t: "password", w: 12 },
  { t: "passwd", w: 12 }, { t: "wallet", w: 12 }, { t: "otp", w: 14 },
  { t: "auth", w: 8 }, { t: "billing", w: 10 }, { t: "invoice", w: 8 },
  { t: "payment", w: 8 }, { t: "checkout", w: 6 }, { t: "gift", w: 8 },
  { t: "bonus", w: 8 }, { t: "winner", w: 10 }, { t: "prize", w: 10 },
  { t: "claim", w: 8 }, { t: "refund", w: 10 }, { t: "unlock", w: 12 },
  { t: "recover", w: 12 }, { t: "reset", w: 6 }, { t: "suspended", w: 14 },
  { t: "limited", w: 10 }, { t: "alert", w: 6 }, { t: "kyc", w: 14 },
  { t: "identity", w: 10 },
];

// نطاقات موثوقة تُستثنى من فحص الكلمات
const TRUSTED_DOMAINS = [
  "google.com", "youtube.com", "apple.com", "icloud.com", "microsoft.com",
  "live.com", "amazon.com", "amazon.sa", "github.com", "wikipedia.org",
  "whatsapp.com", "instagram.com", "x.com", "twitter.com", "facebook.com",
  "linkedin.com", "netflix.com", "snapchat.com", "tiktok.com", "z.ai",
  "gov.sa", "edu.sa", "chatglm.cn",
];

interface Brand {
  name: string;
  tokens: string[];
  official: string[];
}

// علامات معروفة في السوق الخليجي/السعودي ونطاقاتها الرسمية
export const BRANDS: Brand[] = [
  { name: "أبشر", tokens: ["absher"], official: ["absher.sa"] },
  { name: "بنك الراجحي", tokens: ["alrajhi", "rajhi"], official: ["alrajhibank.com.sa", "rajhitadawul.com", "alrajhi.com"] },
  { name: "STC", tokens: ["stc"], official: ["stc.com.sa", "stc.com.bh", "stc.com.kw", "stcpay.com.sa"] },
  { name: "stc pay", tokens: ["stcpay"], official: ["stcpay.com.sa"] },
  { name: "البنك الأهلي SNB", tokens: ["snb", "alahli"], official: ["snb.com.sa", "alahli.com"] },
  { name: "بنك الرياض", tokens: ["riyadbank", "riyad"], official: ["riyadbank.com"] },
  { name: "بنك ساب", tokens: ["sabb"], official: ["sabb.com"] },
  { name: "بنك الإمارات دبي الوطني", tokens: ["emiratesnbd"], official: ["emiratesnbd.com"] },
  { name: "بنك QNB", tokens: ["qnb"], official: ["qnb.com", "qnb.com.qa"] },
  { name: "موبايلي", tokens: ["mobily"], official: ["mobily.com.sa"] },
  { name: "زين", tokens: ["zain"], official: ["zain.com", "sa.zain.com", "kw.zain.com"] },
  { name: "نون", tokens: ["noon"], official: ["noon.com", "noon.com.sa"] },
  { name: "أمازون", tokens: ["amazon"], official: ["amazon.com", "amazon.sa"] },
  { name: "أبل", tokens: ["apple", "icloud"], official: ["apple.com", "icloud.com"] },
  { name: "باي بال", tokens: ["paypal"], official: ["paypal.com"] },
  { name: "واتساب", tokens: ["whatsapp"], official: ["whatsapp.com"] },
  { name: "تيليجرام", tokens: ["telegram"], official: ["telegram.org"] },
  { name: "تمارا", tokens: ["tamara"], official: ["tamara.co"] },
  { name: "تابي", tokens: ["tabby"], official: ["tabby.ai"] },
  { name: "urpay", tokens: ["urpay"], official: ["urpay.sa"] },
  { name: "سلة", tokens: ["salla"], official: ["salla.sa", "salla.com"] },
  { name: "زد", tokens: ["zid"], official: ["zid.sa"] },
  { name: "أرامكو", tokens: ["aramco"], official: ["aramco.com"] },
  { name: "توكلنا", tokens: ["tawakkalna"], official: ["tawakkalna.sa"] },
  { name: "قوى", tokens: ["qiwa"], official: ["qiwa.sa"] },
  { name: "هيئة الزكاة والضريبة", tokens: ["zatca"], official: ["zatca.gov.sa"] },
  { name: "التأمينات GOSI", tokens: ["gosi"], official: ["gosi.gov.sa"] },
  { name: "أرامكس", tokens: ["aramex"], official: ["aramex.com"] },
  { name: "DHL", tokens: ["dhl"], official: ["dhl.com"] },
  { name: "سمسا", tokens: ["smsa"], official: ["smsaexpress.com"] },
  { name: "كريم", tokens: ["careem"], official: ["careem.com"] },
  { name: "هنقرستيشن", tokens: ["hungerstation"], official: ["hungerstation.com"] },
  { name: "جاهز", tokens: ["jahez"], official: ["jahez.net"] },
];

const EXECUTABLE_EXTENSIONS = [
  ".exe", ".scr", ".apk", ".bat", ".cmd", ".msi", ".zip", ".rar", ".7z", ".iso",
];

export function extractHost(input: string): string | null {
  try {
    let raw = input.trim();
    if (!/^https?:\/\//i.test(raw)) raw = "http://" + raw;
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function scanUrl(
  input: string,
  community?: CommunityInfo
): ScanResult {
  const checks: ScanCheck[] = [];
  const positives: string[] = [];
  const trimmed = input.trim();

  let raw = trimmed;
  if (!/^https?:\/\//i.test(raw)) raw = "http://" + raw;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      kind: "url", input: trimmed, score: 40, verdict: "suspicious",
      checks: [{ id: "invalid", title: "الرابط غير صالح أو غير مكتمل",
        detail: "تأكد من نسخ الرابط كاملاً بدون مسافات زائدة", severity: "medium", points: 40 }],
      positives: [],
      advice: ["لا تفتح روابط غير مكتملة أو غريبة الشكل", "تأكد من الرابط من مصدره الأصلي قبل المتابعة"],
    };
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const labels = host.split(".").filter(Boolean);
  const tokens = host.split(/[.\-_]/).filter(Boolean);
  const tld = labels[labels.length - 1] ?? "";
  const path = url.pathname.toLowerCase();

  const isTrusted = TRUSTED_DOMAINS.some(
    (d) => host === d || host.endsWith("." + d)
  );
  if (isTrusted) positives.push("ينتمي لنطاق معروف وموثوق");

  // 1) عنوان IP بدلاً من نطاق
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    checks.push({ id: "ip-host", title: "يستخدم عنوان IP بدلاً من اسم نطاق",
      detail: "المواقع الشرعية لا تخفي هويتها خلف عناوين IP", severity: "high", points: 40 });
  }

  // 2) ترميز Punycode (انتحال الحروف)
  if (labels.some((l) => l.startsWith("xn--"))) {
    checks.push({ id: "punycode", title: "يستخدم ترميز Punycode لانتحال حروف",
      detail: "أسلوب شائع لتقليد نطاقات موثوقة بحروف متشابهة", severity: "high", points: 40 });
  }

  // 3) خداع بيانات الدخول @
  if (url.username || url.password) {
    checks.push({ id: "at-trick", title: "يحتوي على رمز @ لخداع العنوان",
      detail: "ما قبل الرمز @ مجرد تنكرة، والوجهة الحقيقية بعده", severity: "high", points: 35 });
  }

  // 4) اتصال غير مشفر
  if (url.protocol === "http:") {
    checks.push({ id: "no-https", title: "اتصال غير مشفر (HTTP)",
      detail: "أي بيانات تُدخلها تمر كنص مكشوف", severity: "medium", points: 15 });
  } else {
    positives.push("الاتصال مشفر (HTTPS)");
  }

  // 5) مختصر روابط
  if (URL_SHORTENERS.has(host) || URL_SHORTENERS.has(labels.slice(-2).join("."))) {
    checks.push({ id: "shortener", title: "رابط مختصر يخفي الوجهة الحقيقية",
      detail: "لا يمكنك معرفة الموقع الفعلي قبل فتحه — والأفضل عدم فتحه", severity: "medium", points: 25 });
  }

  // 6) نطاقات خطيرة
  if (HIGH_RISK_TLDS.has(tld)) {
    checks.push({ id: "tld-high", title: `امتداد نطاق شديد الخطورة (.${tld})`,
      detail: "هذه الامتدادات رخيصة ومجانية وترتبط بالنطاقات الملغومة", severity: "high", points: 25 });
  } else if (MEDIUM_RISK_TLDS.has(tld)) {
    checks.push({ id: "tld-medium", title: `امتداد نطاق شائع في مواقع التصيّد (.${tld})`,
      severity: "low", points: 10 });
  }

  // 7) انتحال علامة تجارية
  for (const brand of BRANDS) {
    if (brand.tokens.some((t) => tokens.includes(t))) {
      const official = brand.official.some((d) => host === d || host.endsWith("." + d));
      if (!official) {
        checks.push({
          id: "brand-spoof", title: `انتحال علامة معروفة: ${brand.name}`,
          detail: `النطاق الرسمي الوحيد هو ${brand.official[0]} — هذا ليس تابعاً لها`,
          severity: "high", points: 40,
        });
        break;
      }
    }
  }

  // 8) كلمات التصيّد (تُستثنى النطاقات الموثوقة)
  if (!isTrusted) {
    const haystack = host + "/" + path;
    let kwPoints = 0;
    const found: string[] = [];
    for (const kw of PHISHING_KEYWORDS) {
      if (haystack.includes(kw.t)) {
        kwPoints = Math.min(30, kwPoints + kw.w);
        found.push(kw.t);
      }
    }
    if (kwPoints > 0) {
      checks.push({ id: "keywords", title: "كلمات مفتاحية شائعة في روابط التصيّد",
        detail: "وجدنا: " + found.slice(0, 6).join("، "), severity: "medium", points: kwPoints });
    }
  }

  // 9) رموز مشفرة وخداع
  if ((trimmed.match(/%/g)?.length ?? 0) >= 3) {
    checks.push({ id: "encoded", title: "رموز مشفرة كثيرة داخل الرابط",
      detail: "أسلوب لإخفاء المحتوى الحقيقي عن العين", severity: "low", points: 10 });
  }
  if (path.includes("%40")) {
    checks.push({ id: "encoded-at", title: "رمز @ مخفي بصيغة مشفرة (%40)",
      severity: "medium", points: 20 });
  }

  // 10) بنية النطاق المشبوهة
  const digitCount = (host.match(/\d/g) ?? []).length;
  if (labels.length >= 5) {
    checks.push({ id: "deep-sub", title: "عدد غير طبيعي من النطاقات الفرعية",
      severity: "low", points: 10 });
  }
  if ((host.match(/-/g)?.length ?? 0) >= 3) {
    checks.push({ id: "many-hyphens", title: "شرطات كثيرة في اسم النطاق",
      detail: "أسلوب شائع لتقليد أسماء المواقع الرسمية", severity: "low", points: 10 });
  }
  if (digitCount >= 5) {
    checks.push({ id: "digit-heavy", title: "أرقام كثيرة داخل اسم النطاق",
      severity: "low", points: 10 });
  }

  // 11) طول الرابط
  if (trimmed.length > 200) {
    checks.push({ id: "very-long", title: "رابط طويل جداً", severity: "low", points: 15 });
  } else if (trimmed.length > 120) {
    checks.push({ id: "long", title: "رابط أطول من المعتاد", severity: "low", points: 8 });
  }

  // 12) ملفات تنفيذية أو مضغوطة
  if (EXECUTABLE_EXTENSIONS.some((ext) => path.endsWith(ext))) {
    checks.push({ id: "executable", title: "ينتهي بملف تنفيذي أو مضغوط",
      detail: "تنزيله قد يثبّت برامج خبيثة على جهازك", severity: "high", points: 30 });
  }

  // 13) منفذ غير معتاد
  if (url.port && !["80", "443"].includes(url.port)) {
    checks.push({ id: "odd-port", title: `منفذ غير معتاد (${url.port})`,
      severity: "low", points: 10 });
  }

  // 14) البلاغات المجتمعية
  let communityTotal = community?.count ?? 0;
  if (communityTotal > 0) {
    const points = Math.min(50, communityTotal * 15);
    checks.push({ id: "community", title: `سُجّل ${communityTotal} بلاغ مجتمعي عن هذا الرابط`,
      detail: "أنواع البلاغات: " + community!.categories.slice(0, 3).join("، "),
      severity: "high", points });
  }

  const rawScore = checks.reduce((s, c) => s + c.points, 0);
  const score = Math.min(100, rawScore);
  const verdict = verdictFromScore(score, communityTotal);

  return {
    kind: "url", input: trimmed, score, verdict, checks, positives,
    community: communityTotal > 0 ? community : undefined,
    advice: adviceFor(verdict, "url"),
  };
}

/* ------------------------------------------------------------------ */
/* فحص أرقام الهواتف                                                   */
/* ------------------------------------------------------------------ */

const COUNTRY_CODES: Array<{ code: string; name: string }> = [
  { code: "966", name: "السعودية (+966)" }, { code: "971", name: "الإمارات (+971)" },
  { code: "965", name: "الكويت (+965)" }, { code: "973", name: "البحرين (+973)" },
  { code: "974", name: "قطر (+974)" }, { code: "968", name: "عُمان (+968)" },
  { code: "962", name: "الأردن (+962)" }, { code: "964", name: "العراق (+964)" },
  { code: "963", name: "سوريا (+963)" }, { code: "961", name: "لبنان (+961)" },
  { code: "970", name: "فلسطين (+970)" }, { code: "967", name: "اليمن (+967)" },
  { code: "20", name: "مصر (+20)" }, { code: "218", name: "ليبيا (+218)" },
  { code: "249", name: "السودان (+249)" }, { code: "212", name: "المغرب (+212)" },
  { code: "213", name: "الجزائر (+213)" }, { code: "216", name: "تونس (+216)" },
  { code: "90", name: "تركيا (+90)" }, { code: "1", name: "أمريكا/كندا (+1)" },
  { code: "44", name: "بريطانيا (+44)" }, { code: "49", name: "ألمانيا (+49)" },
  { code: "33", name: "فرنسا (+33)" }, { code: "91", name: "الهند (+91)" },
  { code: "92", name: "باكستان (+92)" }, { code: "98", name: "إيران (+98)" },
  { code: "86", name: "الصين (+86)" }, { code: "7", name: "روسيا/كازاخستان (+7)" },
];

// رموز دولية نادرة ترتبط عالمياً بحالات نصب وإعادة توجيه مكلفة
const RARE_PREMIUM_CODES = ["870", "878", "881", "882", "883", "889"];

export function normalizePhone(input: string): string {
  let s = normalizeDigits(input).replace(/[\s\-().]/g, "").trim();
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (s.startsWith("966") && s.length >= 12 && !s.startsWith("+966")) s = "+" + s;
  return s;
}

export function extractPhonesFromText(text: string): string[] {
  const normalized = normalizeDigits(text);
  const matches = normalized.match(/(\+?\d[\d\s\-().]{6,}\d)/g) ?? [];
  const seen = new Set<string>();
  for (const m of matches) {
    const n = normalizePhone(m);
    const digits = n.replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 15) seen.add(n);
  }
  return Array.from(seen).slice(0, 5);
}

export function scanPhone(
  input: string,
  community?: CommunityInfo
): ScanResult {
  const checks: ScanCheck[] = [];
  const positives: string[] = [];
  const normalized = normalizePhone(input);
  const digits = normalized.replace(/\D/g, "");

  let country: string | null = null;
  for (const c of COUNTRY_CODES) {
    if (digits.startsWith(c.code)) { country = c.name; break; }
  }
  if (country) positives.push(`الرمز الدولي يتبع ${country}`);

  let national = digits;
  let isSaudiMobile = false;
  if (country === "السعودية (+966)") {
    national = digits.slice(3);
    if (national.startsWith("5") && national.length === 9) {
      isSaudiMobile = true;
      positives.push("تنسيق صحيح لرقم جوال سعودي (05XXXXXXXX)");
    } else if (national.startsWith("5")) {
      checks.push({ id: "sa-length", title: "طول الرقم غير مطابق لالأرقام السعودية",
        detail: "أرقام الجوال السعودي: 05 متبوعة بثمانية أرقام", severity: "medium", points: 25 });
    }
  } else if (!country && digits.length === 10 && digits.startsWith("05")) {
    isSaudiMobile = true;
    positives.push("تنسيق صحيح لرقم جوال سعودي محلي");
  } else if (!country && digits.length === 10 && digits.startsWith("01")) {
    positives.push("يبدو رقماً ثابتاً أو محلياً (بدون رمز دولي)");
  } else if (!country) {
    checks.push({ id: "no-country", title: "رمز دولة غير مألوف أو مفقود",
      detail: "النصب الدولي غالباً يأتي من رموز دول غريبة", severity: "low", points: 10 });
  }

  // طول عام
  if (digits.length < 7 || digits.length > 15) {
    checks.push({ id: "bad-length", title: "طول الرقم غير صالح دولياً",
      detail: "الأرقام الدولية بين 7 و15 رقماً", severity: "medium", points: 25 });
  }

  // أرقام مكررة
  if (/(.)\1{6,}/.test(digits)) {
    checks.push({ id: "repeated", title: "نمط مكرر غير طبيعي في الرقم",
      detail: "أرقام مثل 05000000000 تُستخدم غالباً لأخفاء هوية المتصل", severity: "medium", points: 30 });
  }

  // أرقام متسلسلة
  const seqUp = "01234567890";
  const seqDown = "09876543210";
  let sequential = false;
  for (let i = 0; i + 6 <= digits.length && !sequential; i++) {
    const chunk = digits.slice(i, i + 6);
    if (seqUp.includes(chunk) || seqDown.includes(chunk)) sequential = true;
  }
  if (sequential) {
    checks.push({ id: "sequential", title: "أرقام متسلسلة غير طبيعية",
      severity: "low", points: 25 });
  }

  // رموز دولية نادرة
  if (RARE_PREMIUM_CODES.some((c) => digits.startsWith(c))) {
    checks.push({ id: "rare-code", title: "رمز دولي نادر مرتبط عالمياً بحالات نصب",
      detail: "المكالمات من هذه الرموز قد تفرض رسوماً باهظة", severity: "high", points: 35 });
  }

  // البلاغات المجتمعية
  const communityTotal = community?.count ?? 0;
  if (communityTotal > 0) {
    checks.push({ id: "community", title: `سُجّل ${communityTotal} بلاغ مجتمعي عن هذا الرقم`,
      detail: "أنواع البلاغات: " + (community?.categories ?? []).slice(0, 3).join("، "),
      severity: "high", points: Math.min(50, communityTotal * 15) });
  }

  if (isSaudiMobile && communityTotal === 0 && checks.length === 0) {
    positives.push("لا توجد بلاغات مجتمعية حتى الآن");
  }

  const score = Math.min(100, checks.reduce((s, c) => s + c.points, 0));
  const verdict = verdictFromScore(score, communityTotal);
  if (verdict === "safe" && !isSaudiMobile && checks.length === 0) {
    // رقم غير معروف لكن سليم الشكل
    positives.push("لم نجد بلاغات أو مؤشرات خطورة واضحة");
  }

  return {
    kind: "phone", input: input.trim(), score, verdict, checks, positives,
    community: communityTotal > 0 ? community : undefined,
    advice: adviceFor(verdict, "phone"),
  };
}

/* ------------------------------------------------------------------ */
/* فحص نصوص الرسائل                                                    */
/* ------------------------------------------------------------------ */

export function extractUrlsFromText(text: string): string[] {
  const normalized = normalizeDigits(text);
  const matches = normalized.match(
    /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+(?:\/[^\s<>"']*)?|(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}(?:\/[^\s<>"']*)?)/gi
  ) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const m of matches) {
    const cleaned = m.replace(/[.,;:!؟)]+$/, "");
    const host = extractHost(cleaned);
    if (!host || !host.includes(".")) continue;
    // استبعاد النطاقات العادية جداً التي قد تكون جزءاً من جملة إنجليزية قصيرة
    if (!/^(https?:\/\/|www\.)/i.test(cleaned) && cleaned.split(".").length === 2 && !/(bit\.ly|cutt\.ly|t\.co)$/i.test(host)) continue;
    if (!seen.has(host)) { seen.add(host); urls.push(cleaned); }
  }
  return urls.slice(0, 5);
}

interface MessageRule {
  id: string;
  title: string;
  detail: string;
  keywords: string[];
  points: number;
  severity: CheckSeverity;
}

const MESSAGE_RULES: MessageRule[] = [
  {
    id: "blackmail", severity: "high", points: 32,
    title: "مؤشرات ابتزاز وتهديد بنشر محتوى",
    detail: "تهديد نشر صور أو محتوى خاص مقابل مال أو فعل — عبارات متعددة الكلمات لتجنب إنذار رسائل الصور العادية",
    keywords: ["صورك الحساسة", "صورتك الحساسة", "محتواك الخاص", "محادثاتك الخاصة", "فيديو خاص",
      "بنشرها", "بي نشرها", "راح انشر", "سأنشر", "سوف أنشر", "تنشر الصور", "انشر الصور",
      "انشرها", "ابلش انشر", "نشر صوري", "بنشر صوري", "ينشر صورك", "نشر صورك", "يهدد بنشر",
      "لعائلتك", "لأهلك", "لاهلك", "باهلك", "لناسك",
      "ابتزاز", "يبتزني", "بتزني", "فدية", "سأرسل لعائلتك",
      "حولت لي", "احولت لي", "اوقف النشر", "وقف النشر",
      "اذا ما حولت", "إذا ما حولت", "لو ما حولت", "لو حولت", "إلا ما خلاصت", "اذا ما دفعت", "إلا ما دفعت", "لو ما دفعت",
      "وإلا تنشر", "والا تنشر", "قبل ما انزل الصور", "blackmail", "extortion", "sextortion", "leak your photos"],
  },
  {
    id: "inv-scam", severity: "medium", points: 30,
    title: "استثمار أو أرباح مضمونة — نمط نصب",
    detail: "الأرباح المضمونة والعوائد الخيالية لا وجود لها — أسلوب استدراج مالي شائع",
    keywords: ["أرباح مضمونة", "ارباح مضمونة", "ربح مضمون", "استثمار مضمون", "استثمار مضمونة",
      "عائد مضمون", "مضاعفة رصيد", "مضاعفة المبلغ", "guaranteed profit", "guaranteed return", "double your money"],
  },
  {
    id: "threat", severity: "high", points: 30,
    title: "تهديد بإيقاف أو حظر الحساب",
    detail: "إيهام الضحية بالخوف لدفعها للنقر دون تفكير — أسلوب التصيّد الأول",
    keywords: ["إيقاف حسابك", "سيتم إيقاف", "حظر حسابك", "تجميد الحساب", "غلق الحساب",
      "تم حظر", "إيقاف مؤقت", "خالف سياسات", "سيتم إغلاق", "إغلاق حسابك", "suspend", "suspended", "blocked", "locked", "deactivated", "violation"],
  },
  {
    id: "credentials", severity: "high", points: 30,
    title: "طلب بيانات حساسة",
    detail: "أي جهة شرعية لا تطلب أبداً كلمة المرور أو رمز التحقق عبر رسالة",
    keywords: ["رمز التحقق", "رمز التفعيل", "كلمة المرور", "الرمز السري", "رقم البطاقة",
      "بياناتك البنكية", "رقم الهوية", "آيبان", "الآيبان", "iban", "cvv", "otp", "one-time code", "بيانات بطاقتك"],
  },
  {
    id: "prize", severity: "high", points: 32,
    title: "جوائز وسحوبات وهمية",
    detail: "الجائزة التي لم تشارك فيها = نصب مؤكد",
    keywords: ["مبروك", "فزت", "فاز", "جائزة", "الفائز", "رابح", "سحب عام", "قسيمة",
      "congratulations", "you won", "winner", "prize", "lottery", "gift card"],
  },
  {
    id: "refund", severity: "medium", points: 18,
    title: "استرداد مبالغ أو رسوم كاذبة",
    detail: "أسلوب شائع في نصب الشحن والجمارك والبنوك",
    keywords: ["استرداد", "استرجاع مبلغ", "رسوم جمركية", "شحنة متوقفة", "طلبك متوقف",
      "دفع رسوم", "تحديث بيانات الشحن", "فاتورة الكهرباء", "فاتورة الماء", "قبل القطع", "قطع الخدمة", "refund", "customs", "delivery fee", "parcel held"],
  },
  {
    id: "urgency", severity: "medium", points: 12,
    title: "لغة إلحاح وضغط زمني",
    detail: "«خلال 24 ساعة» و«فوراً» أدوات لمنعك من التفكير أو الاستشارة",
    keywords: ["عاجل", "فوراً", "فورا", "حالاً", "خلال 24", "آخر فرصة", "الآن فقط",
      "قبل نفاد", "immediately", "urgent", "asap", "within 24 hours", "expires today"],
  },
  {
    id: "impersonation", severity: "medium", points: 15,
    title: "ادعاء انتحال جهة معروفة",
    detail: "تحقق دائماً من الجهة عبر قنواتها الرسمية وليس من نفس الرسالة",
    keywords: ["البنك الأهلي", "بنك الراجحي", "أبشر", "وزارة الداخلية", "الجمارك",
      "النيابة العامة", "الأمن العام", "زاتكا", "التأمينات", "stc", "موبايلي", "زين",
      "your bank", "security team", "support team"],
  },
];

export function scanMessage(
  text: string,
  communities: {
    urlCommunities: Record<string, CommunityInfo>;
    phoneCommunities: Record<string, CommunityInfo>;
  } = { urlCommunities: {}, phoneCommunities: {} }
): ScanResult {
  const checks: ScanCheck[] = [];
  const positives: string[] = [];
  const lower = normalizeDigits(text.toLowerCase());

  // قواعد الكلمات
  for (const rule of MESSAGE_RULES) {
    const hit = rule.keywords.find((k) => lower.includes(k.toLowerCase()));
    if (hit) {
      checks.push({ id: rule.id, title: rule.title, detail: rule.detail,
        severity: rule.severity, points: rule.points });
    }
  }

  // فحص الروابط المضمّنة
  const urls = extractUrlsFromText(text);
  let worstUrl: ScanResult | null = null;
  const urlResults: ScanResult[] = [];
  for (const u of urls) {
    const host = extractHost(u)!;
    const r = scanUrl(u, communities.urlCommunities[host]);
    urlResults.push(r);
    if (!worstUrl || r.score > worstUrl.score) worstUrl = r;
  }
  if (urls.length > 0 && worstUrl) {
    checks.push({ id: "contains-url", title: `الرسالة تحتوي على ${urls.length > 1 ? "روابط خارجية" : "رابط خارجي"}`,
      detail: urls[0].slice(0, 80), severity: "medium", points: 15 });
    if (worstUrl.verdict !== "safe") {
      checks.push({ id: "bad-url-inside", title: "الرابط داخل الرسالة مشبوه",
        detail: worstUrl.checks.map((c) => c.title).slice(0, 3).join(" • "),
        severity: worstUrl.verdict === "dangerous" ? "high" : "medium", points: 20 });
    } else {
      positives.push("الروابط داخل الرسالة لم تُظهر مؤشرات خطرة مباشرة");
    }
  }

  // فحص الأرقام المضمّنة
  const phones = extractPhonesFromText(text);
  let worstPhone: ScanResult | null = null;
  for (const p of phones) {
    const r = scanPhone(p, communities.phoneCommunities[p]);
    if (!worstPhone || r.score > worstPhone.score) worstPhone = r;
  }
  if (phones.length > 0 && worstPhone && worstPhone.verdict !== "safe") {
    checks.push({ id: "bad-phone-inside", title: "الرسالة تطلب التواصل مع رقم مشبوه",
      detail: worstPhone.checks.map((c) => c.title).slice(0, 2).join(" • "),
      severity: "medium", points: 15 });
  }

  if (urls.length === 0 && phones.length === 0) {
    positives.push("لا تحتوي على روابط أو أرقام للاستزام");
  }

  const score = Math.min(100, checks.reduce((s, c) => s + c.points, 0));
  const verdict = verdictFromScore(score);

  return {
    kind: "message", input: text.trim(), score, verdict, checks, positives,
    advice: adviceFor(verdict, "message"),
  };
}

/* ------------------------------------------------------------------ */
/* نصائح حسب النتيجة                                                   */
/* ------------------------------------------------------------------ */

function adviceFor(verdict: Verdict, kind: ScanKind): string[] {
  const subject = kind === "url" ? "الرابط" : kind === "phone" ? "الرقم" : "الرسالة";
  if (verdict === "safe") {
    return [
      `${subject} لم تظهر عليه مؤشرات خطرة في الفحوصات المتاحة`,
      "ابقَ حذراً دائماً: لا تُدخل بيانات حساسة إلا بعد التحقق من الجهة مباشرة",
      "الفحص التحليلي لا يغني عن الحذر الشخصي — استخدم حسماً سليماً",
    ];
  }
  if (verdict === "suspicious") {
    return [
      `لا تُدخل أي بيانات بنكية أو رموز تحقق عبر هذا ${kind === "message" ? "الرابط داخل" : ""}${subject}`,
      "افتح الموقع الرسمي بكتابة عنوانه بنفسك في المتصفح بدلاً من الضغط على الرابط",
      "تواصل مع الجهة المزعومة عبر أرقامها الرسمية للتأكد من صحة الرسالة",
      "إن كان رقماً متصلاً بك: لا ترد ولا تشارك أي معلومة، واحجب الرقم",
    ];
  }
  return [
    `لا تفتح ${subject} ولا تتفاعل معه بأي شكل`,
    "احذف الرسالة المصدر وأبلغ عنها عبر زر «إبلاغ» لتحمي غيرك",
    "إن أدخلت بياناتك مسبقاً: غيّر كلمة المرور فوراً وفعّل التحقق بخطوتين وأبلغ بنكك",
    "شارك التحذير مع أهلك وزملائك — الوعي أول خطوط الدفاع",
  ];
}
