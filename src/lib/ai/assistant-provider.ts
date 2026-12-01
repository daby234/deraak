import type { ChatMessage } from "@/lib/ai/chat-contract";
import { DERAAK_ASSISTANT_SYSTEM } from "@/lib/ai/assistant-system";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
export const ASSISTANT_MODEL = "openai/gpt-oss-120b";
const MAX_UPSTREAM_BYTES = 512 * 1024;
const MAX_FRAME_CHARS = 64 * 1024;
const MAX_ANSWER_CHARS = 16_000;

type Environment = Record<string, string | undefined>;
type Fetcher = typeof fetch;
export type AssistantProviderEvent =
  | { type: "delta"; text: string }
  | { type: "done"; finishReason: "stop" | "length" };

export class AssistantProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "AssistantProviderError";
  }
}

export function getAssistantConfig(env: Environment = process.env) {
  const model = (env.GROQ_MODEL ?? ASSISTANT_MODEL).trim();
  const key = env.GROQ_API_KEY?.trim() ?? "";
  const configured = Boolean(key && key.length <= 512 && !/\s/.test(key) && model === ASSISTANT_MODEL);
  return { provider: "groq" as const, model: ASSISTANT_MODEL, configured };
}

function timeoutError() {
  return new AssistantProviderError("تأخر المساعد في الاستجابة. أعد المحاولة بعد قليل.", "provider_timeout", 504);
}
function cancelledError() {
  return new AssistantProviderError("تم إيقاف الإجابة.", "cancelled", 499);
}
function invalidStream() {
  return new AssistantProviderError("انقطع الرد قبل اكتماله. يمكنك إعادة المحاولة.", "incomplete_stream", 502);
}
function abortReason(signal: AbortSignal): AssistantProviderError {
  return signal.reason instanceof AssistantProviderError ? signal.reason : cancelledError();
}

function retryAfter(value: string | null): number {
  if (!value) return 60;
  const seconds = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60;
}

/** Race even injected transports against cancellation; never depend on a
 * provider or a mock stream to implement AbortSignal correctly. */
async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined);
    throw abortReason(signal);
  }
  let rejectAbort!: (error: AssistantProviderError) => void;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const stop = () => rejectAbort(abortReason(signal));
  signal.addEventListener("abort", stop, { once: true });
  try { return await Promise.race([promise, aborted]); }
  finally { signal.removeEventListener("abort", stop); }
}

export interface AssistantConnection {
  model: string;
  events: AsyncGenerator<AssistantProviderEvent>;
  cancel: () => void;
}

/** Actual hosted-model integration. The endpoint and model cannot be supplied
 * by a public request. Credentials never enter prompts, responses, or logs. */
