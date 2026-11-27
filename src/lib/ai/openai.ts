/**
 * موصّل OpenAI الرسمي — نسخة خادمية من OsraWormConnector.
 *
 * ضمانات مطابقة لبقية المنصة:
 * - المفتاح (OPENAI_API_KEY) يُقرأ من بيئة الخادم فقط ولا يُرسل للواجهة أبداً.
 * - كل استدعاء بمهلة صارمة عبر AbortController — تعثّر الخدمة يعني null
 *   ويتولى المستدعي المسار المحلي مع إعلان صادق.
 * - لا يُخزَّن أي محتوى على القرص: المحادثة تمر في الذاكرة وتضيع.
 *
 * لا يعتمد على أي حزمة خارجية — fetch الأصلي متاح في Next.js runtime.
 */

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const DEFAULT_MODEL = process.env.OPENAI_MODEL?.trim() || "gpt-4o";
const DEFAULT_TEMPERATURE = 0.7;

export type ChatRole = "system" | "user" | "assistant";
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

/** هل المفتاح مضبوط على الخادم؟ (يُستخدم للملاحظة الصادقة قبل إهدار طلب) */
export function hasOpenAI(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/** اسم النموذج الفعلي — للتشخيص في السجلات فقط */
export function openaiModel(): string {
  return DEFAULT_MODEL;
}

/** إرسال رسالة والحصول على رد — يرجع نصاً أو null عند أي فشل (لا استثناءات) */
export async function openaiChatText(
  messages: ChatMessage[],
  maxMs = 30_000,
): Promise<string | null> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || messages.length === 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), maxMs);
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        messages,
        temperature: DEFAULT_TEMPERATURE,
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      // 401/429/5xx … — فشل صادق بلا تفاصيل مسربة للواجهة
      console.error(`openai: HTTP ${res.status}`);
      return null;
    }
    const data: unknown = await res.json();
    const content: unknown =
      (data as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message
        ?.content;
    return typeof content === "string" && content.trim() ? content.trim() : null;
  } catch (e) {
    console.error("openai:", e instanceof Error ? e.message : e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
