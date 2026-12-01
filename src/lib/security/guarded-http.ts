/** Bounded HTTP transport for untrusted URLs: validate and pin every hop. */
import http, { type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http";
import https from "node:https";
import {
  guardOutboundUrl, pinnedLookup, type ApprovedTarget, type LookupAll,
} from "./ssrf-guard";

export class OutboundRequestError extends Error {
  constructor(
    public readonly code: "blocked" | "redirects" | "too-large" | "encoding" | "network",
    message: string,
  ) { super(message); this.name = "OutboundRequestError"; }
}

export interface GuardedHttpOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headersOnly?: boolean;
  /** Only these MIME types are read. Other responses are closed at the headers. */
  bodyTypes?: string[];
  userAgent?: string;
}

export interface GuardedHttpResponse {
  url: string;
  status: number;
  headers: Headers;
  body: Uint8Array;
  chain: string[];
}

type RequestFactory = (
  url: URL,
  options: RequestOptions,
  callback: (response: IncomingMessage) => void,
) => ClientRequest;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function requestOnce(
  target: ApprovedTarget,
  options: GuardedHttpOptions,
  signal: AbortSignal,
  requestFactory: RequestFactory,
): Promise<Omit<GuardedHttpResponse, "chain">> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let settled = false;
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    const stop = (error?: unknown, result?: Omit<GuardedHttpResponse, "chain">) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      // Destroy before settling, including redirect/non-HTML/error response bodies.
      response?.destroy();
      request?.destroy();
      if (error) reject(error); else resolve(result!);
    };
    const aborted = () => stop(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", aborted, { once: true });
    try {
      request = requestFactory(target.url, {
        method: "GET",
        agent: false,
        lookup: pinnedLookup(target),
        maxHeaderSize: 16 * 1024,
        headers: {
          "User-Agent": options.userAgent ?? "DeraakScanner/1.4",
          // No transparent decompression or compression bombs in this transport.
          "Accept-Encoding": "identity",
          Connection: "close",
        },
      }, (incoming) => {
        response = incoming;
        if (settled || signal.aborted) { incoming.destroy(); aborted(); return; }
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
        }
        const status = incoming.statusCode ?? 0;
        const empty = { url: target.url.toString(), status, headers, body: new Uint8Array(0) };
        const contentType = (headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        if (options.headersOnly || REDIRECTS.has(status) || status < 200 || status >= 300 ||
            (options.bodyTypes && !options.bodyTypes.includes(contentType))) {
          stop(undefined, empty);
          return;
        }
        const encoding = (headers.get("content-encoding") ?? "identity").trim().toLowerCase();
        if (encoding && encoding !== "identity") {
          stop(new OutboundRequestError("encoding", "الصفحة تستخدم ترميز ضغط غير مدعوم للفحص المحدود"));
          return;
        }
        const maxBytes = options.maxBytes ?? 512 * 1024;
        const advertised = headers.get("content-length");
        if (advertised && /^\d+$/.test(advertised) && Number(advertised) > maxBytes) {
          stop(new OutboundRequestError("too-large", "تجاوز محتوى الصفحة حد القراءة الآمن"));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        incoming.on("data", (chunk: Buffer) => {
          if (settled) return;
          bytes += chunk.byteLength;
          if (bytes > maxBytes) {
            stop(new OutboundRequestError("too-large", "تجاوز محتوى الصفحة حد القراءة الآمن"));
            return;
          }
          chunks.push(chunk);
        });
        incoming.once("end", () => stop(undefined, { ...empty, body: Buffer.concat(chunks, bytes) }));
        incoming.once("error", () => stop(new OutboundRequestError("network", "انقطع استقبال محتوى الصفحة")));
        incoming.once("aborted", () => stop(new OutboundRequestError("network", "انقطع استقبال محتوى الصفحة")));
        incoming.once("close", () => {
          if (!incoming.complete && !settled) stop(new OutboundRequestError("network", "لم يكتمل استقبال الصفحة"));
        });
      });
      request.once("error", () => stop(new OutboundRequestError("network", "تعذر الاتصال بالوجهة")));
      if (settled) request.destroy(); else request.end();
    } catch (error) {
      stop(error);
    }
  });
}

/** Dependency injection is for isolated tests; routes use the default client below. */
export function createGuardedHttpClient(dependencies: { resolve?: LookupAll; request?: RequestFactory } = {}) {
  const requestFactory: RequestFactory = dependencies.request ??
    ((url, options, callback) => (url.protocol === "https:" ? https : http).request(url, options, callback));

  return async (raw: string, options: GuardedHttpOptions = {}): Promise<GuardedHttpResponse> => {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const maxBytes = options.maxBytes ?? 512 * 1024;
    const maxRedirects = options.maxRedirects ?? 5;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 0 ||
        !Number.isSafeInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > 10) {
      throw new Error("Invalid outbound limits");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException("انتهت مهلة الاتصال", "TimeoutError")), timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const chain: string[] = [];
    let current = raw;
    try {
      for (let hop = 0; hop <= maxRedirects; hop++) {
        signal.throwIfAborted();
        const target = await guardOutboundUrl(current, { resolve: dependencies.resolve, signal });
        if (!target.ok) throw new OutboundRequestError("blocked", target.error);
        signal.throwIfAborted();
        const canonical = target.url.toString();
        if (chain.includes(canonical)) throw new OutboundRequestError("redirects", "سلسلة إعادة توجيه دائرية");
        chain.push(canonical);
        const result = await requestOnce(target, { ...options, maxBytes }, signal, requestFactory);
        const location = result.headers.get("location");
        if (!REDIRECTS.has(result.status)) return { ...result, chain };
        if (!location) throw new OutboundRequestError("redirects", "إعادة التوجيه بلا وجهة صالحة");
        if (hop === maxRedirects) throw new OutboundRequestError("redirects", "تجاوز عدد عمليات إعادة التوجيه المسموح");
        try { current = new URL(location, target.url).toString(); }
        catch { throw new OutboundRequestError("redirects", "وجهة إعادة التوجيه غير صالحة"); }
      }
      throw new OutboundRequestError("redirects", "تعذر إكمال إعادة التوجيه");
    } finally {
      clearTimeout(timer);
    }
  };
}

export const guardedGet = createGuardedHttpClient();
