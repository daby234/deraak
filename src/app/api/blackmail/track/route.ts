import { privateJson } from "@/lib/blackmail/private-response";
import { RequestBodyError, readBoundedJson } from "@/lib/security/request-body";
import { z } from "zod";
import { db } from "@/lib/db";
import { lookupHashes } from "@/lib/blackmail/crypto";
import { checkTrackRate } from "@/lib/blackmail/rate-limit";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/blackmail/track — { ref, code } (credentials never belong in URLs)
 * تتبع بلاغ أو طلب مساندة برقم مرجعي + رمز خاص.
 *
 * - رمز خاطئ أو مرجع غير موجود = نفس الرد تماماً (404 عام) — لا نكشف وجود أي بلاغ.
 * - ما يُعرض: الحالة، دفتر الأحداث، رسائل الدعم الخاصة — لا شيء يعرّف صاحب البلاغ.
 * - لا ادعاء بأن البلاغ أُرسل لجهة رسمية: المراحل تعكس ما حدث فعلاً في هذه المنصة.
 */
const bodySchema = z.object({
  ref: z.string().trim().regex(/^AB-[A-Z2-9]{6}$/i, "صيغة الرقم المرجعي غير صحيحة (مثال: AB-4F7K2Q)"),
  code: z.string().trim().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/i, "صيغة رمز التتبع غير صحيحة (مثال: 7K2M-QP4R)"),
});

const GENERIC_NOT_FOUND = { error: "لا يوجد عنصر بهذا المرجع والرمز — تحقق من الحرفين أو جرّب مجدداً" };

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkTrackRate(ip);
  if (rate.unavailable) {
    return privateJson({ error: "خدمة التحقق مشغولة مؤقتاً — أعد المحاولة بعد قليل" }, { status: 503, headers: { "Retry-After": String(rate.retryAfterSec ?? 30) } });
  }
  if (!rate.allowed) {
    return privateJson(
      { error: `طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم جرّب` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 4096);
  } catch (error) {
    return privateJson({ error: "بيانات غير صالحة أو تجاوزت حد الطلب" }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return privateJson({ error: parsed.error.issues[0]?.message ?? GENERIC_NOT_FOUND.error }, { status: 400 });
  }

  const ref = parsed.data.ref.toUpperCase();
  const code = parsed.data.code.toUpperCase();
  // بحث مزدوج (v2 + توافق قديم إن ضُبط) — رموز البلاغات السابقة لا تنقطع عند الترقية
  try {
    const hashes = lookupHashes(code);
    const report = await db.blackmailReport.findFirst({ where: { reference: ref, accessHash: { in: hashes } } });
    if (report) {
      // التصنيف الآلي المبدئي (إن وُجد) — ملخّص فقط دون تفاصيل زائدة
      let riskSummary: string | null = null;
      if (report.riskJson) {
        try {
          const parsedRisk = JSON.parse(report.riskJson) as { summary?: string };
          riskSummary = typeof parsedRisk.summary === "string" ? parsedRisk.summary : null;
        } catch {
          /* تجاهل JSON تالف */
        }
      }
      return privateJson({
        kind: "report",
        reference: report.reference,
        status: report.status,
        category: report.category,
        platform: report.platform,
        createdAt: report.createdAt,
        riskLevel: report.riskLevel,
        riskSummary,
        timeline: JSON.parse(report.timelineJson) as Array<{ at: string; label: string }>,
        messages: JSON.parse(report.messagesJson) as Array<{ at: string; text: string }>,
      });
    }

    const assist = await db.assistanceRequest.findFirst({ where: { reference: ref, accessHash: { in: hashes } } });
    if (assist) {
      return privateJson({
        kind: "assistance",
        reference: assist.reference,
        status: assist.status,
        category: assist.topic,
        platform: null,
        createdAt: assist.createdAt,
        timeline: [{ at: assist.createdAt.toISOString(), label: "تم استلام طلب المساندة" }],
        messages: [
          {
            at: assist.createdAt.toISOString(),
            text: "وصلنا طلبك. النصائح العملية في مركز التوعية قد تجيبك فوراً، ومراجعة فريق المساندة تتم بلا أي التزام بوقت محدد في نسخة العرض هذه.",
          },
        ],
      });
    }

    return privateJson(GENERIC_NOT_FOUND, { status: 404 });
  } catch (e) {
    console.error("blackmail/track:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر تنفيذ التتبع الآن — أعد المحاولة" }, { status: 500 });
  }
}

/** Old clients must refresh; never read or forward secret-bearing query strings. */
export async function GET() {
  return privateJson({ error: "حُدّثت حماية التتبع — حدّث الصفحة واستخدم نموذج المتابعة" }, { status: 405, headers: { Allow: "POST" } });
}
