import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { runProtectionGuide } from "@/lib/ai/engines";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/guide — دليل الحماية الشخصية الذكي.
 * يبدأ من أدلة جاهزة خبيرة في قاعدة معرفة المنصة ثم يخصّصها النموذج اللغوي
 * لحالة المستخدم عند توفره — وحين لا يتوفر يُعرض الدليل الجاهزي بوضع تجريبي.
 */
const bodySchema = z.object({
  situation: z.string().trim().min(5, "صف حالتك من 5 أحرف على الأقل").max(1500),
  details: z.string().trim().max(2000).optional().or(z.literal("")),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً بلا أي إرسال */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "guide");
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
    const outcome = await runProtectionGuide(parsed.data.situation, parsed.data.details || undefined, parsed.data.consent);
    return NextResponse.json({ ...outcome, privacyLocal: !parsed.data.consent });
  } catch (e) {
    console.error("ai/guide:", e);
    return bad("تعذر إعداد الدليل الآن — أعد المحاولة", 500);
  }
}
