/**
 * v3.4.3 — درع SSRF للمختبر الأخلاقي: لا اتصال يخرج من هذه المكتبة إلا
 * بعد سلسلة تحقق صارمة. القواعد:
 *
 * 1. بروتوكول http/https حصراً — لا file:// ولا gopher:// ولا غيرهما.
 * 2. لا بيانات دخول داخل الرابط (user:pass@host).
 * 3. النطاق يجب أن يبدو نطاقاً عاماً حقيقياً — يُرفض localhost وsubnets
 *    وعناوين IP الخاصة مباشرة.
 * 4. بعد حل DNS: كل عنوان A/AAAA الناتج يجب أن يكون عاماً — يُرفض الطلب
 *    كلياً إن أحّل أحدها لحلقة داخلية أو شبكة خاصة أو رابط metadata.
 * 5. fetch مصان: مهلة صارمة، إعادة توجيه تُتحقق يدوياً عنواناً عنواناً
 *    (لا متابعة آمنة عمياء)، سقف بايتات، وبلا تخزين أي استجابة على القرص.
 *
 * v3.4.6 — TOCTOU (حل DNS ثم الاتصال قد يعيد الحل لبصمة مغايرة — rebinding):
 * - التخفيف المطبق هنا: «حل مزدوج متسق» — بعد التحقق يعاد حل النطاق فوراً
 *   قبل الاتصال، وأي تغيّر في مجموعة العناوين (أو ظهور عنوان ممنوع في المجموعة
 *   الجديدة) يُسقط الطلب فوراً. النافذة المتبقية نظرية وضيقة (بين الحل الثاني
 *   واتصال النواة) — التثبيت الكامل لعنوان الوجهة يحتاج dispatcher مخصصاً
 *   (undici في Node) أو عزل شبكي من مستوى النظام، وكلاهما غير متاح في بيئة
 *   تشغيل Bun الحالية — موثق بصدق في تقرير النشر.
 * - بوابة النشر: الفحص النشط الصادر معطل افتراضياً (LAB_ACTIVE_SCAN=1 لتشغيله
 *   صراحةً بعد تأكيد عزل الشبكة) — التحقق بالملكية عبر TXT (DNS حصراً) يبقى متاحاً.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** بوابة الفحص النشط الصادر — افتراضي معطل حتى يفعّله النشر صراحةً */
export function isLabActiveScanEnabled(): boolean {
  return process.env.LAB_ACTIVE_SCAN === "1";
}

const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);
const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback", "metadata", "metadata.google.internal", "instance-data"]);
const BLOCKED_PORTS = new Set([22, 23, 25, 53, 135, 139, 445, 587, 993, 1433, 3306, 3389, 5432, 6379, 27017, 11211]);

/** نطاق IP الخاص/الداخلي/metadata — القائمة الشاملة للرفض */
export function isForbiddenIp(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10/8
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local + 169.254.169.254 metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
    if (a === 192 && b === 168) return true; // 192.168/16
    if (a === 192 && b === 0 && ip.split(".")[2] === "0") return true; // 192.0.2/24 TEST-NET
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 benchmark
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (fam === 6) {
    const low = ip.toLowerCase();
    if (low === "::" || low === "::1") return true; // unspecified + loopback
    if (low.startsWith("fc") || low.startsWith("fd")) return true; // fc00::/7 unique-local
    if (low.startsWith("fe8") || low.startsWith("fe9") || low.startsWith("fea") || low.startsWith("feb")) return true; // fe80::/10 link-local
    if (low.startsWith("::ffff:")) {
      const mapped = low.replace("::ffff:", "");
      if (isIP(mapped) === 4) return isForbiddenIp(mapped);
    }
    if (low.startsWith("64:ff9b")) return true; // NAT64 known-prefix
    if (low.startsWith("2002:")) {
      // 6to4 — أول 32 بت عنوان IPv4 مضمّن
      const hex = low.slice(5, 13);
      try {
        const v4 = [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(".");
        return isForbiddenIp(v4);
      } catch {
        return true;
      }
    }
    return false;
  }
  return true; // عائلة غير معروفة → رفض آمن
}

/** هل النص عنوان IP حرفي (لا نطاق)؟ */
export function isIpLiteral(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "");
  return isIP(bare) > 0;
}

/** تنظيف نطاق مُدخل من المستخدم — للتحقق من الملكية قبل أي شيء */
export function normalizeDomain(raw: string): { ok: true; domain: string } | { ok: false; reason: string } {
  const d = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!d || d.length > 253) return { ok: false, reason: "النطاق فارغ أو طويل بلا منطق" };
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) {
    return { ok: false, reason: "صيغة النطاق غير صالحة — اكتبه مثل: example.com (بلا مسار ولا بروتوكول ولا مسافات)" };
  }
  if (isIpLiteral(d)) return { ok: false, reason: "التحقق بالملكية يكون على نطاق (domain) — لا عنوان IP مباشر" };
  if (BLOCKED_HOSTNAMES.has(d)) return { ok: false, reason: "هذا الاسم محجوز داخلياً ولا يُقبل للفحص" };
  if (d.split(".").length < 2) return { ok: false, reason: "النطاق يجب أن يضم لاحقة حقيقية (مثل: example.com)" };
  return { ok: true, domain: d };
}

export interface SafeUrlVerdict {
  ok: boolean;
  reason?: string;
  url?: URL;
  resolvedIps?: string[];
}

