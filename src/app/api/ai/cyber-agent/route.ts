import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRateShared } from "@/lib/ai/rate-limit";
import { analyzeCyberCase } from "@/lib/ai/cyber-agent";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/cyber-agent — الوكيل السيبراني الدفاعي (v3.5.0).
 * محادثة متعددة الأدوار بنتيجة منظمّة — بلا أي تخزين خادمي للمحادثة:
 * التاريخ يعيش على جهاز صاحبه حصراً؛ الإرسال الخارجي بموافقة صريحة منفصلة
 * (v3.4.6) مع تحقق مخططي يُسقط أي رد خارج الشكل المتوقع.
 */
const msgSchema = z.object({
  role: z.enum(["user", "agent"]),
  content: z.string().min(1, "الرسالة فارغة").max(2000, "الرسالة طويلة — قسّمها"),
});

const bodySchema = z.object({
  messages: z.array(msgSchema).min(1, "أرسل رسالتك أولاً").max(20, "الحوار طويل — ابدأ حواراً جديداً"),
  consent: z.boolean().default(false),
  engine: z.enum(["auto", "zai", "openai"]).default("auto"),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkAiRateShared(ip, "agent");
  if (!rate.allowed) {
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية`, 429);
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
    const outcome = await analyzeCyberCase(parsed.data.messages, { consent: parsed.data.consent, engine: parsed.data.engine });
    return NextResponse.json(outcome, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("cyber-agent:", e);
    return bad("تعذر إتمام التحليل الآن — أعد المحاولة", 500);
  }
}
