/**
 * محرك الفحص الشامل للروابط — Advanced URL Security Scanner
 * ------------------------------------------------------------
 * محرك backend حقيقي: كل اختبار يُنفَّذ فعلياً ضد مصدر حقيقي،
 * وكل نتيجة تحمل حالتها ووزنها ومصادرها ومدتها. لا أرقام عشوائية.
 *
 * القاعدة الذهبية: الاختبار الذي يتعذر تنفيذه يظهر بحالة «تعذر»
 * ولا يُحسب كدليل أمان، ولا يُمنح أي رابط حكم «آمن» بلا أدلة كافية.
 */
import tls from "node:tls";
import { isIP } from "node:net";
import { extractHost, BRANDS, type Verdict } from "@/lib/scanner";
import {
  getPhishingDomains,
  getMalwareHosts,
  getDomainRdapInfo,
  gsbLookup,
  urlhausLookup,
  getCinsBadIps,
  otxLookup,
  type FeedMeta,
} from "./feeds";
import { guardOutboundUrl, pinnedLookup, withAbort, type ApprovedTarget } from "./ssrf-guard";
import { guardedGet } from "./guarded-http";

export type {
  TestStatus,
  TestResult,
  RiskTier,
  BadgeLevel,
  ScanReport,
} from "./scan-types";

import type {
  TestStatus,
  TestResult,
  RiskTier,
  BadgeLevel,
  ScanReport,
} from "./scan-types";

const DANGEROUS_TLDS = new Set([
  "tk", "ml", "ga", "cf", "gq", "xyz", "top", "click", "link", "work",
  "fit", "rest", "buzz", "surf", "loan", "cam", "quest", "cfd", "sbs", "zip", "mov",
]);
const EXECUTABLE_EXT = /\.(exe|msi|scr|bat|cmd|apk|jar|vbs|ps1|dmg|hta)(\?|$)/i;
const MAX_REDIRECTS = 5;

// مواعيد إعادة مراجعة التوثيق — كل حد موثق ومرتبط بمدة صلاحية مصدره الفعلي
const PHISH_RECHECK_MS = 6 * 60 * 60 * 1000;   // قائمة التصيّد تُحدّث كل 6 ساعات
const REP_RECHECK_MS = 12 * 60 * 60 * 1000;    // قوائم السمعة/الخبيثات تُحدّث كل 12 ساعة
const AGE_RECHECK_MS = 30 * 24 * 60 * 60 * 1000; // سجل التسجيل لا يتغير — مراجعة شهرية
const SSL_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;  // الشهادة تُعاد مراجعتها أسبوعياً كحد أقصى

/** النطاق القابل للتسجيل التقريبي (آخر مكونين/ثلاثة) */
function registrableDomain(host: string): string {
  const parts = host.replace(/^www\./, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  const twoLevelTlds = new Set(["com.sa", "net.sa", "org.sa", "gov.sa", "edu.sa", "co.uk", "com.kw", "com.bh", "com.qa", "com.eg", "com.tr"]);
  const last2 = parts.slice(-2).join(".");
  const last3 = parts.slice(-3).join(".");
  return twoLevelTlds.has(last2) ? last3 : last2;
}

// ---------- مخزن نتائج مؤقت (10 دقائق، حتى 200 فحص) ----------
// v3.6.1 — الكاش للفحوص الخارجية الثقيلة حصراً (سمعة/برمجيات/OTX/محتوى...)؛
// جزء بلاغات درعك (المجتمع) يُقاس من قاعدة البيانات في كل فحص حتى على إصابة الكاش.
const scanCache = new Map<string, { report: ScanReport; at: number; guardOk: boolean; exactReports: number }>();
const CACHE_TTL = 10 * 60 * 1000;
function cacheGet(key: string): { report: ScanReport; at: number; guardOk: boolean; exactReports: number } | null {
  const hit = scanCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    scanCache.delete(key);
    return null;
  }
  return { report: { ...hit.report, cacheHit: undefined }, at: hit.at, guardOk: hit.guardOk, exactReports: hit.exactReports };
}
function cachePut(key: string, report: ScanReport, guardOk: boolean, exactReports: number) {
  if (scanCache.size >= 200) {
    const oldest = [...scanCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) scanCache.delete(oldest[0]);
  }
  scanCache.set(key, { report: { ...report, cacheHit: undefined }, at: Date.now(), guardOk, exactReports });
}

// ---------- الاختبارات ----------

/** 1) تحليل بنية الرابط — متزامن ودائماً متاح */
function testStructure(rawUrl: string, url: URL, host: string): TestResult {
  const t0 = Date.now();
  const hits: string[] = [];
  let points = 0;
  const W = 15;

  const scheme = url.protocol.replace(":", "");
  if (scheme === "http") {
    hits.push("الاتصال غير مشفر (http وليس https)");
    points += 3;
  }
  const bareHost = host.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$/.test(bareHost)) {
    hits.push("الرابط يستخدم عنوان IP مباشرة بدل اسم نطاق — مؤشر تصيّد قوي");
    points += 8;
  }
  if (url.username || url.password) {
    hits.push("الرابط يحوي بيانات دخول قبل علامة @ — خدعة إخفاء النطاق الحقيقي");
    points += 8;
  } else if (rawUrl.includes("@") && /https?:\/\/[^/]+@/i.test(rawUrl)) {
    hits.push("الرابط يحوي رمز @ — خدعة إخفاء النطاق الحقيقي");
    points += 8;
  }
  if (bareHost.includes("xn--")) {
    hits.push("النطاق مشفر بصيغة Punycode — قد يُستخدم لتقليد حروف مشابهة");
    points += 5;
  }
  const tld = bareHost.split(".").pop()?.toLowerCase() ?? "";
  if (DANGEROUS_TLDS.has(tld)) {
    hits.push(`امتداد النطاق «.${tld}» شائع الاستخدام في حملات التصيّد`);
    points += 4;
  }
  const labels = bareHost.split(".");
  if (labels.length >= 4) {
    hits.push(`النطاق الفرعي متداخل جداً (${labels.length - 2} مستويات) — أسلوب تمويه شائع`);
    points += 3;
  }
  const domainPart = registrableDomain(bareHost).split(".")[0];
  if ((domainPart.match(/\d/g) ?? []).length >= 3) {
    hits.push("اسم النطاق يحوي أرقاماً كثيرة — أسلوب تمويه شائع");
    points += 3;
  }
  if ((bareHost.match(/-/g) ?? []).length >= 3) {
    hits.push("شرطات متعددة في النطاق — أسلوب تمويه شائع");
    points += 2;
  }
  if (rawUrl.length > 100) {
    hits.push("الرابط طويل بشكل استثنائي — قد يخفي الوجهة الحقيقية");
    points += 2;
  }
  if (EXECUTABLE_EXT.test(url.pathname)) {
    hits.push("الرابط يشير مباشرة لملف تنفيذي/تثبيتي — قناة شائعة للبرمجيات الخبيثة");
    points += 6;
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    hits.push(`الرابط يستخدم منفذاً غير قياسي (${url.port})`);
    points += 4;
  }

  points = Math.min(points, W);
  const status: TestStatus = points === 0 ? "pass" : points >= 7 ? "fail" : "warn";
  return {
    id: "structure",
    label: "تحليل بنية الرابط",
    status,
    weight: points,
    maxWeight: W,
    detail:
      status === "pass"
        ? "بنية الرابط سليمة: نطاق بامتداد معتاد، بلا رموز خداع أو تمويه"
        : `رُصدت ${hits.length} ملاحظة بنيوية: ${hits.slice(0, 3).join(" • ")}`,
    sources: ["تحليل محلي"],
    durationMs: Date.now() - t0,
    evidence: "تحليل بنيوي محلي للرابط (خوارزمية درعك للمؤشرات الخداعية)",
    recheckAfter: null, // نتيجة بنيوية مرتبطة بهذا الرابط نفسه
  };
}

