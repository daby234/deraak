import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { ASSISTANT_SYSTEM } from "@/lib/ai/prompts";
import { chatTextE, sanitizeText, invalidateZAI } from "@/lib/ai/zai";
import { publicDialogue } from "@/lib/ai/public-dialogue";
import { getIP } from "@/lib/auth/ip";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/ai/chat — المساعد الذكي.
 *
 * خصوصية (v3.4.3):
 * - المحادثة لا تُخزَّن على الخادم إطلاقاً — تمر في الذاكرة وتضيع بعد الرد.
 * - الموافقة خادمية الآن: consent:false يعني محركاً محلياً حصراً — لا يرسل
 *   المحتوى لمزوّد خارجي مهما كان، ويعلن ذلك بصدق في الرد.
 * - الحدود المشتركة: المساعدة الطارئة «ناعمة» — تعطل الخلفية المشتركة
 *   يخفض للوضع المحدود (degraded) ولا يقطع المساعدة.
 */
const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(2000),
      }),
    )
    .min(1)
    .max(14),
  /** اختيار محرك الذكاء الاصطناعي — تلقائي افتراضياً */
  engine: z.enum(["auto", "zai", "openai"]).default("auto"),
  /** v3.4.3 — موافقة صريحة على إرسال المحتوى لخدمة نموذج خارجي. false/الغياب = محلي حصراً */
  consent: z.boolean().default(false),
  /** Opt-in browser model, no server-side external provider call. */
  browserModel: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkAiRateShared(ip, "chat" as AiRateKind);
  if (!rate.allowed) {
    recordAiReject("chat", "rate-limit");
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم أعد السؤال`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    recordAiReject("chat", "validation");
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    recordAiReject("chat", "validation");
    return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");
  }

  // Bounded history; the client retains the first user turn plus recent turns.
  const history = parsed.data.messages
    .slice(-14)
    .map((m) => ({ role: m.role, content: sanitizeText(m.content, 2000) }))
    .filter((m) => m.content.length > 0);
  if (history.at(-1)?.role !== "user") return bad("اكتب سؤالك أولاً");

  const local = await publicDialogue(history);
  // Browser mode never invokes an external model. Only a fixed educational
  // prompt may be returned for optional generation on the user's own device.
  // Never send a public incident transcript to an external service via this
  // route. Consent enables only a fixed, generic educational question.
  const externalAllowed = !parsed.data.browserModel && parsed.data.consent && !!local.educationalPrompt;
  if (!externalAllowed) {
    recordAiCall("chat", { mode: "local" });
    return NextResponse.json({
      reply: local.reply,
      mode: "local",
      engine: "local",
      consentLocal: true,
      ...(parsed.data.browserModel && local.browserPrompt ? { browserPrompt: local.browserPrompt } : {}),
      note: "رد سياقي من قواعد درعك المحلية — لم يُرسل نص محادثتك إلى نموذج خارجي. ليس نموذجاً لغوياً توليدياً.",
    });
  }

  const res = await chatTextE(
    [{ role: "system", content: ASSISTANT_SYSTEM }, { role: "user", content: local.educationalPrompt! }],
    32_000,
    parsed.data.engine,
  );

  if (res) {
    recordAiCall("chat", { mode: "ai" });
    return NextResponse.json({ reply: res.text, mode: "ai", engine: res.engine, note: "أُرسل سؤال تعليمي عام ثابت فقط، وليس نص محادثتك." });
  }

  // المسار التجريبي — محرك قواعد محلي مع إعلان صادق يوضح سبب عدم توفر المطلوب
  if (parsed.data.engine === "zai") invalidateZAI();
  recordAiCall("chat", { mode: "local" });
  const note =
    parsed.data.engine === "openai"
      ? "رد من محرك قواعد محلي (وضع تجريبي) — خدمة OpenAI غير متاحة: إما أن المفتاح OPENAI_API_KEY غير مضبوط على الخادم أو أن الطلب فشل."
      : "رد من محرك قواعد محلي (وضع تجريبي) — خدمة النموذج اللغوي غير متاحة حالياً.";
  return NextResponse.json({
    reply: local.reply,
    mode: "local",
    engine: "local",
    consentLocal: true,
    note,
    ...(rate.degraded ? { degraded: true } : {}),
  });
}
