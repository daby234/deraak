import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { lookupHashes } from "@/lib/blackmail/crypto";
import { checkTrackRate } from "@/lib/blackmail/rate-limit";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * GET /api/blackmail/track?ref=AB-XXXXXX&code=XXXX-XXXX
 * تتبع بلاغ أو طلب مساندة برقم مرجعي + رمز خاص.
 *
 * - رمز خاطئ أو مرجع غير موجود = نفس الرد تماماً (404 عام) — لا نكشف وجود أي بلاغ.
 * - ما يُعرض: الحالة، دفتر الأحداث، رسائل الدعم الخاصة — لا شيء يعرّف صاحب البلاغ.
 * - لا ادعاء بأن البلاغ أُرسل لجهة رسمية: المراحل تعكس ما حدث فعلاً في هذه المنصة.
 */
const querySchema = z.object({
  ref: z.string().trim().regex(/^AB-[A-Z2-9]{6}$/i, "صيغة الرقم المرجعي غير صحيحة (مثال: AB-4F7K2Q)"),
  code: z.string().trim().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/i, "صيغة رمز التتبع غير صحيحة (مثال: 7K2M-QP4R)"),
});

const GENERIC_NOT_FOUND = { error: "لا يوجد عنصر بهذا المرجع والرمز — تحقق من الحرفين أو جرّب مجدداً" };

export async function GET(request: Request) {
  const ip = getIP(request);
  const rate = await checkTrackRate(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم جرّب` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    ref: url.searchParams.get("ref") ?? "",
    code: url.searchParams.get("code") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? GENERIC_NOT_FOUND.error }, { status: 400 });
  }

  const ref = parsed.data.ref.toUpperCase();
  const code = parsed.data.code.toUpperCase();
  // بحث مزدوج (v2 + توافق قديم إن ضُبط) — رموز البلاغات السابقة لا تنقطع عند الترقية
  const hashes = lookupHashes(code);

  try {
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
      return NextResponse.json({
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
      return NextResponse.json({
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

    return NextResponse.json(GENERIC_NOT_FOUND, { status: 404 });
  } catch (e) {
    console.error("blackmail/track:", e);
    return NextResponse.json({ error: "تعذر تنفيذ التتبع الآن — أعد المحاولة" }, { status: 500 });
  }
}