/** 2) كشف التصيّد — قائمة Phishing Army المجمّعة + GSB اختياري */
async function testPhishing(url: URL, host: string, signal?: AbortSignal): Promise<{ result: TestResult; meta: FeedMeta | null }> {
  const t0 = Date.now();
  const W = 25;
  const sources: string[] = [];
  const { set: phish, meta } = await withAbort(getPhishingDomains(), signal);
  const reasons: string[] = [];
  let flagged = false;

  if (phish) {
    sources.push("phishing-army");
    const reg = registrableDomain(host);
    const full = host.replace(/^www\./, "");
    if (phish.has(reg) || phish.has(full)) {
      flagged = true;
      reasons.push("النطاق مدرج في قواعد التصيّد العالمية (PhishTank، OpenPhish، CERT.PL وأخرى)");
    }
  }

  const gsb = await gsbLookup(url.toString(), signal);
  if (gsb.available && !gsb.error && gsb.matches) {
    sources.push("google-safe-browsing");
    if (gsb.matches.some((m) => m.threatType === "SOCIAL_ENGINEERING")) {
      flagged = true;
      reasons.push("Google Safe Browsing يصنّف هذا الرابط تصيّداً");
    }
  }

  if (!phish && !(gsb.available && gsb.matches)) {
    return {
      result: {
        id: "phishing", label: "كشف التصيّد الإلكتروني", status: "error", weight: 0, maxWeight: W,
        detail: "تعذر الوصول لقواعد بيانات التصيّد العالمية — هذا الاختبار لم يُنفَّذ ولا يُحسب دليلاً أمنياً",
        sources, durationMs: Date.now() - t0,
        evidence: "مطابقة ضد قوائم نطاقات تصيّد عالمية", recheckAfter: null,
      },
      meta: meta ?? null,
    };
  }

  const status: TestStatus = flagged ? "fail" : "pass";
  return {
    result: {
      id: "phishing",
      label: "كشف التصيّد الإلكتروني",
      status,
      weight: flagged ? W : 0,
      maxWeight: W,
      detail: flagged
        ? reasons.join(" • ")
        : `النطاق غير موجود في قواعد التصيّد المفحوصة (${sources.join("، ")}) — لا سجل تصيّد معروف له`,
      sources,
      durationMs: Date.now() - t0,
      evidence: `مطابقة ضد قوائم نطاقات تصيّد عالمية (${sources.join("، ")})`,
      recheckAfter: new Date(Date.now() + PHISH_RECHECK_MS).toISOString(),
    },
    meta: meta ?? null,
  };
}

/** 3) سمعة النطاق — تقاطع كل مصادر التهديدات على مستوى المضيف وIP */
async function testReputation(url: URL, host: string, ips: string[], signal?: AbortSignal): Promise<{ result: TestResult; sourceMetas: FeedMeta[] }> {
  const t0 = Date.now();
  const W = 15;
  const sources: string[] = [];
  const sourceMetas: FeedMeta[] = [];
  const signals: string[] = [];
  let available = 0;

  const phish = await withAbort(getPhishingDomains(), signal);
  if (phish.meta) {
    sourceMetas.push(phish.meta);
    sources.push("phishing-army");
    available++;
  }
  const mal = await withAbort(getMalwareHosts(), signal);
  if (mal.set && mal.meta) {
    sourceMetas.push(mal.meta);
    sources.push("botvrij");
    available++;
    const reg = registrableDomain(host);
    if (mal.set.has(host.replace(/^www\./, "")) || mal.set.has(reg)) {
      signals.push("المضيف مدرج في قوائم توزيع البرمجيات الخبيثة (Botvrij.eu OSINT)");
    }
  }

  // سمعة الـ IP — CINS Army
  const cins = await withAbort(getCinsBadIps(), signal);
  if (cins.set && cins.meta) {
    sourceMetas.push(cins.meta);
    sources.push("cins-army");
    available++;
    const badIp = ips.find((ip) => cins.set?.has(ip));
    if (badIp) {
      signals.push(`عنوان IP المستضيف (${badIp}) مدرج في CINS Army للـ IPs المرتبطة بالنشاط الخبيث والبوتنتات`);
    }
  }

  const gsb = await gsbLookup(url.toString(), signal);
  if (gsb.available && !gsb.error && gsb.matches?.length) {
    available++;
    if (!sources.includes("google-safe-browsing")) sources.push("google-safe-browsing");
    for (const m of gsb.matches) {
      if (m.threatType !== "SOCIAL_ENGINEERING") {
        signals.push(`Google Safe Browsing: ${m.threatType}`);
      }
    }
  }

  if (available === 0) {
    return {
      result: {
        id: "reputation", label: "فحص سمعة النطاق", status: "error", weight: 0, maxWeight: W,
        detail: "تعذر الوصول لأي مصدر سمعة خارجي — لم يُنفَّذ هذا الاختبار",
        sources, durationMs: Date.now() - t0,
        evidence: "مطابقة ضد مصادر سمعة خارجية", recheckAfter: null,
      }, sourceMetas,
    };
  }

  const phishHost = phish.set && (phish.set.has(host.replace(/^www\./, "")) || phish.set.has(registrableDomain(host)));
  if (phishHost) signals.push("النطاق محفوظ بقوائم التصيّد — سمعة سلبية موثقة");
  // ملاحظة سمعة إيجابية: عمر طويل يعالجها نقطة العمر، لا نكررها هنا

  const status: TestStatus = signals.length ? "fail" : "pass";
  return {
    result: {
      id: "reputation",
      label: "فحص سمعة النطاق",
      status,
      weight: signals.length ? W : 0,
      maxWeight: W,
      detail: signals.length
        ? signals.join(" • ")
        : `سمعة النطاق نظيفة في كل المصادر المتاحة (${sources.join("، ")})`,
      sources,
      durationMs: Date.now() - t0,
      evidence: `مطابقة ضد مصادر سمعة متعددة (${sources.join("، ")}) — نطاقات تصيّد + مضيفات خبيثة + IPs نشطة`,
      recheckAfter: new Date(Date.now() + REP_RECHECK_MS).toISOString(),
    },
    sourceMetas,
  };
}