export async function openAssistantStream(
  messages: ChatMessage[],
  options: {
    signal?: AbortSignal;
    fetchImpl?: Fetcher;
    env?: Environment;
    timeoutMs?: number;
    connectTimeoutMs?: number;
    idleTimeoutMs?: number;
  } = {},
): Promise<AssistantConnection> {
  const env = options.env ?? process.env;
  const config = getAssistantConfig(env);
  if (!config.configured) {
    throw new AssistantProviderError("المساعد غير مفعّل بعد. يحتاج مسؤول المنصة إلى إكمال إعداد الخدمة.", "not_configured", 503);
  }
  const upstream = new AbortController();
  const externalStop = () => upstream.abort(cancelledError());
  if (options.signal?.aborted) throw cancelledError();
  options.signal?.addEventListener("abort", externalStop, { once: true });
  const totalTimer = setTimeout(() => upstream.abort(timeoutError()), options.timeoutMs ?? 60_000);
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(totalTimer);
    clearTimeout(activityTimer);
    options.signal?.removeEventListener("abort", externalStop);
  };
  const cancel = () => {
    upstream.abort(cancelledError());
    void reader?.cancel().catch(() => undefined);
    cleanup();
  };
  const touch = () => {
    clearTimeout(activityTimer);
    activityTimer = setTimeout(() => upstream.abort(timeoutError()), options.idleTimeoutMs ?? 20_000);
  };
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    const connectTimer = setTimeout(() => upstream.abort(timeoutError()), options.connectTimeoutMs ?? 12_000);
    try {
      response = await abortable(fetchImpl(ENDPOINT, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: upstream.signal,
        headers: {
          Authorization: "Bearer " + env.GROQ_API_KEY!.trim(),
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "system", content: DERAAK_ASSISTANT_SYSTEM }, ...messages],
          stream: true,
          include_reasoning: false,
          reasoning_effort: "low",
          max_completion_tokens: 2048,
        }),
      }), upstream.signal);
    } finally { clearTimeout(connectTimer); }

    if (!response.ok) {
      // Never surface provider bodies: they can echo prompts or credentials.
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 429) throw new AssistantProviderError(
        "بلغت الخدمة حد الاستخدام المتاح. انتظر ثم أعد المحاولة.",
        "provider_rate_limit", 429, retryAfter(response.headers.get("retry-after")),
      );
      if (response.status === 401 || response.status === 403) throw new AssistantProviderError(
        "تعذر تفعيل اتصال المساعد. يحتاج مسؤول المنصة إلى مراجعة إعداد الخدمة.",
        "provider_configuration", 503,
      );
      throw new AssistantProviderError(
        "خدمة المساعد غير متاحة مؤقتًا. أعد المحاولة لاحقًا.",
        "provider_unavailable", 503,
      );
    }
    if (!response.body || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      void response.body?.cancel().catch(() => undefined);
      throw invalidStream();
    }
    reader = response.body.getReader();
    touch();
  } catch (error) {
    cleanup();
    upstream.abort();
    if (error instanceof AssistantProviderError) throw error;
    if (upstream.signal.aborted && upstream.signal.reason instanceof AssistantProviderError) throw upstream.signal.reason;
    throw new AssistantProviderError("تعذر الاتصال بخدمة المساعد. أعد المحاولة بعد قليل.", "provider_unavailable", 503);
  }

  const events = (async function* (): AsyncGenerator<AssistantProviderEvent> {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let buffer = "";
    let frame: string[] = [];
    let frameLength = 0;
    let answerChars = 0;
    let hasText = false;
    let finishReason: "stop" | "length" | undefined;
    let ended = false;

    function decodeFrame(data: string): AssistantProviderEvent | null {
      if (data === "[DONE]") {
        if (!hasText || !finishReason) throw invalidStream();
        ended = true;
        return { type: "done", finishReason };
      }
      let packet: unknown;
      try { packet = JSON.parse(data); } catch { throw invalidStream(); }
      if (!packet || typeof packet !== "object" || Array.isArray(packet)) throw invalidStream();
      const obj = packet as { error?: unknown; choices?: unknown; model?: unknown };
      if (obj.error) throw new AssistantProviderError("توقفت خدمة المساعد أثناء الإجابة. أعد المحاولة.", "provider_unavailable", 503);
      if (obj.model != null && obj.model !== config.model) throw invalidStream();
      if (!Array.isArray(obj.choices)) throw invalidStream();
      if (obj.choices.length === 0) return null; // Optional usage-only frame.
      const choice = obj.choices[0] as {
        delta?: { content?: unknown; tool_calls?: unknown; function_call?: unknown };
        finish_reason?: unknown;
      };
      if (!choice || typeof choice !== "object") throw invalidStream();
      if (choice.delta?.tool_calls || choice.delta?.function_call) throw invalidStream();
      if (choice.finish_reason != null) {
        if (choice.finish_reason !== "stop" && choice.finish_reason !== "length") throw invalidStream();
        finishReason = choice.finish_reason;
      }
      const text = choice.delta?.content;
      if (text == null || text === "") return null;
      if (typeof text !== "string") throw invalidStream();
      answerChars += text.length;
      if (answerChars > MAX_ANSWER_CHARS) throw new AssistantProviderError("تجاوز الرد الحد المتاح؛ اطلب إجابة أقصر.", "response_too_large", 502);
      hasText ||= text.trim().length > 0;
      touch();
      return { type: "delta", text };
    }

    try {
      while (!ended) {
        const chunk = await abortable(reader!.read(), upstream.signal);
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_UPSTREAM_BYTES) throw invalidStream();
        buffer += decoder.decode(chunk.value, { stream: true });
        let index: number;
        while (!ended && (index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "");
          buffer = buffer.slice(index + 1);
          if (line === "") {
            if (frame.length) {
              const event = decodeFrame(frame.join("\n"));
              frame = [];
              frameLength = 0;
              if (event) yield event;
            }
          } else if (line.startsWith("data:")) {
            const value = line.slice(5).replace(/^ /, "");
            frame.push(value);
            frameLength += value.length;
            if (frameLength > MAX_FRAME_CHARS) throw invalidStream();
          }
          // Ignore keep-alive comments and provider metadata fields.
        }
        if (!ended && buffer.length + frameLength > MAX_FRAME_CHARS) throw invalidStream();
      }
      if (!ended) throw invalidStream();
    } catch (error) {
      if (upstream.signal.aborted) throw abortReason(upstream.signal);
      if (error instanceof AssistantProviderError) throw error;
      throw invalidStream();
    } finally {
      cleanup();
      upstream.abort();
      try { await reader?.cancel(); } catch { /* The connection may already be closed. */ }
      try { reader?.releaseLock(); } catch { /* Cancellation owns a pending read. */ }
    }
  })();
  return { model: config.model, events, cancel };
}
