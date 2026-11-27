/**
 * v3.4.3 — تشخيص حالة المحركات بصدق خادمي — بلا أسرار ولا اختبارات مكلفة
 * في الزيارات العامة.
 *
 * الحالات الأربع الموحدة (لكل محرك وللمحصلة):
 * - "configured"  : مهيأة (عميل أنشئ / مفتاح موجود) — لم نجرّب استجابة فعلية.
 * - "responding"  : جرّبناها بفحص حي مصغّر وأجابت (وضع العميق فقط).
 * - "degraded"    : مهيأة لكن آخر تجربة حية فشلت/بطئت — قد تعمل الآن أو لا.
 * - "unavailable" : غير مهيأة (بلا مفتاح) أو فشل إنشاء العميل.
 *
 * الزيارة العامة: فحص سطحي رخيص مؤقت 60 ثانية — لا استدعاءات نماذج مدفوعة.
 * عمق إداري (?deep=1 مع جلسة مالك): فحص حي مصغّر (completion بعشرات الرموز
 * + ping OpenAI) — مرتب بحد معدل خاص صارم.
 */
import { getZAI, invalidateZAI } from "@/lib/ai/zai";
import { hasOpenAI, openaiChatText, openaiModel } from "@/lib/ai/openai";

export type EngineState = "configured" | "responding" | "degraded" | "unavailable";

export interface EngineReport {
  engine: "zai" | "openai";
  state: EngineState;
  label: string;
  model?: string;
  note?: string;
}

export interface AiStatusReport {
  overall: EngineState;
  overallLabel: string;
  /** true = النتيجة من ذاكرة مؤقتة (فحص سطحي مكرر) — صراحة للواجهة */
  cached: boolean;
  checkedAt: string;
  engines: EngineReport[];
  vision: boolean;
  deep: boolean;
}

const STATE_LABELS: Record<EngineState, string> = {
  configured: "مهيأة — لم تُجرّب الاستجابة الفعلية في هذا الفحص",
  responding: "تجيب فعلياً (فحص حي مصغّر)",
  degraded: "مهيأة مع أخطاء استجابة حديثة — قد تعمل متقطعاً",
  unavailable: "غير متاحة",
};

interface CacheEntry {
  report: AiStatusReport;
  at: number;
}

let shallowCache: CacheEntry | null = null;
let deepCache: CacheEntry | null = null;
let deepLastFailAt = 0;
const SHALLOW_TTL = 60_000;
const DEEP_TTL = 120_000;
const DEEP_FAIL_BACKOFF = 45_000;

const AR_LABELS: Record<"zai" | "openai", string> = { zai: "محرك المنصة (Z.ai)", openai: "OpenAI GPT" };

/** فحص حي مصغّر لمحرك Z.ai — completion من كلمتين، مرتب وسخي */
async function probeZaiLive(): Promise<boolean> {
  const zai = await getZAI(6000);
  if (!zai) return false;
  try {
    const res = await Promise.race([
      zai.chat.completions.create({
        messages: [{ role: "user", content: "أجب بكلمة واحدة فقط: حيا" }],
        thinking: { type: "disabled" },
      }),
      new Promise<null>((_, rej) => setTimeout(() => rej(new Error("probe-timeout")), 12_000)),
    ]);
    const content: unknown = (res as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim().length > 0;
  } catch {
    invalidateZAI();
    return false;
  }
}

/** فحص حي مصغّر لمحرك OpenAI — ping نصي مصغّر */
async function probeOpenaiLive(): Promise<boolean> {
  if (!hasOpenAI()) return false;
  const text = await openaiChatText([{ role: "user", content: "أجب بكلمة واحدة فقط: حيا" }], 12_000);
  return Boolean(text);
}

async function buildReport(deep: boolean): Promise<AiStatusReport> {
  // ─── Z.ai ───
  const zaiClient = await getZAI(6000);
  let zaiState: EngineState = zaiClient ? "configured" : "unavailable";
  let zaiNote: string | undefined = zaiClient ? undefined : "تعذر تهيئة عميل محرك المنصة — المسار المحلي يعمل بدلاً منه";
  if (deep && zaiClient) {
    const live = await probeZaiLive();
    zaiState = live ? "responding" : "degraded";
    if (!live) zaiNote = "العميل مهيأ لكن الفحص الحي المصغّر فشل — الخدمة قد تكون متقطعة الآن";
  } else if (deep && !zaiClient && Date.now() - deepLastFailAt < DEEP_FAIL_BACKOFF) {
    zaiState = "degraded";
  }
  if (deep && !zaiClient) deepLastFailAt = Date.now();

  // ─── OpenAI ───
  let openaiState: EngineState;
  let openaiNote: string | undefined;
  if (!hasOpenAI()) {
    openaiState = "unavailable";
    openaiNote = "المفتاح OPENAI_API_KEY غير مضبوط على الخادم — لا نقول إنه يعمل دون اختبار";
  } else {
    openaiState = "configured";
    if (deep) {
      const live = await probeOpenaiLive();
      openaiState = live ? "responding" : "degraded";
      if (!live) openaiNote = "المفتاح مضبوط لكن الفحص الحي المصغّر فشل — المزود قد يكون متقطعاً أو المفتاح غير صالح";
    }
  }

  const engines: EngineReport[] = [
    { engine: "zai", state: zaiState, label: AR_LABELS.zai, model: "glm", note: zaiNote },
    { engine: "openai", state: openaiState, label: AR_LABELS.openai, model: openaiModel(), note: openaiNote },
  ];

  const rank: Record<EngineState, number> = { responding: 3, configured: 2, degraded: 1, unavailable: 0 };
  const overall = engines.reduce<EngineState>((best, e) => (rank[e.state] > rank[best] ? e.state : best), "unavailable");
  const overallLabel =
    overall === "responding"
      ? "محرك ذكاء اصطناعي متصل ومستجيب (فحص حي)"
      : overall === "configured"
        ? "محرك ذكاء اصطناعي مهيأ — التحليل سيتحقق فعلياً لحظة الطلب ويعلن مصدره"
        : overall === "degraded"
          ? "محرك مهيأ مع تقطع — النتائج قد تعود بالمحرك المحلي عند الفشل (تعلن شارتها)"
          : "لا محرك خارجي متاح — وضع المحرك المحلي (تجريبي)";

  return {
    overall,
    overallLabel,
    cached: false,
    checkedAt: new Date().toISOString(),
    engines,
    vision: Boolean(zaiClient),
    deep,
  };
}

export async function getAiStatus(deep: boolean): Promise<AiStatusReport> {
  if (!deep) {
    if (shallowCache && Date.now() - shallowCache.at < SHALLOW_TTL) {
      return { ...shallowCache.report, cached: true };
    }
    const report = await buildReport(false);
    shallowCache = { report, at: Date.now() };
    return report;
  }
  if (deepCache && Date.now() - deepCache.at < DEEP_TTL) {
    return { ...deepCache.report, cached: true };
  }
  const report = await buildReport(true);
  deepCache = { report, at: Date.now() };
  return report;
}

/** إبطال الذاكرة المؤقتة (بعد تغيير مفتاح/إعدادات من لوحة المالك) */
export function invalidateStatusCache(): void {
  shallowCache = null;
  deepCache = null;
}