/** 4) كشف البرمجيات الخبيثة — URLhaus/GSB اختياري + مؤشرات هيكلية + CINS */
async function testMalware(url: URL, host: string, structureHitsExecutable: boolean, ips: string[], signal?: AbortSignal): Promise<{ result: TestResult; meta: FeedMeta | null }> {
  const t0 = Date.now();
  const W = 10;
  const sources: string[] = [];
  const signals: string[] = [];
  let anySource = false;

  const mal = await withAbort(getMalwareHosts(), signal);
  if (mal.set && mal.meta) {
    anySource = true;
    sources.push("botvrij");
    if (mal.set.has(host.replace(/^www\./, "")) || mal.set.has(registrableDomain(host))) {
      signals.push("المضيف معروف بتوزيع برمجيات خبيثة (Botvrij.eu)");
    }
  }

  // سمعة IP — استضافة على IP خبيث نشط
  const cins = await withAbort(getCinsBadIps(), signal);
  if (cins.set && cins.meta) {
    anySource = true;
    sources.push("cins-army");
    const badIp = ips.find((ip) => cins.set?.has(ip));
    if (badIp) {
      signals.push(`الاستضافة على IP خبيث نشط (${badIp}) وفق CINS Army — مرتبط بالبرمجيات الخبيثة والتصيّد`);
    }
  }

  const uh = await urlhausLookup(url.toString(), signal);
  if (uh.available && !uh.error && uh.flagged !== null) {
    anySource = true;
    sources.push("urlhaus");
    if (uh.flagged) signals.push("الرابط مدرج في URLhaus (abuse.ch) كموزع برمجيات خبيثة");
  }

  const gsb = await gsbLookup(url.toString(), signal);
  if (gsb.available && !gsb.error && gsb.matches) {
    anySource = true;
    sources.push("google-safe-browsing");
    if (gsb.matches.some((m) => m.threatType === "MALWARE" || m.threatType === "POTENTIALLY_HARMFUL_APPLICATION" || m.threatType === "UNWANTED_SOFTWARE")) {
      signals.push("Google Safe Browsing: تهديد برمجيات خبيثة/غير مرغوبة");
    }
  }

  if (EXECUTABLE_EXT.test(url.pathname)) {
    signals.push("الرابط يوزع ملفاً تنفيذياً مباشرة — يحتاج حذرًا خاصاً");
    if (!anySource) sources.push("تحليل محلي");
  }

  if (!anySource && !structureHitsExecutable) {
    return {
      result: {
        id: "malware", label: "كشف البرمجيات الخبيثة", status: "skipped", weight: 0, maxWeight: W,
        detail: "مصادر البرمجيات الخبيثة الخارجية غير مفعلة (تتطلب مفتاح URLhaus أو GSB على الخادم) — الاختبار متجاوز ولا يُحسب دليلاً أمنياً",
        sources, durationMs: Date.now() - t0,
        evidence: "مطابقة ضد قوائم مضيفات برمجيات خبيثة", recheckAfter: null,
      },
      meta: mal.meta ?? null,
    };
  }

  const status: TestStatus = signals.some((s) => s.includes("URLhaus") || s.includes("Botvrij") || s.includes("Google") || s.includes("CINS")) ? "fail" : signals.length ? "warn" : "pass";
  return {
    result: {
      id: "malware",
      label: "كشف البرمجيات الخبيثة",
      status,
      weight: status === "fail" ? W : status === "warn" ? Math.ceil(W / 2) : 0,
      maxWeight: W,
      detail: status === "pass"
        ? "لا مؤشرات برمجيات خبيثة في المصادر المتاحة"
        : signals.join(" • "),
      sources,
      durationMs: Date.now() - t0,
      evidence: `مطابقة ضد مصادر البرمجيات الخبيثة المتاحة (${sources.join("، ")})`,
      recheckAfter: new Date(Date.now() + REP_RECHECK_MS).toISOString(),
    },
    meta: mal.meta ?? null,
  };
}

/** 5) كشف انتحال الهوية — مقارنة ذكية بالعلامات التجارية ونطاقاتها الرسمية
 * مع تحقق متقاطع من عمر النطاق: نطاق عمره ١٠ سنوات فأكثر لا يكون انتحالاً حديثاً،
 * فيخفض الإشارة من «فشل» إلى «تحذير» لتقليل الإيجابيات الكاذبة على المواقع العتيقة. */
function testImpersonation(host: string, ageDays: number | null): TestResult {
  const t0 = Date.now();
  const W = 15;
  const bare = host.replace(/^www\./, "");
  const reg = registrableDomain(bare);

  for (const brand of BRANDS) {
    const isOfficial = brand.official.some((d) => reg === d || reg.endsWith("." + d) || bare === d || bare.endsWith("." + d));
    if (isOfficial) {
      return {
        id: "impersonation", label: "كشف انتحال الهوية", status: "pass", weight: 0, maxWeight: W,
        detail: `النطاق هو النطاق الرسمي المعتمد لعلامة «${brand.name}» — مقارنة مباشرة بنطاقاتها المسجلة`,
        sources: ["سجل النطاقات الرسمية لدرعك"], durationMs: Date.now() - t0,
        evidence: `مطابقة مباشرة في سجل النطاقات الرسمية المعتمدة لدرعك (${brand.official.join("، ")})`,
        recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
      };
    }
    const tokenHit = brand.tokens.some((tk) => bare.includes(tk));
    if (tokenHit && !isOfficial) {
      // تحقق متقاطع: عمر النطاق — انتحال العلامات يتم بنطاقات جديدة، لا بعتيقة
      if (ageDays !== null && ageDays >= 3650) {
        const years = (ageDays / 365).toFixed(1);
        return {
          id: "impersonation", label: "كشف انتحال الهوية", status: "warn", weight: Math.ceil(W / 3), maxWeight: W,
          detail: `اسم علامة «${brand.name}» موجود في النطاق والنطاق ليس من نطاقاتها الرسمية (${brand.official[0]})، لكن عمر النطاق ${years} سنة — انتحال حديث غير مرجّح، ومع ذلك يُنصح بالدخول من العنوان الرسمي المباشر`,
          sources: ["سجل النطاقات الرسمية لدرعك", "rdap.org"], durationMs: Date.now() - t0,
          evidence: "مقارنة بسجل النطاقات الرسمية + تحقق متقاطع من عمر النطاق (RDAP)",
          recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
        };
      }
      return {
        id: "impersonation", label: "كشف انتحال الهوية", status: "fail", weight: W, maxWeight: W,
        detail: `انتحال شبه مؤكد لعلامة «${brand.name}»: اسمها موجود في النطاق لكن النطاق ليس من نطاقاتها الرسمية (${brand.official[0]}) — نمط تصيّد كلاسيكي`,
        sources: ["سجل النطاقات الرسمية لدرعك"], durationMs: Date.now() - t0,
        evidence: "مقارنة مباشرة بسجل النطاقات الرسمية المعتمدة لدرعك — النطاق يحمل اسم علامة دون تسجيل رسمي",
        recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
      };
    }
  }

  // تشابه لفظي قريب من نطاق رسمي (مثل paypa1.com)
  const suspiciousChars = /0|1|5|rn|vv/g;
  for (const brand of BRANDS) {
    for (const d of brand.official) {
      const core = d.split(".")[0];
      if (core.length < 5) continue;
      const masked = core.replace(suspiciousChars, "?");
      const regCore = reg.split(".")[0];
      if (regCore.length === core.length && masked === regCore.replace(suspiciousChars, "?") && regCore !== core && !/[^a-z0-9]/.test(regCore)) {
        return {
          id: "impersonation", label: "كشف انتحال الهوية", status: "fail", weight: W, maxWeight: W,
          detail: `تشابه حرفي خطير بين النطاق «${regCore}» والنطاق الرسمي «${core}» (علامة ${brand.name}) — أسلوب typosquatting`,
          sources: ["سجل النطاقات الرسمية لدرعك"], durationMs: Date.now() - t0,
          evidence: `مقارنة حرفية ضد نطاقات العلامات الرسمية — خدعة إحلال أحرف عن «${core}»`,
          recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
        };
      }
    }
  }

  return {
    id: "impersonation", label: "كشف انتحال الهوية", status: "pass", weight: 0, maxWeight: W,
    detail: "لا تطابق مع أي علامة تجارية محمية خارج نطاقاتها الرسمية",
    sources: ["سجل النطاقات الرسمية لدرعك"], durationMs: Date.now() - t0,
    evidence: "مقارنة بسجل النطاقات الرسمية المعتمدة لدرعك (34 علامة سعودية وخليجية وعالمية)",
    recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
  };
}

