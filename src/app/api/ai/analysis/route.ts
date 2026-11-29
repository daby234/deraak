import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { runSecurityAnalysis } from "@/lib/ai/engines";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/analysis — التحليل الأمني الشامل.
 * خصوصية: الوصف يمر في الذاكرة فقط ولا يُخزَّن على الخادم إطلاقاً.
 */
const bodySchema = z.object({
  target: z.string().trim().min(10, "صف النظام من 10 أحرف على الأقل").max(3000),
  /** اختيار محرك الذكاء الاصطناعي — محلي افتراضياً؛ OpenAI اختياري بموافقة صريحة */
  engine: z.enum(["auto", "zai", "openai"]).default("auto"),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "analysis");
  if (!rate.allowed) {
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم أعد المحاولة`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");

  try {
    const outcome = await runSecurityAnalysis(parsed.data.target, parsed.data.engine, parsed.data.consent);
    return NextResponse.json({ ...outcome, privacyLocal: !parsed.data.consent });
  } catch (e) {
    console.error("ai/analysis:", e);
    return bad("تعذر إعداد التحليل الآن — أعد المحاولة", 500);
  }
}
