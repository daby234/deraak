/**
 * Provider compatibility adapter. The historical module path is retained so
 * existing callers and older clients continue to work without a migration.
 * Default and retired-provider requests never contact an external service.
 * OpenAI is only available for explicit selections and existing consent gates.
 */
import { openaiChatText, type ChatMessage } from "@/lib/ai/openai";

export type EnginePref = "auto" | "zai" | "openai";
export type EngineUsed = "openai" | null;
export interface AiTextResult {
  text: string;
  engine: "openai";
}

export async function chatTextE(
  messages: ChatMessage[],
  maxMs = 30_000,
  pref: EnginePref = "auto",
): Promise<AiTextResult | null> {
  // Do not redirect an old saved preference or default request to a paid API.
  if (pref !== "openai") return null;
  const text = await openaiChatText(messages, maxMs);
  return text ? { text, engine: "openai" } : null;
}

export async function chatText(
  messages: ChatMessage[],
  maxMs = 30_000,
): Promise<string | null> {
  const result = await chatTextE(messages, maxMs);
  return result?.text ?? null;
}

export async function chatJson<T = Record<string, unknown>>(
  system: string,
  user: string,
  maxMs = 32_000,
): Promise<T | null> {
  const result = await chatJsonE<T>(system, user, maxMs);
  return result?.data ?? null;
}

export async function chatJsonE<T = Record<string, unknown>>(
  system: string,
  user: string,
  maxMs = 32_000,
  pref: EnginePref = "auto",
): Promise<{ data: T; engine: "openai" } | null> {
  const raw = await chatTextE([{ role: "system", content: system }, { role: "user", content: user }], maxMs, pref);
  if (!raw) return null;
  const data = extractJson<T>(raw.text);
  return data ? { data, engine: raw.engine } : null;
}

/** No external image provider is enabled. Never invent image analysis. */
export async function visionText(
  _imageUrl: string,
  _prompt: string,
  _maxMs = 35_000,
): Promise<null> {
  return null;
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
