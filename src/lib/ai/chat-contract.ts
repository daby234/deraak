/** Shared, provider-independent bounds. No secrets or server imports here. */
export const CHAT_CONSENT_VERSION = "groq-chat-v1";
export const CHAT_LIMITS = Object.freeze({
  maxUserChars: 4_000,
  maxAssistantChars: 16_000,
  maxMessages: 20,
  maxRequestChars: 32_000,
  contextChars: 6_000,
  requestBytes: 96 * 1024,
});

export type ChatMessage = { role: "user" | "assistant"; content: string };

export class ChatInputError extends Error {
  constructor(message: string) { super(message); this.name = "ChatInputError"; }
}

/** Obvious credentials are removed before provider transmission. This is an
 * extra guard, not a promise to identify all personal or sensitive information. */
export function redactChatSecrets(value: string): { text: string; redacted: boolean } {
  let text = value;
  const replacement = "[محجوب]";
  text = text.replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|$)/g, replacement);
  text = text.replace(/\b(?:gsk_[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{25,})\b/g, replacement);
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}=*/gi, `Bearer ${replacement}`);
  text = text.replace(/((?:password|api[_ -]?key|access[_ -]?token|كلمة\s*(?:المرور|السر)|رمز\s*(?:التحقق|الدخول))\s*[:=：]\s*)(?:"[^"\n]+"|'[^'\n]+'|[^\s,;،]+)/gi, (match, prefix: string) => {
    const length = match.length - prefix.length;
    return prefix + (length >= replacement.length ? replacement : "•".repeat(Math.min(8, length)));
  });
  return { text, redacted: text !== value };
}

export function prepareChatHistory(input: unknown): { messages: ChatMessage[]; contextTrimmed: boolean; redacted: boolean } {
  if (!Array.isArray(input) || input.length === 0 || input.length > CHAT_LIMITS.maxMessages) {
    throw new ChatInputError("المحادثة طويلة جدًا أو فارغة؛ ابدأ محادثة جديدة.");
  }
  let total = 0;
  const messages: ChatMessage[] = input.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).some(key => key !== "role" && key !== "content") ||
        item.role !== (index % 2 === 0 ? "user" : "assistant") || typeof item.content !== "string") {
      throw new ChatInputError("ترتيب رسائل المحادثة غير صالح.");
    }
    const content = item.content.trim();
    const max = item.role === "user" ? CHAT_LIMITS.maxUserChars : CHAT_LIMITS.maxAssistantChars;
    if (!content || content.length > max) throw new ChatInputError(`اجعل السؤال في حدود ${CHAT_LIMITS.maxUserChars} حرف وأعد المحاولة.`);
    total += content.length;
    if (total > CHAT_LIMITS.maxRequestChars) throw new ChatInputError("المحادثة طويلة جدًا؛ ابدأ محادثة جديدة.");
    return { role: item.role, content };
  });
  if (messages.at(-1)?.role !== "user") throw new ChatInputError("يجب أن تكون الرسالة الأخيرة سؤالك.");

  // Keep complete exchanges. Never send an orphaned answer or manufacture a
  // summary of older history that the model has not actually received.
  let start = messages.length - 1;
  let count = messages[start].content.length;
  while (start >= 2) {
    const pair = messages[start - 2].content.length + messages[start - 1].content.length;
    if (count + pair > CHAT_LIMITS.contextChars) break;
    count += pair;
    start -= 2;
  }
  if (start > 0 && start === messages.length - 1 &&
      /^(?:أكمل|اكمل|كمل|تابع|واصل|اختصر|وضح|اشرح أكثر|هات مثال|continue|go on|more)[.؟!…\s]*$/iu.test(messages[start].content)) {
    throw new ChatInputError("لم يعد السياق السابق ضمن الحد المتاح. اذكر الموضوع أو الجزء الذي تريد إكماله في سؤالك.");
  }
  let redacted = false;
  const selected = messages.slice(start).map(message => {
    const cleaned = redactChatSecrets(message.content);
    redacted ||= cleaned.redacted;
    return { role: message.role, content: cleaned.text };
  });
  return { messages: selected, contextTrimmed: start !== 0, redacted };
}
