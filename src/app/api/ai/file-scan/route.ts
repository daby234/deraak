import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { validateUploadFile } from "@/lib/ai/file-validate";
import { scanCodeOrConfig, scanEmailOrMessage, type StaticScanResult } from "@/lib/ai/file-scan";
import { chatJson, sanitizeText } from "@/lib/ai/zai";
import { LAB_REVIEW_SYSTEM } from "@/lib/ai/prompts";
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
  /** موافقة قراءة خبير إضافية عبر نموذج خارجي — false = قواعد محلية حصراً */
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
    const body = await request.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      recordAiReject("filescan", "validation");
      return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");
    }
    parsedBody = parsed.data;
  } catch {
    recordAiReject("filescan", "validation");
    return bad("بيانات غير صالحة");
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

  // قراءة خبير إضافية عبر النموذج — فقط بموافقة صريحة، وإلا القواعد وحدها بصدق
  if (parsedBody.consent) {
    const findingsBrief = result.findings
      .slice(0, 10)
      .map((f) => `- ${f.title} (خطورة: ${f.severity}، ثقة: ${f.confidence})`)
      .join("\n");
    const payload =
      `الملف: ${sanitizeText(parsedBody.name, 60)} — أسطر: ${result.stats.lines}، روابط: ${result.stats.urls}\n` +
      `مؤشرات القواعد الساكنة (الأسرار مغطاة ولا يجب كشف قيمها):\n${findingsBrief || "لا شيء"}\n\n` +
      `مقتطف هيكلي محدود (بلا أسرار — أول 3000 محرف بعد تصفية قيم مفاتيح مكتشفة):\n${maskKnownSecrets(text, result).slice(0, 3000)}`;

    const advisory = await chatJson<{ advisory?: string; priorities?: unknown; note?: string }>(LAB_REVIEW_SYSTEM, payload, 30_000);
    if (advisory && typeof advisory.advisory === "string") {
      const priorities = Array.isArray(advisory.priorities)
        ? advisory.priorities
            .map((p) => {
              const o = p as Record<string, unknown>;
              return { title: sanitizeText(String(o?.title ?? ""), 120), detail: sanitizeText(String(o?.detail ?? ""), 300) };
            })
            .filter((p) => p.title && p.detail)
            .slice(0, 5)
        : [];
      return NextResponse.json({
        ...result,
        meta: { sha256: v.meta.sha256, sizeBytes: v.meta.sizeBytes, name: sanitizeText(parsedBody.name, 60), mode: parsedBody.mode },
        expert: {
          mode: "ai" as const,
          advisory: sanitizeText(advisory.advisory, 900),
          priorities,
          note: sanitizeText(String(advisory.note ?? ""), 240),
        },
      });
    }
    // النموذج فشل — نعُد بالقواعد مع ملاحظة صادقة
    return NextResponse.json({
      ...result,
      meta: { sha256: v.meta.sha256, sizeBytes: v.meta.sizeBytes, name: sanitizeText(parsedBody.name, 60), mode: parsedBody.mode },
      expert: { mode: "local" as const, advisory: "", priorities: [], note: "قراءة الخبير عبر النموذج غير متاحة الآن — النتيجة من القواعد الساكنة المحلية وحدها." },
    });
  }

  return NextResponse.json({
    ...result,
    meta: { sha256: v.meta.sha256, sizeBytes: v.meta.sizeBytes, name: sanitizeText(parsedBody.name, 60), mode: parsedBody.mode },
    expert: {
      mode: "local" as const,
      advisory: "",
      priorities: [],
      note: "وضع الخصوصية المحلي: لم يُرسل أي جزء من الملف لخدمة خارجية — النتيجة من القواعد الساكنة حصراً. فعّل قراءة الخبير إن أردت تعليقاً أعمق.",
    },
  });
}

/** تصفية قيم الأسرار المكتشفة من المقتطف قبل إرساله للنموذج — طبقة ثانية فوق التغطية */
function maskKnownSecrets(text: string, result: StaticScanResult): string {
  let masked = text;
  const secretLines = result.findings.filter((f) => ["openai-key", "aws-key", "github-token", "slack-token", "private-key", "jwt", "bot-token", "hex-secret", "connection-string"].includes(f.id));
  for (const f of secretLines) {
    if (!f.line) continue;
    const lines = masked.split(/\r?\n/);
    if (f.line - 1 < lines.length) {
      lines[f.line - 1] = lines[f.line - 1].replace(/[A-Za-z0-9+/=_:-]{24,}/g, "«قيمة مغطاة»");
      masked = lines.join("\n");
    }
  }
  return masked;
}
