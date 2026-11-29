import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { runBlackmailAnalysis } from "@/lib/ai/engines";
import { validateUploadFile } from "@/lib/ai/file-validate";
import { getIP } from "@/lib/auth/ip";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/ai/blackmail — محلل الابتزاز الذكي.
 *
 * خصوصية صارمة (v3.4.3):
 * - الملفات تُحلل في الذاكرة لحظياً ثم تضيع — لا تخزين على القرص إطلاقاً.
 * - حد 3 ملفات، 4 ميجابايت لكل ملف، صور أو نصوص فقط.
 * - تحقق توقيع حقيقي (magic bytes) قبل أي معالجة — صورة متنكرة تُرفض.
 * - الموافقة خادمية: consent:false = محرك محلي حصراً، لا يخرج أي محتوى
 *   لمزوّد نموذج خارجي — وتعلن النتيجة ذلك بصدق.
 * - لا يُسجل أي شيء من المحتوى المفحوص في قاعدة البيانات أو السجلات.
 */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 3;

const bodySchema = z.object({
  text: z.string().max(6000).default(""),
  files: z
    .array(
      z.object({
        name: z.string().max(120),
        mime: z.string().max(60),
        dataBase64: z.string().max(6_000_000), // ~4MB بعد الترميز
      }),
    )
    .max(MAX_FILES)
    .default([]),
  /** v3.4.3 — موافقة صريحة على معالجة المحتوى عبر نموذج خارجي. false = محلي حصراً */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkAiRateShared(ip, "blackmail" as AiRateKind);
  if (!rate.allowed) {
    recordAiReject("blackmail", "rate-limit");
    return bad(`تحليلات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية (التحليل بالصور أثقل من النص)`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    recordAiReject("blackmail", "validation");
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    recordAiReject("blackmail", "validation");
    return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");
  }

  const { text, files } = parsed.data;
  if (!text.trim() && files.length === 0) {
    recordAiReject("blackmail", "validation");
    return bad("الصق الرسائل أو ارفع ملفاً واحداً على الأقل لتحليله");
  }

  // تحقق الحجم والنوع المعلن قبل أي معالجة
  for (const f of files) {
    const approxBytes = Math.ceil((f.dataBase64.length * 3) / 4);
    if (approxBytes > MAX_FILE_BYTES) {
      recordAiReject("blackmail", "validation");
      return bad(`«${f.name}» أكبر من الحد المسموح (4 ميجابايت)`);
    }
    const allowed =
      f.mime.startsWith("image/") ||
      f.mime === "text/plain" ||
      f.mime === "application/json";
    if (!allowed) {
      recordAiReject("blackmail", "validation");
      return bad(`«${f.name}»: نحلل حالياً الصور والنصوص فقط`);
    }
  }

  // v3.4.3 — تحقق التوقيع الحقيقي (magic bytes) لكل صورة قبل النموذج:
  // صورة متنكرة (نص أعيد تسميته) تُرفض هنا رفضاً صريحاً مع سبب عام بلا محتوى.
  for (const f of files) {
    if (!f.mime.startsWith("image/")) continue;
    const v = validateUploadFile(f, { maxBytes: MAX_FILE_BYTES, purpose: "vision" });
    if (!v.ok) {
      recordAiReject("blackmail", "validation");
      return bad(`«${f.name}»: ${v.reason}`);
    }
  }

  try {
    if (files.some(f => f.mime.startsWith("image/"))) {
      recordAiReject("blackmail", "validation");
      return bad("قراءة الصور غير متاحة حالياً — انسخ نص الرسائل أو أرفق ملفاً نصياً. مرفقات البلاغات منفصلة عن التحليل.", 422);
    }
    const outcome = await runBlackmailAnalysis({ text, files, externalAllowed: false });
    const visionCount = 0;
    recordAiCall("blackmail", { mode: outcome.mode, visionImages: visionCount, bytes: files.reduce((s, f) => s + Math.ceil((f.dataBase64.length * 3) / 4), 0) });
    return NextResponse.json(outcome);
  } catch (e) {
    // لا يُسجل المحتوى ولا أسماء الملفات — خطأ عام فقط
    console.error("ai/blackmail: فشل تحليل (خطأ عام — لا محتوى مسجل)");
    return bad("تعذر إتمام التحليل الآن — أعد المحاولة", 500);
  }
}
