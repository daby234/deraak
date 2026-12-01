/** Validate every destination, then pin the connection to these DNS answers. */
import dns from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export type LookupAll = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

/** Only globally routed unicast addresses are eligible scan targets. */
export function isPrivateIp(ip: string): boolean {
  if (ip.includes("%") || !isIP(ip)) return true;
  try {
    // WHATWG normalization preserves IPv4-compatible IPv6; ipaddr.js alone
    // upgrades dotted ::a.b.c.d into mapped form and would lose that distinction.
    const canonical = isIP(ip) === 6 ? new URL("http://[" + ip + "]/").hostname.slice(1, -1) : ip;
    const address = ipaddr.parse(canonical);
    if (address.kind() === "ipv6") {
      const v6 = address as ipaddr.IPv6;
      if (v6.isIPv4MappedAddress()) return v6.toIPv4Address().range() !== "unicast";
      // Reject transition mechanisms, reserved ranges and non-global IPv6.
      return v6.range() !== "unicast" || !v6.match(ipaddr.IPv6.parse("2000::"), 3);
    }
    return address.range() !== "unicast";
  } catch {
    return true;
  }
}

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i,
  /^metadata\./i, /^metadata$/i,
];

export type GuardedTarget =
  | { ok: true; url: URL; ips: string[] }
  | { ok: false; error: string };
export type ApprovedTarget = Extract<GuardedTarget, { ok: true }>;

/** Stop waiting promptly on cancellation; a late DNS result cannot open a socket. */
export function withAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  if (signal.aborted) {
    // The operation may already be running. Always observe its rejection.
    void operation.catch(() => undefined);
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener("abort", aborted);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", aborted, { once: true });
    operation.then(
      (value) => { signal.removeEventListener("abort", aborted); resolve(value); },
      (error) => { signal.removeEventListener("abort", aborted); reject(error); },
    );
  });
}

export async function guardOutboundUrl(
  raw: string,
  options: { signal?: AbortSignal; resolve?: LookupAll; dnsTimeoutMs?: number } = {},
): Promise<GuardedTarget> {
  options.signal?.throwIfAborted();
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, error: "رابط غير صالح" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "المخطط غير مسموح — يُسمح بـ http/https فقط" };
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    return { ok: false, error: "المنفذ غير قياسي — مسموح 80 و443 فقط" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "الرابط يحوي بيانات دخول — مرفوض" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host.includes("%") || BLOCKED_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    return { ok: false, error: "المضيف ممنوع (شبكة داخلية)" };
  }
  // Canonicalize the host so Host/SNI and the validated DNS name agree.
  url.hostname = host.includes(":") ? "[" + host + "]" : host;
  url.hash = "";
  if (isIP(host)) {
    if (isPrivateIp(host)) return { ok: false, error: "عنوان IP غير عام — مرفوض" };
    return { ok: true, url, ips: [host] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("انتهت مهلة تحليل DNS")), options.dnsTimeoutMs ?? 5000);
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  try {
    signal.throwIfAborted();
    const resolve = options.resolve ?? ((name: string) => dns.lookup(name, { all: true, verbatim: true }));
    const addresses = await withAbort(resolve(host), signal);
    signal.throwIfAborted();
    const ips = [...new Set(addresses.map((answer) => answer.address))];
    if (!ips.length) return { ok: false, error: "لا عناوين IP للمضيف" };
    if (ips.some(isPrivateIp)) {
      return { ok: false, error: "المضيف يُحلّ لعنوان غير عام — مرفوض (SSRF)" };
    }
    return { ok: true, url, ips };
  } catch {
    // Propagate caller cancellation, but report ordinary DNS failures as unavailable.
    options.signal?.throwIfAborted();
    return { ok: false, error: "تعذر تحليل DNS ضمن المهلة المحددة" };
  } finally {
    clearTimeout(timer);
  }
}

/** No resolver is called here: sockets may use only the already validated answers. */
export function pinnedLookup(target: ApprovedTarget): LookupFunction {
  const hostname = target.url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const approved = target.ips.map((address) => ({ address, family: isIP(address) }));
  if (!approved.length || approved.some((answer) => isPrivateIp(answer.address))) {
    throw new Error("لا عناوين عامة معتمدة للاتصال");
  }
  return ((requested: string, options: { all?: boolean; family?: number }, callback: (...args: unknown[]) => void) => {
    if (requested.replace(/\.$/, "").toLowerCase() !== hostname) {
      callback(new Error("اسم المضيف لا يطابق الوجهة المعتمدة"));
      return;
    }
    const candidates = options.family ? approved.filter((answer) => answer.family === options.family) : approved;
    if (!candidates.length) { callback(new Error("لا عنوان معتمد لعائلة الاتصال")); return; }
    if (options.all) callback(null, candidates);
    else callback(null, candidates[0].address, candidates[0].family);
  }) as LookupFunction;
}
