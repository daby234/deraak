/**
 * حارس SSRF — يمنع خادم الفحص من الوصول إلى الشبكات الداخلية
 * والخدمات الحساسة (metadata، localhost، نطاقات خاصة).
 * كل اتصال صادر من محرك الفحص (TLS، إعادة توجيه) يمر من هنا أولاً.
 */
import dns from "node:dns/promises";

const BLOCKED_V4_RANGES: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["255.255.255.255", 32],
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true; // ما لا يمكن تحليله يُعامل كخطر
  for (const [base, bits] of BLOCKED_V4_RANGES) {
    const b = ipv4ToInt(base);
    if (b === null) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((n & mask) === (b & mask)) return true;
  }
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const v = ip.toLowerCase().split("%")[0];
  if (v === "::" || v === "::1") return true;
  if (v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return true; // link-local
  if (v.startsWith("fc") || v.startsWith("fd")) return true; // unique local
  if (v.startsWith("ff")) return true; // multicast
  if (v.startsWith("::ffff:")) return isPrivateIPv4(v.slice(7));
  return false;
}

export function isPrivateIp(ip: string): boolean {
  return ip.includes(":") ? isPrivateIPv6(ip) : isPrivateIPv4(ip);
}

/** أسماء مضيفين تُمنع حتى لو حُلّت لعناوين عامة (دفاع عميق) */
const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i,
  /^metadata\./i, /^0\.0\.0\.0$/, /^\[?::1\]?$/,
];

export interface GuardedTarget {
  ok: boolean;
  error?: string;
  url?: URL;
  ips?: string[];
}

/**
 * يتحقق من الرابط قبل أي اتصال: مخطط/منفذ آمنان، لا بيانات دخول،
 * والمضيف يُحلّ لعناوين IP عامة فقط.
 */
export async function guardOutboundUrl(raw: string): Promise<GuardedTarget> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "رابط غير صالح" };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "المخطط غير مسموح — يُسمح بـ http/https فقط" };
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    return { ok: false, error: "المنفذ غير قياسي — مسموح 80 و443 فقط" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "الرابط يحوي بيانات دخول (user:pass) — مرفوض" };
  }
  const host = url.hostname;
  if (BLOCKED_HOST_PATTERNS.some((p) => p.test(host))) {
    return { ok: false, error: "المضيف ممنوع (شبكة داخلية)" };
  }

  // مضيف بصيغة IP مباشرة — افحصه فوراً
  const rawHost = host.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$/.test(rawHost) || rawHost.includes(":")) {
    if (isPrivateIp(rawHost)) return { ok: false, error: "عنوان IP داخلي/خاص — مرفوض" };
    return { ok: true, url, ips: [rawHost] };
  }

  // حلّ DNS وتحقق من كل العناوين
  let addrs;
  try {
    addrs = await Promise.race([
      dns.lookup(rawHost, { all: true, verbatim: true }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("انتهت مهلة تحليل DNS")), 5000)),
    ]);
  } catch (e) {
    return { ok: false, error: `فشل تحليل DNS: ${e instanceof Error ? e.message : "خطأ"}` };
  }

  const ips = addrs.map((a) => a.address);
  if (ips.length === 0) return { ok: false, error: "لا عناوين IP للمضيف" };
  const privateHit = ips.find((ip) => isPrivateIp(ip));
  if (privateHit) {
    return { ok: false, error: "المضيف يُحلّ لعنوان شبكة داخلية — مرفوض (SSRF)" };
  }
  return { ok: true, url, ips };
}
