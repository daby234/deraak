import { CHAT_LIMITS, type ChatMessage } from "./chat-contract";
import { ChatClientError, readChatJson, requestChat, type ChatMeta } from "./chat-client";

export interface ChatTurn {
  id: number;
  question: string;
  answer: string;
  state: "waiting" | "streaming" | "complete" | "truncated" | "stopped" | "error";
  requestMessages: ChatMessage[];
  contextTrimmed: boolean;
  meta?: ChatMeta;
  finishReason?: "stop" | "length";
  error?: { message: string; code: string; requestId?: string; retryAt?: number };
}

export interface ChatSessionState {
  draft: string;
  consent: boolean;
  turns: ChatTurn[];
  busy: boolean;
  provider: { state: "checking" | "configured" | "unavailable" | "error"; model?: string };
}

/** Drop whole old exchanges. Deliberately length-limited answers can support
 * continuation; failed or user-stopped fragments never enter later context. */
export function buildChatContext(turns: ChatTurn[], question: string): { messages: ChatMessage[]; trimmed: boolean } {
  const complete = turns.filter(turn => (turn.state === "complete" || turn.state === "truncated") && turn.answer.trim());
  const pairs: ChatMessage[][] = complete.map(turn => [
    { role: "user", content: turn.question },
    { role: "assistant", content: turn.answer },
  ]);
  let chars = pairs.flat().reduce((sum, message) => sum + message.content.length, question.length);
  let trimmed = false;
  while (pairs.length && (pairs.length * 2 + 1 > CHAT_LIMITS.maxMessages || chars > CHAT_LIMITS.maxRequestChars)) {
    const removed = pairs.shift()!;
    chars -= removed[0].content.length + removed[1].content.length;
    trimmed = true;
  }
  return { messages: [...pairs.flat(), { role: "user", content: question }], trimmed };
}

/** An in-memory conversation store. Synchronous guards also cover double clicks
 * before React's next render. No transcript or consent is persisted. */
export class ChatSession {
  private snapshot: ChatSessionState = { draft: "", consent: false, turns: [], busy: false, provider: { state: "checking" } };
  private listeners = new Set<() => void>();
  private sequence = 0;
  private active: { id: number; controller: AbortController } | null = null;
  private statusRequest: AbortController | null = null;

  constructor(private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {}

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };

  private update(patch: Partial<ChatSessionState>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  }

  private updateTurn(id: number, patch: Partial<ChatTurn>) {
    this.update({ turns: this.snapshot.turns.map(turn => turn.id === id ? { ...turn, ...patch } : turn) });
  }

  setDraft = (draft: string) => this.update({ draft });

  setConsent = (consent: boolean) => {
    if (!consent) this.stop();
    this.update({ consent });
  };

  refreshStatus = async () => {
    this.statusRequest?.abort();
    const controller = new AbortController();
    this.statusRequest = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await this.fetchImpl("/api/ai/status", { signal: controller.signal, cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error("status unavailable");
      const value = await readChatJson(response, controller.signal);
      if (this.statusRequest !== controller) return;
      if (!value || typeof value !== "object" || !("provider" in value) || !("configured" in value) || !("model" in value) || !("state" in value) ||
        value.provider !== "groq" || typeof value.configured !== "boolean" || typeof value.model !== "string" || value.model.length > 150) throw new Error("invalid status");
      this.update({ provider: { state: value.configured && value.state === "configured" ? "configured" : "unavailable", model: value.model } });
    } catch {
      if (this.statusRequest === controller) this.update({ provider: { state: "error" } });
    } finally {
      clearTimeout(timer);
      if (this.statusRequest === controller) this.statusRequest = null;
    }
  };

  send = async (text?: string) => {
    const question = (text ?? this.snapshot.draft).trim();
    if (this.active || !this.snapshot.consent || this.snapshot.provider.state !== "configured" || !question || question.length > CHAT_LIMITS.maxUserChars) return;
    const context = buildChatContext(this.snapshot.turns, question);
    const turn: ChatTurn = { id: ++this.sequence, question, answer: "", state: "waiting", requestMessages: context.messages, contextTrimmed: context.trimmed };
    this.update({ draft: "", turns: [...this.snapshot.turns, turn] });
    await this.run(turn);
  };

  retry = async () => {
    const turn = this.snapshot.turns.at(-1);
    if (this.active || !turn || !this.snapshot.consent || this.snapshot.provider.state !== "configured" ||
      (turn.state !== "error" && turn.state !== "stopped") || (turn.error?.retryAt && turn.error.retryAt > Date.now())) return;
    this.updateTurn(turn.id, { answer: "", state: "waiting", error: undefined, meta: undefined, finishReason: undefined });
    await this.run({ ...turn, answer: "", state: "waiting" });
  };

  private async run(turn: ChatTurn) {
    const request = { id: turn.id, controller: new AbortController() };
    this.active = request;
    this.update({ busy: true });
    let answer = "";
    try {
      const result = await requestChat(turn.requestMessages, {
        consent: this.snapshot.consent,
        signal: request.controller.signal,
        fetchImpl: this.fetchImpl,
        onMeta: meta => {
          if (this.active === request) this.updateTurn(turn.id, { meta, contextTrimmed: turn.contextTrimmed || meta.contextTrimmed });
        },
        onDelta: text => {
          if (this.active !== request) return;
          answer += text;
          this.updateTurn(turn.id, { answer, state: "streaming" });
        },
      });
      if (this.active === request) this.updateTurn(turn.id, { state: result.finishReason === "length" ? "truncated" : "complete", finishReason: result.finishReason });
    } catch (error) {
      if (this.active !== request) return;
      const failure = error instanceof ChatClientError ? error : new ChatClientError("تعذر اكتمال الرد. أعد المحاولة بعد قليل.", "request-failed");
      this.updateTurn(turn.id, {
        state: "error",
        error: { message: failure.message, code: failure.code, requestId: failure.requestId,
          retryAt: failure.retryAfterSec ? Date.now() + failure.retryAfterSec * 1000 : undefined },
      });
    } finally {
      if (this.active === request) {
        this.active = null;
        this.update({ busy: false });
      }
    }
  }

  stop = () => {
    const request = this.active;
    if (!request) return;
    this.active = null;
    request.controller.abort();
    this.updateTurn(request.id, { state: "stopped" });
    this.update({ busy: false });
  };

  reset = () => {
    const request = this.active;
    this.active = null;
    request?.controller.abort();
    this.update({ draft: "", turns: [], busy: false });
  };

  dispose = () => {
    const request = this.active;
    this.active = null;
    request?.controller.abort();
    this.statusRequest?.abort();
    this.statusRequest = null;
  };
}
