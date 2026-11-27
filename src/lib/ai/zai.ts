/**
 * غلاف خدمة الذكاء الاصطناعي (z-ai-web-dev-sdk) — خادمياً فقط.
 *
 * ضمانات:
 * - المفتاح وإعدادات الاتصال تُدار خلف الخادم ولا تظهر أبداً في الواجهة.
 * - كل استدعاء بمهلة زمنية صارمة: إن تعثرت الخدمة انهار المسار إلى المحرك المحلي
 *   بدل تعليق المستخدم، وتعرض الواجهة حينها شارة «وضع تجريبي» بصدق.
 * - لا تُخزَّن أي محادثة أو محتوى تحليل على القرص — تمر في الذاكرة وتضيع.
 */
import ZAI from "z-ai-web-dev-sdk";
import { openaiChatText, type ChatMessage } from "@/lib/ai/openai";

type ZAIClient = Awaited<ReturnType<typeof ZAI.create>>;

let cached: ZAIClient | null = null;
let cachedAt = 0;
let probing = false;
const CACHE_MS = 120_000; // نعيد فحص توفر الخدمة كل دقيقتين كحد أقصى

export const VISION_MODEL = "glm-4.5v";

/** تفضيل المحرك: تلقائي (z-ai ثم OpenAI) أو محرك محدد إجبارياً */
export type EnginePref = "auto" | "zai" | "openai";
/** المحرك الذي أجاب فعلاً — يظهر بشارة صادقة في الواجهة */
export type EngineUsed = "zai" | "openai" | null;
export interface AiTextResult {
  text: string;
  engine: "zai" | "openai";
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("ai-timeout")), ms)),
  ]);
}

/** يرجع عميلاً جاهزاً أو null إن تعذّر الوصول للخدمة — لا يرمي استثناءات */
export async function getZAI(maxMs = 6000): Promise<ZAIClient | null> {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  if (Date.now() - cachedAt < CACHE_MS && (!cached || probing)) return null;
  if (probing) return null;
  probing = true;
  try {
    const client = await withTimeout(ZAI.create(), maxMs);
    cached = client;
    cachedAt = Date.now();
    return client;
  } catch {
    cached = null;
    cachedAt = Date.now();
    return null;
  } finally {
    probing = false;
  }
}

/** إعادة ضبط الذاكرة المؤقتة (تُستخدم عند فشل استدعاء ظنّا أنه متاح) */
export function invalidateZAI() {
  cached = null;
  cachedAt = 0;
}

/**
 * الموزّع الموحّد على المحركين — يحترم تفضيل المستخدم بصدق:
 * - openai: OpenAI فقط (إن فشل أو لم يُضبط المفتاح → null بلا انزلاق صامت)
 * - zai: محرك z-ai فقط
 * - auto: z-ai أولاً ثم OpenAI إن تعذر (سلوك التوافق مع كل المسارات القديمة)
 */
export async function chatTextE(
  messages: ChatMessage[],
  maxMs = 30_000,
  pref: EnginePref = "auto",
): Promise<AiTextResult | null> {
  if (pref === "openai") {
    const text = await openaiChatText(messages, maxMs);
    return text ? { text, engine: "openai" } : null;
  }
  if (pref === "zai") {
    const text = await chatTextZ(messages, maxMs);
    return text ? { text, engine: "zai" } : null;
  }
  const zaiText = await chatTextZ(messages, maxMs);
  if (zaiText) return { text: zaiText, engine: "zai" };
  const oaiText = await openaiChatText(messages, maxMs);
  return oaiText ? { text: oaiText, engine: "openai" } : null;
}

/** استدعاء نصي بسيط (سلوك التوافق القديم) — يرجع نصاً أو null عند أي فشل */
export async function chatText(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  maxMs = 30_000,
): Promise<string | null> {
  const r = await chatTextE(messages, maxMs, "auto");
  return r?.text ?? null;
}

/** استدعاء z-ai الخام — الداخلية للموزّع */
async function chatTextZ(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  maxMs = 30_000,
): Promise<string | null> {
  const zai = await getZAI();
  if (!zai) return null;
  try {
    const res = await withTimeout(
      zai.chat.completions.create({ messages, thinking: { type: "disabled" } }),
      maxMs,
    );
    const content: unknown = res?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim() ? content.trim() : null;
  } catch {
    invalidateZAI();
    return null;
  }
}

/**
 * استدعاء يطلب JSON منظّماً — يستخرج أول كائن متوازن من الرد مهما ألحّ النموذج
 * بإضافة كلام حوله. يرجع null عند الفشل ويتولى المستدعي المسار المحلي.
 */
export async function chatJson<T = Record<string, unknown>>(
  system: string,
  user: string,
  maxMs = 32_000,
): Promise<T | null> {
  const r = await chatJsonE<T>(system, user, maxMs, "auto");
  return r?.data ?? null;
}

/** نسخة واعية بالمحرك — تُرجع البيانات مع هوية المحرك الذي أجاب فعلاً */
export async function chatJsonE<T = Record<string, unknown>>(
  system: string,
  user: string,
  maxMs = 32_000,
  pref: EnginePref = "auto",
): Promise<{ data: T; engine: "zai" | "openai" } | null> {
  const raw = await chatTextE(
    [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    maxMs,
    pref,
  );
  if (!raw) return null;
  const data = extractJson<T>(raw.text);
  return data ? { data, engine: raw.engine } : null;
}

/** تحليل صورة (رؤية) — imageUrl بصيغة data:URI — يرجع نصاً أو null */
export async function visionText(
  imageUrl: string,
  prompt: string,
  maxMs = 35_000,
): Promise<string | null> {
  const zai = await getZAI();
  if (!zai) return null;
  try {
    const res = await withTimeout(
      zai.chat.completions.createVision({
        model: VISION_MODEL,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
      maxMs,
    );
    const content: unknown = res?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim() ? content.trim() : null;
  } catch {
    return null;
  }
}

export function extractJson<T = Record<string, unknown>>(raw: string): T | null {
  // محاولة 1: كتلة ```json
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fence?.[1]) candidates.push(fence[1]);
  // محاولة 2: أول كائن { ... } متوازن
  const start = raw.indexOf("{");
  if (start >= 0) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          candidates.push(raw.slice(start, i + 1));
          break;
        }
      }
    }
  }
  candidates.push(raw);
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c.trim());
      if (parsed && typeof parsed === "object") return parsed as T;
    } catch {
      /* المحاولة التالية */
    }
  }
  return null;
}

/** تنظيف إدخال المستخدم: بلا محارف تحكم، بلا أحجام مجنونة */
export function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .slice(0, maxLen)
    .trim();
}

export function clampScore(n: unknown, fallback = 0): number {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}
