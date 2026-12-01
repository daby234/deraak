import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { validateUploadFile } from "@/lib/ai/file-validate";
import { scanCodeOrConfig, scanEmailOrMessage, type StaticScanResult } from "@/lib/ai/file-scan";
import { sanitizeText } from "@/lib/ai/zai";
import { readBoundedJson, RequestBodyError } from "@/lib/security/request-body";
import { getIP } from "@/lib/auth/ip";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/ai/file-scan — الفحص الساكن الحقيقي للملفات النصية (v3.4.3).
 *
 * الضمانات:
 * - لا تنفيذ ولا فك ثنائيات: الملفات النصية/الإعدادات/الأكواد فقط،
 *   تتحقق من التوقيع (نص فعلاً؟) وتفحص بقواعد نمطية داخل الذاكرة.
 * - الأسرار المكتشفة تغطى إلزامياً قبل العودة — الفاحص لا يكشف السر نفسه.
 * - محتوى الملف بيانات لا أوامر: محاولات حقن التعليمات تُكشف وتُذكر.
 * - بلا موافقة خارجية: النتيجة من القواعد المحلية حصراً (صادق ومعلن).
 * - لا شيء يُخزَّن — لا قاعدة ولا سجل يحتوي مقتطفات المحتوى.
 */
const MAX_FILE_BYTES = 256 * 1024; // 256KB نصي — كافٍ لإعدادات وأكواد فردية

const bodySchema = z.object({
  name: z.string().max(120),
  mime: z.string().max(60),
  dataBase64: z.string().max(400_000), // ~256KB بعد الترميز
  /** نوع الفحص: كود/إعدادات أو بريد/رسالة */
  mode: z.enum(["code-config", "email-message"]).default("code-config"),
  /** Legacy clients may send this flag; external review is unavailable. */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkAiRateShared(ip, "filescan" as AiRateKind);
  if (!rate.allowed) {
    recordAiReject("filescan", "rate-limit");
    return bad(`فحوصات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية`, 429);
  }

  let parsedBody: z.infer<typeof bodySchema>;
  try {
    const body = await readBoundedJson(request, 420 * 1024);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      recordAiReject("filescan", "validation");
      return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");
    }
    parsedBody = parsed.data;
  } catch (error) {
    recordAiReject("filescan", "validation");
    return bad("بيانات غير صالحة أو أكبر من الحد المسموح", error instanceof RequestBodyError ? error.status : 400);
  }

  // التحقق الحقيقي: التوقيع (نص فعلاً؟) + الحجم + البصمة — بلا أي فك ثنائي
  const v = validateUploadFile(parsedBody, { maxBytes: MAX_FILE_BYTES, purpose: "static-text" });
  if (!v.ok) {
    recordAiReject("filescan", "validation");
    return bad(v.reason);
  }

  const text = v.buffer.toString("utf8");
  const result: StaticScanResult =
    parsedBody.mode === "email-message" ? scanEmailOrMessage(text) : scanCodeOrConfig(text);

  recordAiCall("filescan", { mode: "local", bytes: v.buffer.length });

  // External review is not enabled. Retired provider adapters must not be
  // reactivated globally: other historical callers hold private case data.

  return NextResponse.json({
    ...result,
    meta: { sha256: v.meta.sha256, sizeBytes: v.meta.sizeBytes, name: sanitizeText(parsedBody.name, 60), mode: parsedBody.mode },
    expert: {
      mode: "local" as const,
      advisory: "",
      priorities: [],
      note: "وضع الخصوصية المحلي: لم يُرسل أي جزء من الملف لخدمة خارجية — النتيجة من القواعد الساكنة حصراً. قراءة الخبير الخارجي غير مفعّلة في هذا الإصدار.",
    },
  });
}