/** التحقق الكامل من الرابط قبل أي اتصال — الحل ثم الفحص ثم القبول */
export async function validateOutboundUrl(rawUrl: string): Promise<SafeUrlVerdict> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "الرابط غير صالح" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: `البروتوكول ${url.protocol} غير مسموح — http/https حصراً` };
  }
  if (url.username || url.password) return { ok: false, reason: "روابط ببيانات دخول مرفوضة" };
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!ALLOWED_PORTS.has(port)) return { ok: false, reason: `المنفذ ${port} غير مسموح للفحص` };
  if (BLOCKED_PORTS.has(port)) return { ok: false, reason: `المنفذ ${port} محجوب (خدمات شبكة/قواعد بيانات)` };

  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host)) return { ok: false, reason: "النطاق محجوز داخلياً — مرفوض" };

  // عنوان IP حرفي: فحصه مباشرة بلا DNS
  if (isIpLiteral(host)) {
    const bare = host.replace(/^\[|\]$/g, "");
    if (isForbiddenIp(bare)) return { ok: false, reason: `العنوان ${bare} داخل نطاقات محجوبة (حلقة داخلية/شبكة خاصة/metadata) — حماية SSRF` };
    return { ok: true, url, resolvedIps: [bare] };
  }

  // نطاق: حل DNS ثم فحص كل العناوين — أي عنوان ممنوع يُسقط الطلب كله
  let addrs: Array<{ address: string; family: number }>;
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    return { ok: false, reason: "تعذر حل النطاق DNS — تحقق من الاسم" };
  }
  if (!addrs.length) return { ok: false, reason: "النطاق بلا عناوين DNS" };
  const ips = addrs.map((a) => a.address);
  for (const ip of ips) {
    if (isForbiddenIp(ip)) {
      return { ok: false, reason: `النطاق يحوّل إلى عنوان محجوب (${ip}) — حماية SSRF ضد الحلقة الداخلية ومetadata` };
    }
  }
  return { ok: true, url, resolvedIps: ips };
}

export interface GuardedFetchResult {
  ok: boolean;
  reason?: string;
  status?: number;
  headers?: Record<string, string>;
  bodySample?: string;
  finalUrl?: string;
  redirects?: number;
}

/**
 * GET مصان بلا تخزين — يتبع إعادة التوجيه يدوياً (حتى 2 قفزات) ويعيد
 * التحقق من كل وجهة عبر validateOutboundUrl قبل الاتصال بها. لا يقرأ
 * إلا مقدمة محدودة من الجسم (لنص التحقق .well-known) ولا يكتب على القرص.
 */
export async function guardedGet(
  rawUrl: string,
  opts: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number; accept?: string },
): Promise<GuardedFetchResult> {
  const maxRedirects = opts.maxRedirects ?? 2;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxBytes = opts.maxBytes ?? 8192;
  let current = rawUrl;
  let redirects = 0;

  for (;;) {
    const verdict = await validateOutboundUrl(current);
    if (!verdict.ok || !verdict.url) return { ok: false, reason: verdict.reason };

    // v3.4.6 — درع rebinding: حل ثانٍ متسق فور الاتصال — تغيّر مجموعة العناوين
    // أو ظهور عنوان ممنوع في المجموعة الجديدة يُسقط الطلب قبل أي بايت صادر.
    if (!isIpLiteral(verdict.url.hostname)) {
      let reAddrs: Array<{ address: string; family: number }>;
      try {
        reAddrs = await lookup(verdict.url.hostname, { all: true, verbatim: true });
      } catch {
        return { ok: false, reason: "فشل الحل الثاني قبل الاتصال — رفض (درع rebinding)" };
      }
      if (!reAddrs.length) return { ok: false, reason: "النطاق فقد عناوينه قبل الاتصال — رفض" };
      const before = new Set(verdict.resolvedIps ?? []);
      for (const a of reAddrs) {
        if (isForbiddenIp(a.address)) {
          return { ok: false, reason: `الحل الثاني أعاد عنواناً محجوباً (${a.address}) — رفض (محاولة rebinding)` };
        }
        if (!before.has(a.address)) {
          return { ok: false, reason: "مجموعة عناوين DNS تغيّرت بين التحقق والاتصال — رفض (درع rebinding)" };
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(verdict.url, {
        method: "GET",
        redirect: "error", // التوجيه يُعالج يدوياً بتحقق كامل لكل قفزة
        signal: controller.signal,
        cache: "no-store",
        headers: { "Accept": opts.accept ?? "text/*,application/json;q=0.5,*/*;q=0.1", "User-Agent": "DERAAK-Lab/3.6.0 (authorized-scan; +https://deraak.local)" },
      });
      const headerObj: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headerObj[k.toLowerCase()] = v.slice(0, 300);
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return { ok: false, reason: `إعادة توجيه بلا وجهة (${res.status})`, status: res.status };
        if (++redirects > maxRedirects) return { ok: false, reason: "تجاوز حد إعادة التوجيه — رفض", status: res.status };
        current = new URL(loc, verdict.url).toString();
        continue;
      }
      // قراءة مقدمة الجسم فقط حتى سقف البايتات
      const reader = res.body?.getReader();
      let bodySample = "";
      if (reader) {
        let received = 0;
        const chunks: Uint8Array[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          received += value.length;
          chunks.push(value);
          if (received >= maxBytes) {
            reader.cancel().catch(() => {});
            break;
          }
        }
        bodySample = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, maxBytes).toString("utf8");
      }
      return { ok: true, status: res.status, headers: headerObj, bodySample, finalUrl: verdict.url.toString(), redirects };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("abort") || msg.includes("timeout")) return { ok: false, reason: `تجاوز المهلة ${timeoutMs}ms — رفض`, status: undefined };
      if (msg.includes("redirect")) return { ok: false, reason: "إعادة توجيه مرفوضة من طبقة الحماية" };
      return { ok: false, reason: `تعذر الاتصال: ${msg.slice(0, 120)}` };
    } finally {
      clearTimeout(timer);
    }
  }
}
