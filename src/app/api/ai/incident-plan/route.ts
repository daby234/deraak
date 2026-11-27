import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { runIncidentPlan } from "@/lib/ai/engines";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/incident-plan — مولّد خطة الاستجابة للحوادث الأمنية.
 * خصوصية: الوصف يمر في الذاكرة فقط ولا يُخزَّن على الخادم إطلاقاً.
 */
const bodySchema = z.object({
  incidentType: z.string().trim().min(4, "اكتب نوع الحادث من 4 أحرف على الأقل").max(400),
  systemDetails: z.string().trim().max(2500).optional().or(z.literal("")),
  /** اختيار محرك الذكاء الاصطناعي — تلقائي افتراضياً */
  engine: z.enum(["auto", "zai", "openai"]).default("auto"),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "incident");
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
    const outcome = await runIncidentPlan(parsed.data.incidentType, parsed.data.systemDetails || undefined, parsed.data.engine, parsed.data.consent);
    return NextResponse.json({ ...outcome, privacyLocal: !parsed.data.consent });
  } catch (e) {
    console.error("ai/incident-plan:", e);
    return bad("تعذر إعداد الخطة الآن — أعد المحاولة", 500);
  }
}
