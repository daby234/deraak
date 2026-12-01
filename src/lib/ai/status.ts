import { getAssistantConfig } from "@/lib/ai/assistant-provider";
import { CHAT_CONSENT_VERSION, CHAT_LIMITS } from "@/lib/ai/chat-contract";

export type EngineState = "configured" | "responding" | "degraded" | "unavailable";
export interface EngineReport {
  engine: "groq";
  state: EngineState;
  label: string;
  model?: string;
  note?: string;
}
export interface AiStatusReport {
  provider: "groq";
  model: string;
  configured: boolean;
  state: "configured" | "unavailable";
  overall: EngineState;
  overallLabel: string;
  cached: boolean;
  checkedAt: string;
  engines: EngineReport[];
  vision: false;
  deep: false;
  deepSupported: false;
  consentVersion: string;
  limits: typeof CHAT_LIMITS;
  capabilities: { text: true; context: true; streaming: true; webSearch: false; attachments: false };
}

/** Configuration is not proof of a successful model call. The streamed response
 * and the separate evaluation report establish actual behavior. No paid probe. */
export async function getAiStatus(_deep = false): Promise<AiStatusReport> {
  const config = getAssistantConfig();
  const state = config.configured ? "configured" : "unavailable";
  return {
    ...config, state, overall: state,
    overallLabel: config.configured ? "إعداد المساعد مكتمل — الاتصال يُختبر عند إرسال السؤال" : "المساعد بانتظار إعداد الخدمة",
    cached: false, checkedAt: new Date().toISOString(),
    engines: [{
      engine: "groq", state, label: "مساعد درعك", model: config.model,
      note: config.configured ? "تهيئة فقط؛ لا تثبت الاستجابة أو جودة الإجابات." : "لم يُضبط مفتاح الخدمة الجديد.",
    }],
    vision: false, deep: false, deepSupported: false,
    consentVersion: CHAT_CONSENT_VERSION, limits: CHAT_LIMITS,
    capabilities: { text: true, context: true, streaming: true, webSearch: false, attachments: false },
  };
}

export function invalidateStatusCache(): void { /* No provider or transcript cache. */ }