/** 6) تحليل عمر النطاق — عبر RDAP الرسمي */
async function testDomainAge(host: string, signal?: AbortSignal): Promise<TestResult> {
  const t0 = Date.now();
  const W = 5;
  const reg = registrableDomain(host);
  const { info, error } = await getDomainRdapInfo(reg, signal);

  if (error || !info?.ageDays) {
    return {
      id: "domain_age", label: "تحليل عمر النطاق", status: "skipped", weight: 0, maxWeight: W,
      detail: error ?? "لا توجد بيانات تسجيل متاحة لهذا النطاق عبر RDAP",
      sources: ["rdap.org"], durationMs: Date.now() - t0, ageDays: null,
      evidence: "سجل تسجيل النطاق الرسمي (RDAP)", recheckAfter: null,
    };
  }
  const age = info.ageDays;
  const ageText = age < 30 ? `${age} يوماً` : age < 365 ? `${Math.round(age / 30)} أشهر` : `${(age / 365).toFixed(1)} سنة`;
  if (age < 30) {
    return {
      id: "domain_age", label: "تحليل عمر النطاق", status: "fail", weight: W, maxWeight: W,
      detail: `النطاق مسجل حديثاً جداً (عمره ${ageText}، بتاريخ ${info.registrationDate?.slice(0, 10)}) — معظم مواقع التصيّد عمرها أسابيع`,
      sources: ["rdap.org"], durationMs: Date.now() - t0, ageDays: age,
      evidence: `تاريخ التسجيل الموثق في سجل RDAP الرسمي (${info.registrar ?? "مسجّل غير معروف"})`,
      recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
    };
  }
  if (age < 120) {
    return {
      id: "domain_age", label: "تحليل عمر النطاق", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: `النطاق حديث نسبياً (عمره ${ageText}) — يُوصى بحذر إضافي مع مواقع التسوق والدفع`,
      sources: ["rdap.org"], durationMs: Date.now() - t0, ageDays: age,
      evidence: `تاريخ التسجيل الموثق في سجل RDAP الرسمي (${info.registrar ?? "مسجّل غير معروف"})`,
      recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
    };
  }
  return {
    id: "domain_age", label: "تحليل عمر النطاق", status: "pass", weight: 0, maxWeight: W,
    detail: `النطاق عتيق ومستقر (عمره ${ageText}، مسجل بتاريخ ${info.registrationDate?.slice(0, 10)}${info.registrar ? ` لدى ${info.registrar}` : ""})`,
    sources: ["rdap.org"], durationMs: Date.now() - t0, ageDays: age,
    evidence: `تاريخ التسجيل الموثق في سجل RDAP الرسمي (${info.registrar ?? "مسجّل غير معروف"})`,
    recheckAfter: new Date(Date.now() + AGE_RECHECK_MS).toISOString(),
  };
}

interface CertInfo {
  ok: boolean;
  authorized?: boolean;
  issuer?: string;
  daysLeft?: number;
  subjectCN?: string;
  error?: string;
}

function inspectCertificate(target: ApprovedTarget, signal?: AbortSignal): Promise<CertInfo> {
  signal?.throwIfAborted();
  return new Promise((resolve) => {
    const host = target.url.hostname.replace(/^\[|\]$/g, "");
    let settled = false;
    let socket: tls.TLSSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (info: CertInfo) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        socket?.destroy();
        resolve(info);
      }
    };
    const aborted = () => done({ ok: false, error: "توقف فحص الشهادة" });
    signal?.addEventListener("abort", aborted, { once: true });
    timer = setTimeout(() => done({ ok: false, error: "انتهت مهلة اتصال TLS" }), 7000);
    try {
      socket = tls.connect(
        {
          host, port: Number(target.url.port || 443), servername: isIP(host) ? undefined : host,
          lookup: pinnedLookup(target), rejectUnauthorized: false,
        },
        () => {
          try {
            if (!socket || settled) return;
            const cert = socket.getPeerCertificate();
            if (!cert || !cert.valid_to) return done({ ok: false, error: "لا شهادة" });
            const daysLeft = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000);
            done({
              ok: true,
              authorized: socket.authorized,
              issuer: (cert.issuer as { O?: string })?.O ?? "غير معروف",
              daysLeft,
              subjectCN: (cert.subject as { CN?: string })?.CN,
            });
          } catch (e) {
            done({ ok: false, error: e instanceof Error ? e.message : "خطأ شهادة" });
          }
        },
      );
      socket.on("error", (e: Error) => done({ ok: false, error: e.message }));
    } catch {
      done({ ok: false, error: "تعذر بدء اتصال TLS" });
    }
  });
}

/** 8) تحليل شهادة SSL — وجود HTTPS ليس دليلاً كافياً على الأمان */
async function testSsl(url: URL, signal?: AbortSignal): Promise<TestResult> {
  const t0 = Date.now();
  const W = 5;
  if (url.protocol !== "https:") {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: "الموقع بلا تشفير TLS إطلاقاً (http) — أي بيانات تُدخلها تُنقل مكشوفة، وأغلب المواقع الجدية تستخدم https",
      sources: ["تحليل محلي"], durationMs: Date.now() - t0,
      evidence: "فحص بروتوكول الرابط (غياب TLS كلياً)", recheckAfter: null,
    };
  }
  // v3.6.1 — قرار حارس الوجهة ملزم لحتى اتصال شهادة TLS: وجهة مرفوضة = صفر اتصال
  const g = await guardOutboundUrl(url.toString(), { signal });
  if (!g.ok) {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "skipped", weight: 0, maxWeight: W,
      detail: `حارس الأمان منع اتصال الشهادة (${g.error}) — لا اتصال بوجهة مرفوضة`,
      sources: ["حارس SSRF"], durationMs: Date.now() - t0,
      evidence: "قرار الحارس ملزم لكل اتصال وجهة بما فيه فحص الشهادة", recheckAfter: null,
    };
  }
  const cert = await inspectCertificate(g, signal);
  if (!cert.ok) {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "skipped", weight: 0, maxWeight: W,
      detail: `تعذر فحص الشهادة: ${cert.error} — قد يكون الموقع معطلاً أو يحجب الفحص`,
      sources: ["فحص TLS مباشر"], durationMs: Date.now() - t0,
      evidence: "اتصال TLS مباشر بالخادم وقراءة الشهادة", recheckAfter: null,
    };
  }
  if (cert.authorized === false) {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "fail", weight: W, maxWeight: W,
      detail: "شهادة TLS غير موثوقة (غير موقعة من جهة معتمدة أو لا تطابق اسم النطاق) — مؤشر خطر واضح",
      sources: ["فحص TLS مباشر"], durationMs: Date.now() - t0,
      evidence: "سلسلة الشهادة المُستلمة من الخادم — فشل التحقق من جهة الإصدار", recheckAfter: null,
    };
  }
  if (cert.daysLeft !== undefined && cert.daysLeft < 0) {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "fail", weight: W, maxWeight: W,
      detail: `شهادة TLS منتهية الصلاحية منذ ${Math.abs(cert.daysLeft)} يوماً — الموقع مُهمَل أو مُنتحل`,
      sources: ["فحص TLS مباشر"], durationMs: Date.now() - t0,
      evidence: `تاريخ انتهاء الشهادة الموثق من الخادم (${cert.subjectCN ?? "بدون CN"})`, recheckAfter: null,
    };
  }
  if (cert.daysLeft !== undefined && cert.daysLeft < 14) {
    return {
      id: "ssl", label: "تحليل شهادة SSL", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: `شهادة TLS سارية لكنها تنتهي قريباً (${cert.daysLeft} يوماً، المُصدر: ${cert.issuer})`,
      sources: ["فحص TLS مباشر"], durationMs: Date.now() - t0,
      evidence: `شهادة سارية من ${cert.issuer} — تاريخ الانتهاء الموثق من الخادم`,
      recheckAfter: new Date(Date.now() + SSL_RECHECK_MS).toISOString(),
    };
  }
  return {
    id: "ssl", label: "تحليل شهادة SSL", status: "pass", weight: 0, maxWeight: W,
    detail: `شهادة TLS سارية وموقعة من جهة معتمدة (${cert.issuer}) وتنتهي بعد ${cert.daysLeft} يوماً — ملاحظة: وجود HTTPS وحده لا يعني أن الموقع صادق، لذا يُقرأ هذا الاختبار مع باقي الاختبارات`,
    sources: ["فحص TLS مباشر"], durationMs: Date.now() - t0,
    evidence: `شهادة سارية موقعة من ${cert.issuer} (${cert.subjectCN ?? "بدون CN"}) — تاريخ انتهاء موثق من الخادم`,
    recheckAfter: new Date(Math.min(Date.now() + SSL_RECHECK_MS, Date.now() + Math.max(1, (cert.daysLeft ?? 1)) * 86_400_000)).toISOString(),
  };
}

