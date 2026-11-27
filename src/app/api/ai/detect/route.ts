import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { runThreatDetection } from "@/lib/ai/engines";
import { db } from "@/lib/db";
import { sanitizeText } from "@/lib/ai/zai";
import { redactForStorage, checkLogExpiryFrom } from "@/lib/checks/redact";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/detect — كاشف التهديدات الذكي.
 * يجمع محرك الفحص المحلي الحقيقي (نفسه المستخدم في تبويبات الفحص) مع قراءة
 * سياقية من النموذج اللغوي عند توفره، ويسجل الفحص في سجل المستخدم المجهول.
 */
const bodySchema = z.object({
  kind: z.enum(["url", "phone", "message"]),
  content: z.string().trim().min(3, "المحتوى قصير جداً").max(4000),
  clientId: z.string().trim().regex(/^[a-f0-9]{8,64}$/i).optional().or(z.literal("")),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً بلا أي إرسال */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "detect");
  if (!rate.allowed) {
    return bad(`فحوصات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");

  const { kind, clientId } = parsed.data;
  const content = sanitizeText(parsed.data.content, 4000);

  try {
    const outcome = await runThreatDetection(kind, content, parsed.data.consent);

    // سجل مجهول مثل بقية الفحوصات — يخدم إحصائيات المنصة وسجل صاحب الجهاز
    if (clientId) {
      // v3.4.6 — قيمة نقية حصراً (الرسالة بلا أي نص، الرابط بمضيفه، الرقم مقنّع)
      const stored = redactForStorage(kind, content);
      try {
        await db.checkLog.create({
          data: { kind, value: stored.value, summary: stored.summary, verdict: outcome.verdict, score: outcome.score, clientId, expiresAt: checkLogExpiryFrom() },
        });
      } catch {
        /* السجل لا يوقف النتيجة */
      }
    }

    return NextResponse.json({ ...outcome, privacyLocal: !parsed.data.consent });
  } catch (e) {
    console.error("ai/detect:", e);
    return bad("تعذر إتمام التحليل الآن — أعد المحاولة", 500);
  }
}
