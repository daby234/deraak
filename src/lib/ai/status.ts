/** Status of the optional explicit text provider. No automatic paid probes. */
import { hasOpenAI, openaiModel } from "@/lib/ai/openai";

export type EngineState = "configured" | "responding" | "degraded" | "unavailable";
export interface EngineReport {
  engine: "openai";
  state: EngineState;
  label: string;
  model?: string;
  note?: string;
}
export interface AiStatusReport {
  overall: EngineState;
  overallLabel: string;
  cached: boolean;
  checkedAt: string;
  engines: EngineReport[];
  vision: boolean;
  deep: boolean;
  deepSupported: false;
}

/** Checking configuration is free and does not transmit any content.
 * A real response is never claimed solely because an API key exists. */
export async function getAiStatus(_deep: boolean): Promise<AiStatusReport> {
  const configured = hasOpenAI();
  return {
    overall: configured ? "configured" : "unavailable",
    overallLabel: configured
      ? "المحرك المحلي هو الافتراضي — OpenAI اختياري ومهيأ دون فحص حي"
      : "محرك درعك المحلي — لا خدمة نصية خارجية مهيأة",
    cached: false,
    checkedAt: new Date().toISOString(),
    engines: [{
      engine: "openai",
      state: configured ? "configured" : "unavailable",
      label: "OpenAI GPT (اختياري)",
      model: openaiModel(),
      note: configured ? "لا استدعاء تلقائياً — لم يُجرَ فحص مدفوع" : "غير مهيأ",
    }],
    vision: false,
    deep: false,
    deepSupported: false,
  };
}

/** Historical compatibility: no cache is used now. */
export function invalidateStatusCache(): void {}