/** 7) فحص سلسلة إعادة التوجيه — بأمان كامل وبدون تحميل أي محتوى */
async function testRedirects(startUrl: string, signal?: AbortSignal): Promise<TestResult> {
  const t0 = Date.now();
  const W = 5;
  let chain: string[];
  try {
    const response = await guardedGet(startUrl, {
      signal, timeoutMs: 10_000, maxRedirects: MAX_REDIRECTS, headersOnly: true,
      userAgent: "DeraakScanner/1.4 (+safety-check)",
    });
    if (response.status < 200 || response.status >= 300) throw new Error("HTTP " + response.status);
    chain = response.chain;
  } catch (e) {
    signal?.throwIfAborted();
    const msg = e instanceof Error ? e.message : "خطأ";
    return {
      id: "redirects", label: "فحص إعادة التوجيه", status: "skipped", weight: 0, maxWeight: W,
      detail: "تعذر إكمال تتبع التحويلات (" + msg.slice(0, 100) + ") — لا نتيجة أمان لسلسلة غير مكتملة",
      sources: ["حارس SSRF"], durationMs: Date.now() - t0,
      evidence: "كل قفزة تُفحص ويُثبّت عنوان اتصالها؛ الفشل لا يُحسب دليلاً على الأمان", recheckAfter: null,
    };
  }

  if (chain.length <= 1) {
    return {
      id: "redirects", label: "فحص إعادة التوجيه", status: "pass", weight: 0, maxWeight: W,
      detail: "الرابط لا يعيد التوجيه لأي نطاق آخر — الوجهة المعلنة هي الوجهة الفعلية",
      sources: ["حارس SSRF"], durationMs: Date.now() - t0,
      evidence: "تتبع فعلي لترويسات HTTP (رموز 3xx) دون تحميل أي محتوى",
      recheckAfter: null, // التحويلات لحظية وتُعاد مع كل فحص
    };
  }

  const firstHost = new URL(chain[0]).hostname.replace(/^www\./, "");
  const lastHost = new URL(chain[chain.length - 1]).hostname.replace(/^www\./, "");
  const crossDomain = registrableDomain(firstHost) !== registrableDomain(lastHost);
  if (crossDomain) {
    return {
      id: "redirects", label: "فحص إعادة التوجيه", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: `سلسلة تحويل عبر ${chain.length} قفزات تنتهي بنطاق مختلف (${firstHost} ← ${lastHost}) — أسلوب شائع لإخفاء الوجهة الحقيقية`,
      sources: ["حارس SSRF"], durationMs: Date.now() - t0,
      evidence: `سلسلة تحويل موثقة قفزة بقفزة (${chain.join(" ← ")})`,
      recheckAfter: null,
    };
  }
  return {
    id: "redirects", label: "فحص إعادة التوجيه", status: "pass", weight: 0, maxWeight: W,
    detail: `سلسلة تحويل قصيرة (${chain.length} قفزة) داخل نفس النطاق`,
    sources: ["حارس SSRF"], durationMs: Date.now() - t0,
    evidence: `تتبع فعلي لترويسات HTTP — ${chain.length} قفزة موثقة داخل نفس النطاق`,
    recheckAfter: null,
  };
}

/** 9) التحقق من بلاغات درعك المجتمعية — تمييز البلاغات الخام عن المؤكدة من فريق درعك */
async function testLocalReports(url: URL, host: string): Promise<{ result: TestResult; exactReports: number }> {
  const t0 = Date.now();
  const W = 5;
  try {
    const { db } = await import("@/lib/db");
    const normalized = url.toString().replace(/\/$/, "");
    const reg = registrableDomain(host.replace(/^www\./, ""));
    const all = await db.threatReport.findMany({
      where: { kind: "url", status: { not: "rejected" } },
      select: { value: true, status: true },
      take: 5000,
    });
    const exact = all.filter((r) => r.value.replace(/\/$/, "") === normalized);
    const exactConfirmed = exact.filter((r) => r.status === "confirmed").length;
    const hostMatch = all.filter((r) => {
      const h = extractHost(r.value);
      return h ? registrableDomain(h.replace(/^www\./, "")) === reg : false;
    }).length;

    if (exact.length > 0) {
      return {
        result: {
          id: "local_reports", label: "التحقق من بلاغات درعك", status: "fail", weight: W, maxWeight: W,
          detail: `هذا الرابط بالتحديد مُبلَّغ عنه ${exact.length === 1 ? "بلاغ واحد" : `${exact.length} بلاغات`} في مجتمع درعك${exactConfirmed > 0 ? ` — منها ${exactConfirmed} بلاغ مؤكد ومُراجَع من فريق درعك` : " (بلاغات خام بانتظار مراجعة الفريق)"} — سجل موثق من مستخدمين فعليين`,
          sources: ["قاعدة بلاغات درعك"], durationMs: Date.now() - t0,
          evidence: `بلاغات مجتمعية موثقة في قاعدة درعك (${exact.length} بلاغ، ${exactConfirmed} مؤكد بعد مراجعة الفريق)`,
          recheckAfter: null, // البلاغات تتغير لحظياً — تُعاد مع كل فحص
        }, exactReports: exact.length,
      };
    }
    if (hostMatch >= 2) {
      return {
        result: {
          id: "local_reports", label: "التحقق من بلاغات درعك", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
          detail: `${hostMatch} بلاغات مجتمعية على روابط من نفس النطاق (${reg}) — تحذير مجتمعي مبكر`,
          sources: ["قاعدة بلاغات درعك"], durationMs: Date.now() - t0,
          evidence: `بلاغات مجتمعية على روابط من نفس النطاق (${hostMatch} بلاغ خام/مؤكد)`,
          recheckAfter: null,
        }, exactReports: exact.length,
      };
    }
    return {
      result: {
        id: "local_reports", label: "التحقق من بلاغات درعك", status: "pass", weight: 0, maxWeight: W,
        detail: "لا بلاغات مجتمعية على هذا الرابط أو نطاقه حتى الآن",
        sources: ["قاعدة بلاغات درعك"], durationMs: Date.now() - t0,
        evidence: "مطابقة ضد قاعدة البلاغات المجتمعية لدرعك (خام + مؤكدة)",
        recheckAfter: null,
      }, exactReports: exact.length,
    };
  } catch (e) {
    return {
      result: {
        id: "local_reports", label: "التحقق من بلاغات درعك", status: "error", weight: 0, maxWeight: W,
        detail: `تعذر قراءة قاعدة البلاغات: ${e instanceof Error ? e.message : "خطأ"}`,
        sources: [], durationMs: Date.now() - t0,
        evidence: "مطابقة ضد قاعدة البلاغات المجتمعية", recheckAfter: null,
      }, exactReports: 0,
    };
  }
}

