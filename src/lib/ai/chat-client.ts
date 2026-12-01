import { CHAT_CONSENT_VERSION, CHAT_LIMITS, type ChatMessage } from "./chat-contract";

export interface ChatMeta {
  provider: "groq";
  model: string;
  requestId: string;
  contextTrimmed: boolean;
  redacted?: boolean;
}

export interface ChatCompletion {
  finishReason: "stop" | "length";
  requestId: string;
}

export class ChatClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly requestId?: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "ChatClientError";
  }
}

type StreamCallbacks = {
  onMeta: (meta: ChatMeta) => void;
  onDelta: (text: string) => void;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function errorFromBody(value: unknown, status?: number): ChatClientError {
  if (record(value) && typeof value.error === "string" && value.error.trim()) {
    return new ChatClientError(
      value.error.slice(0, 500),
      typeof value.code === "string" ? value.code.slice(0, 80) : "request-failed",
      typeof value.requestId === "string" ? value.requestId.slice(0, 100) : undefined,
      typeof value.retryAfterSec === "number" && Number.isFinite(value.retryAfterSec)
        ? Math.max(0, Math.min(3600, Math.ceil(value.retryAfterSec)))
        : undefined,
    );
  }
  return new ChatClientError(
    status === 429 ? "وصلت إلى حد الطلبات. انتظر قليلاً ثم أعد المحاولة." : "تعذر الحصول على رد من المساعد. أعد المحاولة بعد قليل.",
    status === 429 ? "rate-limit" : "request-failed",
  );
}

function invalidStream(): ChatClientError {
  return new ChatClientError("وصل رد غير مكتمل أو غير صالح. يمكنك إعادة المحاولة دون إعادة كتابة سؤالك.", "invalid-stream");
}

/** Apply the bound to actual bytes, including chunked/proxy responses. */
export async function readChatJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  if (!response.body) throw invalidStream();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16 * 1024) throw invalidStream();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Consume named SSE events incrementally, including split Arabic UTF-8 bytes.
 * Only a terminal `done` event makes a response complete. */
export async function consumeChatStream(
  response: Response,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
  onActivity?: () => void,
): Promise<ChatCompletion> {
  if (!response.body || !response.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream")) throw invalidStream();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let meta: ChatMeta | undefined;
  let receivedChars = 0;
  let hasText = false;
  let receivedBytes = 0;
  let frames = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });

  function event(block: string): ChatCompletion | undefined {
    // Heartbeats and empty deltas count too; timeouts alone do not bound bytes.
    if (++frames > 8192 || block.length > CHAT_LIMITS.maxAssistantChars * 6 + 4096) throw invalidStream();
    let kind = "";
    const data: string[] = [];
    for (const line of block.split(/\r\n|\n|\r/)) {
      if (!line || line.startsWith(":")) continue;
      const separator = line.indexOf(":");
      const field = separator < 0 ? line : line.slice(0, separator);
      const raw = separator < 0 ? "" : line.slice(separator + 1);
      const value = raw.startsWith(" ") ? raw.slice(1) : raw;
      if (field === "event") kind = value;
      if (field === "data") data.push(value);
    }
    if (!data.length) return;
    let value: unknown;
    try { value = JSON.parse(data.join("\n")); } catch { throw invalidStream(); }
    if (!record(value)) throw invalidStream();
    if (kind === "error") throw errorFromBody(value);
    if (kind === "meta") {
      if (meta || value.provider !== "groq" || typeof value.model !== "string" || !value.model || value.model.length > 150 ||
        typeof value.requestId !== "string" || !value.requestId || value.requestId.length > 100 || typeof value.contextTrimmed !== "boolean") throw invalidStream();
      meta = { provider: "groq", model: value.model, requestId: value.requestId, contextTrimmed: value.contextTrimmed, ...(value.redacted === true ? { redacted: true } : {}) };
      callbacks.onMeta(meta);
      return;
    }
    if (!meta) throw invalidStream();
    if (kind === "delta") {
      if (typeof value.text !== "string") throw invalidStream();
      receivedChars += value.text.length;
      hasText ||= !!value.text.trim();
      if (receivedChars > CHAT_LIMITS.maxAssistantChars) throw invalidStream();
      if (value.text) callbacks.onDelta(value.text);
      return;
    }
    if (kind === "done") {
      if (!hasText || (value.finishReason !== "stop" && value.finishReason !== "length") || value.requestId !== meta.requestId) throw invalidStream();
      return { finishReason: value.finishReason, requestId: value.requestId };
    }
    throw invalidStream();
  }

  try {
    while (true) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) break;
      receivedBytes += chunk.value.byteLength;
      if (receivedBytes > 512 * 1024) throw invalidStream();
      onActivity?.();
      buffer += decoder.decode(chunk.value, { stream: true });
      let delimiter: RegExpExecArray | null;
      while ((delimiter = /\r\n\r\n|\n\n|\r\r/.exec(buffer))) {
        const block = buffer.slice(0, delimiter.index);
        buffer = buffer.slice(delimiter.index + delimiter[0].length);
        const complete = event(block);
        if (complete) return complete;
      }
      // Bound an unfinished frame after processing complete frames; a browser
      // may coalesce many legitimate small events into one network chunk.
      if (buffer.length > CHAT_LIMITS.maxAssistantChars * 6 + 4096) throw invalidStream();
    }
    decoder.decode();
    throw new ChatClientError("انقطع الاتصال قبل اكتمال الرد. الجزء الظاهر محفوظ هنا ويمكنك إعادة المحاولة.", "interrupted", meta?.requestId);
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** The browser only contacts our endpoint, after fresh consent for this provider. */
export async function requestChat(
  messages: ChatMessage[],
  options: StreamCallbacks & {
    consent: boolean;
    signal: AbortSignal;
    fetchImpl?: typeof fetch;
    totalTimeoutMs?: number;
    idleTimeoutMs?: number;
  },
): Promise<ChatCompletion> {
  if (!options.consent) throw new ChatClientError("وافق أولاً على إرسال المحادثة إلى Groq، أو استخدم مسار تجهيز البلاغ الخاص.", "consent-required");
  options.signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal.reason);
  options.signal.addEventListener("abort", abort, { once: true });
  const timeout = () => controller.abort(new ChatClientError("تأخر الرد أو توقف الاتصال. سؤالك محفوظ في المحادثة لإعادة المحاولة.", "timeout"));
  let idleTimer: ReturnType<typeof setTimeout>;
  const activity = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(timeout, options.idleTimeoutMs ?? 25_000);
  };
  const totalTimer = setTimeout(timeout, options.totalTimeoutMs ?? 70_000);
  activity();
  try {
    const response = await (options.fetchImpl ?? fetch)("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify({ messages, consent: true, consentVersion: CHAT_CONSENT_VERSION }),
    });
    if (!response.ok) {
      let value: unknown;
      try { value = await readChatJson(response, controller.signal); } catch { /* Reverse proxies may return HTML or an oversized response. */ }
      throw errorFromBody(value, response.status);
    }
    return await consumeChatStream(response, options, controller.signal, activity);
  } catch (error) {
    if (options.signal.aborted) throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    if (controller.signal.aborted && controller.signal.reason instanceof ChatClientError) throw controller.signal.reason;
    if (error instanceof ChatClientError) throw error;
    throw new ChatClientError("تعذر الاتصال بالمساعد. تحقق من اتصالك ثم أعد المحاولة؛ سؤالك محفوظ هنا.", "network-error");
  } finally {
    clearTimeout(totalTimer);
    clearTimeout(idleTimer!);
    options.signal.removeEventListener("abort", abort);
  }
}
