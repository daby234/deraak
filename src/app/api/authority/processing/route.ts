import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizePanel, denyPanel, denyBlocked, noStore } from "@/lib/auth/admin-auth";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * تسجيل بداية المعالجة الرسمية من الجهة المختصة — المسار الوحيد المصرّح به
 * لضبط authorityProcessingStartedAt (قفل الحذف الذاتي).
 *
 * الحماية: رمز بوابة الجهة (AUTHORITY_KEY) حصراً — لا يملك مسؤولو المنصة
 * العاديون (مفاتيح لوحات الإدارة) أي مسار لضبط هذا المؤشر أو إزالته،
 * ولا توجد واجهة تحذفه بعد الضبط. ضبطه idempotent (إعادة الضبط لا تغيّره).
 *
 * الاستخدام الفعلي يتطلب تعاوناً رسمياً موثقاً — حتى ذلك يبقى مساراً جاهزاً
 * مختبراً بالبيانات الاصطناعية فقط، بلا أي ادعاء بتكامل حي مع أي جهة.
 */
/**
 * إذن ضبط قفل الحذف (v3.3.6): دور صريح "authority"/admin بجلسة 2FA مفعلة، أو
 * مفتاح خادم انتقالي من البيئة حصراً — بلا قيمة صلبة وغيابها يعطل المسار.
 * كل ضبط قفل يُسجَّل في سجل التدقيق باسم الفاعل (جلسة) أو "server-key".
 */
async function gate(req: NextRequest) {
  // v3.3.9 — allowOwner:false حصراً: صلاحيات الجهة لا تمتد إليها قناة المالك
  return authorizePanel(req, { envVar: "AUTHORITY_KEY", header: "x-authority-key", roles: ["authority", "admin"], allowOwner: false });
}

const bodySchema = z.object({
  reportType: z.enum(["blackmail", "public"]),
  reference: z.string().trim().min(6).max(20),
  note: z.string().trim().max(500).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) {
    return denyPanel("رمز الوصول غير صحيح");
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
      { status: 400 }
    );
  }
  const { reportType, reference, note } = parsed.data;
  const ref = reference.toUpperCase();
  const now = new Date();

  try {
    if (reportType === "blackmail") {
      const result = await db.$transaction(async (tx) => {
        const report = await tx.blackmailReport.findUnique({ where: { reference: ref } });
        if (!report) return null;
        if (report.authorityProcessingStartedAt) {
          return { startedAt: report.authorityProcessingStartedAt, already: true };
        }
        const timeline = JSON.parse(report.timelineJson) as Array<{ at: string; label: string }>;
        timeline.push({
          at: now.toISOString(),
          label: note?.trim()
            ? `بدأت الجهة المختصة المعالجة الرسمية لهذا البلاغ — حُجب الحذف الذاتي نهائياً (${note.trim()})`
            : "بدأت الجهة المختصة المعالجة الرسمية لهذا البلاغ — حُجب الحذف الذاتي نهائياً",
        });
        await tx.blackmailReport.update({
          where: { reference: ref },
          data: { authorityProcessingStartedAt: now, timelineJson: JSON.stringify(timeline) },
        });
        return { startedAt: now, already: false };
      });
      if (!result) return noStore(NextResponse.json({ error: "لا بلاغ بهذا المرجع" }, { status: 404 }));
      if (!result.already) {
        // المالك مستبعد من بوابة الجهة (allowOwner:false) — النوع يظل شاملاً فيتضيق هنا تعمياً
        await writeAudit({
          req, actor: auth === "env-key" || auth === "owner" ? null : auth.user, action: "admin-action",
          targetType: "blackmail-report", targetId: ref,
          meta: { event: "authority-processing-lock", via: auth === "env-key" || auth === "owner" ? "server-key" : auth.user.role, note: note?.trim() || null },
        });
      }
      return noStore(NextResponse.json({
        ok: true,
        reference: ref,
        reportType,
        already: result.already,
        authorityProcessingStartedAt: result.startedAt.toISOString(),
      }));
    }

    // reportType === "public"
    const result = await db.$transaction(async (tx) => {
      const report = await tx.threatReport.findUnique({ where: { reference: ref } });
      if (!report) return null;
      if (report.authorityProcessingStartedAt) {
        return { startedAt: report.authorityProcessingStartedAt, already: true };
      }
      await tx.threatReport.update({
        where: { reference: ref },
        data: { authorityProcessingStartedAt: now },
      });
      return { startedAt: now, already: false };
    });
    if (!result) return noStore(NextResponse.json({ error: "لا بلاغ بهذا المرجع" }, { status: 404 }));
    if (!result.already) {
      // المالك مستبعد من بوابة الجهة (allowOwner:false) — النوع يظل شاملاً فيتضيق هنا تعمياً
      await writeAudit({
        req, actor: auth === "env-key" || auth === "owner" ? null : auth.user, action: "admin-action",
        targetType: "report", targetId: ref,
        meta: { event: "authority-processing-lock", via: auth === "env-key" || auth === "owner" ? "server-key" : auth.user.role, note: note?.trim() || null },
      });
    }
    return noStore(NextResponse.json({
      ok: true,
      reference: ref,
      reportType,
      already: result.already,
      authorityProcessingStartedAt: result.startedAt.toISOString(),
    }));
  } catch (e) {
    console.error("authority/processing:", e);
    return NextResponse.json({ error: "تعذر تسجيل بداية المعالجة الآن" }, { status: 500 });
  }
}