/** 10) قواعد التهديدات الحية — AlienVault OTX (مجاني بدون مفتاح، من محرك المستخدم) + URLhaus بمفتاح اختياري */
async function testThreatIntel(url: URL, bareHost: string, signal?: AbortSignal): Promise<TestResult> {
  const t0 = Date.now();
  const W = 10;
  const fullUrl = url.toString();

  const [otx, uh] = await Promise.all([
    otxLookup(fullUrl, bareHost, signal),
    urlhausLookup(fullUrl, signal),
  ]);

  const sources: string[] = [];
  const urlPulses = otx.url?.pulses ?? 0;
  const hostPulses = otx.host?.pulses ?? 0;
  const uhFlagged = uh.flagged === true;

  // إدراج URLhaus المنتقى يدوياً = دليل قاطع → فشل
  if (uhFlagged) {
    return {
      id: "threat_intel", label: "قواعد التهديدات الحية", status: "fail", weight: W, maxWeight: W,
      detail: "abuse.ch URLhaus: هذا الرابط تحديداً مُدرج كرابط برمجيات خبيثة نشطة في قاعدة مُراجَعة من باحثي أمن — دليل خارجي محدد",
      sources: ["abuse.ch URLhaus"],
      durationMs: Date.now() - t0,
      evidence: "استعلام فعلي عن مؤشر الرابط في URLhaus — إدراج مؤكد",
      recheckAfter: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
  }

  // نبضات OTX (رابط أو مضيف) = إشارة تحذيرية مسوَّقة فقط، وليست فشلاً قاطعاً:
  // النبضات المجتمعية تتراكم حتى على النطاقات المشهورة (حملات تستغل اسم الجهة)
  // فحتى جوجل عليها نبضات — لذا لا نحكم بالخطورة منها وحدها (تجنب الإنذارات الكاذبة)
  if (urlPulses > 0 || hostPulses > 0) {
    const levels: string[] = [];
    if (urlPulses > 0) levels.push(`الرابط في ${urlPulses} نبضة`);
    if (hostPulses > 0) levels.push(`المضيف (${bareHost}) في ${hostPulses} نبضة`);
    const names = (otx.url?.pulseNames.length ? otx.url.pulseNames : otx.host?.pulseNames) ?? [];
    return {
      id: "threat_intel", label: "قواعد التهديدات الحية", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: `AlienVault OTX يُظهر وجوده في نبضات استخباراتية — ${levels.join("، ")}${names.length ? ` مثل «${names[0]}»` : ""}. النبضات المجتمعية قد تعني حملات تصيّد تستغل اسم الجهة وقد تعني إشارات باحثين حقيقية — ليست حكماً قاطعاً وحدها، لكنها تستدعي الحذر والتحقق من الرابط الكامل`,
      sources: ["AlienVault OTX"],
      durationMs: Date.now() - t0,
      evidence: `استعلام فعلي في OTX — نبضات الرابط: ${urlPulses}، نبضات المضيف: ${hostPulses}`,
      recheckAfter: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
  }

  // كلا المصدرين تعذر الوصول إليهما (OTX فشل + URLhaus بلا مفتاح) → لا يمكن التحقق (وليس براءة)
  if (otx.error && !uh.available) {
    return {
      id: "threat_intel", label: "قواعد التهديدات الحية", status: "error", weight: 0, maxWeight: W,
      detail: `تعذر الوصول لقواعد التهديدات الحية (${otx.error}) — لم نتمكن من التحقق، لن نعتبر غياب النتيجة دليلاً على السلامة`,
      sources: ["AlienVault OTX"], durationMs: Date.now() - t0,
      evidence: "محاولة استعلام فعلية فشلت — لا دليل سلامة ولا دليل خطر", recheckAfter: null,
    };
  }

  const checked: string[] = [];
  if (!otx.error) checked.push("OTX (رابط + مضيف)");
  if (uh.available) checked.push("URLhaus");
  return {
    id: "threat_intel", label: "قواعد التهديدات الحية", status: "pass", weight: 0, maxWeight: W,
    detail: `الرابط والمضيف غير مُدرجين في قواعد التهديدات الحية (${checked.join(" + ")}) — لا نبضات اعتداء مسجلة ضد أحدهما`,
    sources: ["AlienVault OTX"],
    durationMs: Date.now() - t0,
    evidence: `استعلام فعلي بدون نتائج — ${checked.join(" + ")}`, recheckAfter: null,
  };
}

/** 11) تحليل محتوى الصفحة — Heuristic Analysis من محرك المستخدم (كلمات مفتاحية + نماذج دخول) */
const PHISH_KEYWORDS: string[] = [
  // إنجليزية — قائمة المستخدم الأصلية
  "verify your account", "update now", "suspended", "unusual activity", "account locked",
  "confirm your identity", "click here to",
  // عربية — نماذج تصيّد شائعة في المنطقة
  "تأكيد حسابك", "حسابك معلق", "تم تعليق حسابك", "تحديث بياناتك", "التحقق من هويتك",
  "تم حظر حسابك", "معلومات البطاقة", "بطاقتك البنكية", "نشاط غير معتاد", "استرداد الأموال",
  "رمز التحقق", "اضغط هنا فوراً",
];

const MAX_PAGE_BYTES = 512 * 1024; // نقرأ 512KB فقط من أي صفحة

async function testContentScan(startUrl: string, bareHost: string, signal?: AbortSignal): Promise<TestResult> {
  const t0 = Date.now();
  const W = 10;

  let html: string;
  let finalHost: string;
  try {
    const res = await guardedGet(startUrl, {
      signal, timeoutMs: 10_000, maxBytes: MAX_PAGE_BYTES, maxRedirects: MAX_REDIRECTS,
      bodyTypes: ["text/html", "application/xhtml+xml"],
      userAgent: "DeraakScanner/1.4 (+content-analysis)",
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
    const ctype = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    finalHost = new URL(res.url).hostname.replace(/^www\./, "");
    if (ctype !== "text/html" && ctype !== "application/xhtml+xml") {
      // ملف تنزيل/صورة/JSON — لا محتوى تصيّد نصياً لتحليله
      return {
        id: "content_scan", label: "تحليل محتوى الصفحة", status: "skipped", weight: 0, maxWeight: W,
        detail: `المحتوى من نوع ${ctype.split(";")[0] || "غير معروف"} وليس صفحة HTML قابلة للتحليل الاستدلالي`,
        sources: ["جلب فعلي"], durationMs: Date.now() - t0,
        evidence: "فحص ترويسة Content-Type فعلي", recheckAfter: null,
      };
    }
    html = new TextDecoder("utf-8", { fatal: false }).decode(res.body);
  } catch (e) {
    signal?.throwIfAborted();
    // إصلاح جوهري لمنطق المستخدم الأصلي: فشل جلب الصفحة (+20 عنده) لا يعني خطورة —
    // المواقع التي تحجب الروبوتات أو بطيئة الإقلاع ليست خبيثة بالضرورة، فالحالة «تعذر» لا تُحسب ضد الرابط
    const msg = e instanceof Error ? e.message : "خطأ";
    return {
      id: "content_scan", label: "تحليل محتوى الصفحة", status: "skipped", weight: 0, maxWeight: W,
      detail: `تعذر تحميل محتوى الصفحة (${msg.slice(0, 80)}) — قد يحجب الموقع طلبات الفحص الآلي؛ فشل الجلب ليس دليل خطر ولا دليل سلامة`,
      sources: ["جلب فعلي"], durationMs: Date.now() - t0,
      evidence: "محاولة جلب فعلية فشلت — لا استنتاج بلا محتوى", recheckAfter: null,
    };
  }

  // استخراج النص: إزالة السكربتات والأنماط والوسوم
  const visible = html
    .replace(/<script[\s\S]*?<\/script/gi, " ")
    .replace(/<style[\s\S]*?<\/style/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();

  const matches = PHISH_KEYWORDS.filter((k) => visible.includes(k.toLowerCase()));

  // نموذج كلمة مرور على نطاق غير رسمي = أقوى مؤشر تصيّد نصي
  const hasPasswordInput = /type=["']?password/i.test(html);
  const reg = registrableDomain(bareHost);
  const isBrandHost = BRANDS.some((b) =>
    b.official.some((d) => reg === d || reg.endsWith("." + d))
  );

  // عدّ الروابط الخارجية (فكرة المستخدم — محدودة العد وإلا أي موقع إخباري سيعاقب)
  let external = 0;
  const hrefs = html.match(/href=["'](https?:\/\/[^"']+)/gi) ?? [];
  const seen = new Set<string>();
  for (const h of hrefs) {
    if (seen.size >= 100) break;
    const host2 = extractHost(h.slice(6));
    if (host2) {
      const r2 = registrableDomain(host2.replace(/^www\./, ""));
      if (r2 && r2 !== reg && !seen.has(r2)) {
        seen.add(r2);
        external++;
      }
    }
  }

  // الحكم: نموذج دخول على نطاق غير رسمي أو ≥2 عبارة تصيّد → فشل؛ عبارة واحدة → تحذير
  if (hasPasswordInput && !isBrandHost) {
    return {
      id: "content_scan", label: "تحليل محتوى الصفحة", status: "fail", weight: W, maxWeight: W,
      detail: `الصفحة تحتوي نموذج إدخال كلمة مرور على نطاق غير معتمد كنطاق رسمي (${finalHost}) — أسلوب جمع بيانات الدخول الكلاسيكي في التصيّد${matches.length ? `، مع عبارات مشبوهة: ${matches.slice(0, 3).join("، ")}` : ""}`,
      sources: ["جلب فعلي"], durationMs: Date.now() - t0,
      evidence: `تحليل فعلي للمحتوى (${Math.min(html.length, MAX_PAGE_BYTES) / 1024 | 0}KB) — نموذج password + ${external} نطاق خارجي`,
      recheckAfter: null,
    };
  }
  if (matches.length >= 2) {
    return {
      id: "content_scan", label: "تحليل محتوى الصفحة", status: "fail", weight: W, maxWeight: W,
      detail: `تم العثور على ${matches.length} عبارات تصيّد معروفة في نص الصفحة: ${matches.slice(0, 4).join("، ")} — محتوى يستخدم أساليب الضغط الاجتماعي المعتادة` + (hasPasswordInput ? " مع نموذج إدخال بيانات" : ""),
      sources: ["جلب فعلي"], durationMs: Date.now() - t0,
      evidence: `تحليل فعلي لنص الصفحة — العبارات المطابقة: ${matches.join("، ")}`, recheckAfter: null,
    };
  }
  if (matches.length === 1) {
    return {
      id: "content_scan", label: "تحليل محتوى الصفحة", status: "warn", weight: Math.ceil(W / 2), maxWeight: W,
      detail: `تم العثور على عبارة تصيّد شائعة واحدة («${matches[0]}») — قد يكون استخدامها مشروعاً في سياقها، لكن يُستحسن الحذر قبل إدخال أي بيانات`,
      sources: ["جلب فعلي"], durationMs: Date.now() - t0,
      evidence: `تحليل فعلي لنص الصفحة — مطابقة واحدة: ${matches[0]}`, recheckAfter: null,
    };
  }

  return {
    id: "content_scan", label: "تحليل محتوى الصفحة", status: "pass", weight: 0, maxWeight: W,
    detail: `نص الصفحة خالٍ من عبارات التصيّد المعروفة (${PHISH_KEYWORDS.length} عبارة فُحصت)${hasPasswordInput ? "، ونموذج الدخول موجود على نطاق معتمد رسمياً" : "، ولا نموذج جمع بيانات حساسة"}`, 
    sources: ["جلب فعلي"], durationMs: Date.now() - t0,
    evidence: `تحليل فعلي لنص الصفحة (${Math.min(html.length, MAX_PAGE_BYTES) / 1024 | 0}KB) — ${external} نطاق خارجي، ${matches.length} مطابقات`,
    recheckAfter: null,
  };
}

// ---------- بناء الحكم والتوصية ----------
/**
 * حدود دنيا للدرجة مبنية على الدليل القاطع — ليست عشوائية، كل حد له سبب موثق:
 *  - دليل خارجي قاطع (قوائم تصيّد/سمعة/برمجيات خبيثة): لا يقل عن 80
 *  - بلاغ مجتمعي مباشر على الرابط نفسه: لا يقل عن 65 (تجربة مستخدمين حقيقية)
 *  - انتحال علامة تجارية مؤكد: لا يقل عن 45 (نمط تصيّد كلاسيكي مثبت)
 */
function applyEvidenceFloors(score: number, tests: TestResult[], exactReports: number): number {
  let s = score;
  const has = (id: string, st: TestStatus) => tests.find((t) => t.id === id)?.status === st;
  if (has("phishing", "fail") || has("reputation", "fail") || has("malware", "fail") || has("threat_intel", "fail"))
    s = Math.max(s, 80);
  if (exactReports >= 1) s = Math.max(s, 65);
  if (has("impersonation", "fail")) s = Math.max(s, 45);
  return Math.min(100, s);
}

function buildVerdictAndTier(score: number, tests: TestResult[], exactReports: number, guardOk: boolean): { tier: RiskTier; verdict: Verdict; floored: number } {
  let floored = applyEvidenceFloors(score, tests, exactReports);
  // الهدف الذي رفضه حارس SSRF لا يمكن التحقق منه — لا يُحكم «آمن» أبداً
  if (!guardOk) floored = Math.max(floored, 40);
  const tier: RiskTier = floored < 20 ? "low" : floored < 40 ? "limited" : floored < 60 ? "medium" : floored < 80 ? "high" : "critical";
  let verdict: Verdict = floored >= 60 ? "dangerous" : floored >= 20 ? "suspicious" : "safe";
  // لا «آمن» بلا أدلة: إن تعذر اختبار التصيّد أو توجد أخطاء فالحد الأدنى مشبوه
  const phishing = tests.find((t) => t.id === "phishing");
  const criticalErrors = tests.filter((t) => t.status === "error" && (t.id === "phishing" || t.id === "reputation")).length;
  if (verdict === "safe" && (criticalErrors > 0 || phishing?.status === "error" || !guardOk)) verdict = "suspicious";
  if (exactReports >= 3) verdict = "dangerous";
  if (exactReports > 0 && verdict === "safe") verdict = "suspicious";
  return { tier, verdict, floored };
}

function buildOverall(tier: RiskTier, coverage: ScanReport["coverage"]): string {
  const base: Record<RiskTier, string> = {
    low: "الرابط آمن نسبياً وفق كل الفحوصات المنفذة",
    limited: "الرابط يظهر مؤشرات بسيطة تستدعي الحذر دون دليل خطر مباشر",
    medium: "الرابط مشبوه — تجمع بين مؤشرات خطورة متعددة",
    high: "الرابط خطير على الأرجح — مؤشرات قوية ومتعددة للنصب",
    critical: "الرابط شبه مؤكد أنه تصيّد أو نصب — لا تفتحه ولا تُدخل بياناتك فيه إطلاقاً",
  };
  if (coverage.skipped > 0 || coverage.errored > 0) {
    return `${base[tier]} — مع ملاحظة أن ${coverage.skipped + coverage.errored} اختباراً لم يُنفَّذ أو فشل، فالتغطية جزئية`;
  }
  return base[tier];
}

function buildRecommendation(tier: RiskTier, badge: BadgeLevel | null): string {
  switch (tier) {
    case "low":
      return badge === "official"
        ? "هذا نطاق رسمي معتمد ومتحقق من سلامته. يمكنك التعامل معه بثقة، ومع ذلك لا تُدخل بيانات حساسة إلا بعد التأكد من وجود قفل الأمان في شريط العنوان."
        : "يمكنك المتابعة بحذر اعتيادي. راقب أي طلب غير معتاد لبيانات شخصية أو دفع حتى داخل المواقع تبدو طبيعية.";
    case "limited":
      return "لا حاجة للقلق الشديد، لكن لا تُدخل بيانات دفع أو هوية حساسة إلا إذا كنت واثقاً من مصدر الرابط، وفضّل الدخول من الموقع الرسمي مباشرة.";
    case "medium":
      return "لا تُدخل أي بيانات دخول أو دفع في هذا الرابط. إن كنت بحاجة للتعامل مع الجهة المزعومة، ادخل موقعها الرسمي بكتابة عنوانه بنفسك.";
    case "high":
      return "ابتعد عن هذا الرابط ولا تفتحه من جهاز يحمل بيانات حساسة. إن وصلك عبر رسالة، أبلغ الجهة الرسمية المُنتحَلة إن وجدت وأبلغ مجتمع درعك.";
    case "critical":
      return "لا تفتح هذا الرابط إطلاقاً ولا تحمّل أي ملف منه ولا تشاركه مع أحد. أبلغ عنه فوراً في درعك لتحمي بقية المستخدمين.";
  }
}

// ---------- المُشغِّل الرئيسي ----------
/**
 * تفصيل الخطورة على الأبعاد الثلاثة — من get_final_verdict في محرك المستخدم:
 * (structural_risk / content_risk / intel_risk) — كل بُعد يجمع أوزان اختباراته
 * مع عدد الاختبارات المنفذة فعلاً، ليقرأ المستخدم من أين جاءت الدرجة.
 */
const DIMENSION_GROUPS: Array<{
  id: "structure" | "content" | "intel";
  label: string;
  description: string;
  testIds: string[];
}> = [
  {
    id: "structure",
    label: "بنية الرابط",
    description: "خدع النطاق والتمويه، انتحال العلامات، الشهادة، التحويلات، وعمر النطاق",
    testIds: ["structure", "impersonation", "redirects", "ssl", "domain_age"],
  },
  {
    id: "content",
    label: "محتوى الصفحة",
    description: "تحليل فعلي لنص الصفحة: عبارات التصيّد ونماذج جمع بيانات الدخول",
    testIds: ["content_scan"],
  },
  {
    id: "intel",
    label: "استخبارات التهديدات",
    description: "قواعد التصيّد العالمية، سمعة النطاق وعناوينه، قواعد التهديدات الحية، وبلاغات المجتمع",
    testIds: ["phishing", "reputation", "malware", "threat_intel", "local_reports"],
  },
];

function buildDimensions(tests: TestResult[]): ScanReport["dimensions"] {
  return DIMENSION_GROUPS.map((g) => {
    const groupTests = g.testIds
      .map((id) => tests.find((t) => t.id === id))
      .filter((t): t is TestResult => Boolean(t));
    return {
      id: g.id,
      label: g.label,
      description: g.description,
      score: groupTests.reduce((s, t) => s + t.weight, 0),
      max: groupTests.reduce((s, t) => s + t.maxWeight, 0),
      executed: groupTests.filter((t) => t.status === "pass" || t.status === "warn" || t.status === "fail").length,
      total: groupTests.length,
    };
  });
}

/** v3.6.1 — اشتقاق العلامة من التغطية والدرجة (مشترك بين المسار الطازج والمخزن المحدَّث) */
function deriveBadge(coverage: ScanReport["coverage"], score: number, bareHost: string): { badge: BadgeLevel | null; badgeBrand?: string } {
  const officialBrand = BRANDS.find((b) => {
    const reg = registrableDomain(bareHost);
    return b.official.some((d) => reg === d || reg.endsWith("." + d));
  });
  if (officialBrand) return { badge: "official", badgeBrand: officialBrand.name };
  if (coverage.skipped === 0 && coverage.errored === 0 && score < 20) return { badge: "verified" };
  if (coverage.skipped === 0 && coverage.errored === 0 && score < 40) return { badge: "partial" };
  return { badge: null };
}

export async function runAdvancedScan(rawInput: string, options: { signal?: AbortSignal } = {}): Promise<ScanReport> {
  const signal = options.signal;
  signal?.throwIfAborted();
  const started = Date.now();
  const raw = rawInput.trim();
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  const host = extractHost(withScheme);
  if (!host) throw new Error("تعذر استخراج نطاق صالح من المدخل");

  const cached = cacheGet(withScheme);
  if (cached) {
    // v3.6.1 — إصابة الكاش لا تعيد نتيجة مجتمع قديمة: بلاغات درعك تُقاس لحظياً،
    // والدرجة والحكم والتغطية يُعاد حسابهم إن تغيّرت حالة البلاغات (تأكيد/رفض جديد).
    const url = new URL(withScheme);
    const local = await withAbort(testLocalReports(url, host), signal);
    signal?.throwIfAborted();
    const tests = cached.report.tests.map((t) => (t.id === "local_reports" ? local.result : t));
    const totalScore = tests.reduce((acc, t) => acc + t.weight, 0);
    const { tier, verdict, floored } = buildVerdictAndTier(Math.min(100, Math.round(totalScore)), tests, local.exactReports, cached.guardOk);
    const coverage = {
      executed: tests.filter((t) => t.status === "pass" || t.status === "warn" || t.status === "fail").length,
      errored: tests.filter((t) => t.status === "error").length,
      skipped: tests.filter((t) => t.status === "skipped").length,
      total: tests.length,
    };
    const { badge, badgeBrand } = deriveBadge(coverage, floored, host.replace(/^www\./, ""));
    const reasons = tests
      .filter((t) => t.status === "fail" || t.status === "warn")
      .map((t) => `${t.label}: ${t.detail}`);
    const refreshed: ScanReport = {
      ...cached.report,
      tests,
      score: floored,
      tier,
      verdict,
      coverage,
      badge,
      badgeBrand,
      reasons,
      dimensions: buildDimensions(tests),
      scannedAt: new Date().toISOString(),
      cacheHit: true,
    };
    // نحدّث المخزون بالمحتوى المحدَّث دون تزحيف نافذة TTL — الفحوص الخارجية تنتهي بحسب أول فحص
    scanCache.set(withScheme, { ...cached, report: { ...refreshed, cacheHit: undefined } });
    return refreshed;
  }

  const url = new URL(withScheme);
  const bareHost = host.replace(/^www\./, "");

  const structure = testStructure(withScheme, url, host);
  const structureExecHit = EXECUTABLE_EXT.test(url.pathname);

  // الحارس أولاً: هل يمكن الاتصال بهذا المضيف بأمان؟ ثم عناوينه للفحص
  const guard = await guardOutboundUrl(withScheme, { signal });
  // Every later destination connection validates and pins its own current DNS
  // answers. Reputation feeds connect only to their fixed provider endpoints.
  const ips: string[] = guard.ok ? (guard.ips ?? []) : [];

  const [phish, rep, mal, age, ssl, redirects, local, intel, content] = await withAbort(Promise.all([
    testPhishing(url, host, signal),
    testReputation(url, host, ips, signal),
    testMalware(url, host, structureExecHit, ips, signal),
    testDomainAge(host, signal),
    testSsl(url, signal),
    testRedirects(withScheme, signal),
    testLocalReports(url, host),
    testThreatIntel(url, bareHost, signal),
    testContentScan(withScheme, bareHost, signal),
  ]), signal);
  signal?.throwIfAborted();

  const impersonation = testImpersonation(host, age.ageDays ?? null);
  const tests = [structure, phish.result, rep.result, mal.result, impersonation, age, redirects, ssl, local.result, intel, content];

  const totalScore = tests.reduce((s, t) => s + t.weight, 0);
  const rawScore = Math.min(100, Math.round(totalScore));
  const { tier, verdict, floored } = buildVerdictAndTier(rawScore, tests, local.exactReports, guard.ok);
  const score = floored;
  const coverage = {
    executed: tests.filter((t) => t.status === "pass" || t.status === "warn" || t.status === "fail").length,
    errored: tests.filter((t) => t.status === "error").length,
    skipped: tests.filter((t) => t.status === "skipped").length,
    total: tests.length,
  };

  // العلامة الخضراء: رسمي / متحقق كلياً / تحقق جزئي — v3.6.1 عبر مشتق مشترك
  const { badge, badgeBrand } = deriveBadge(coverage, score, bareHost);

  const reasons = tests
    .filter((t) => t.status === "fail" || t.status === "warn")
    .map((t) => `${t.label}: ${t.detail}`);

  const sourceMap = new Map<string, FeedMeta>();
  for (const m of rep.sourceMetas) sourceMap.set(m.id, m);
  if (phish.meta) sourceMap.set("phishing-army", phish.meta);
  if (mal.meta) sourceMap.set("botvrij", mal.meta);
  const cinsMeta = await withAbort(getCinsBadIps(), signal);
  if (cinsMeta.meta) sourceMap.set("cins-army", cinsMeta.meta);
  if (intel.status !== "error" && intel.status !== "skipped") {
    sourceMap.set("otx-live", {
      id: "otx-live",
      name: "AlienVault OTX — نبضات استخباراتية حية (بدون مفتاح)",
      url: "https://otx.alienvault.com",
      count: intel.status === "fail" ? 1 : 0,
      fetchedAt: new Date().toISOString(),
    });
  }

  const report: ScanReport = {
    url: url.toString(),
    host: bareHost,
    score,
    tier,
    verdict,
    overall: buildOverall(tier, coverage),
    recommendation: buildRecommendation(tier, badge),
    tests,
    reasons,
    sources: [...sourceMap.values()],
    badge,
    badgeBrand,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    coverage,
    dimensions: buildDimensions(tests),
  };

  signal?.throwIfAborted();
  cachePut(withScheme, report, guard.ok, local.exactReports);
  return report;
}
