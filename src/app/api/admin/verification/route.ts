import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizePanel, auditActor, denyPanel, denyBlocked, noStore } from "@/lib/auth/admin-auth";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * API إدارة التوثيق — للإشراف فقط (v3.3.6):
 * الإذن من جلسة حساب إشرافي (admin/moderator) بـ2FA مفعلة، أو من مفتاح خادم
 * انتقالي ADMIN_KEY في ترويسة x-admin-key حصراً — بلا أي قيمة صلبة برمجياً
 * وغياب متغير البيئة يعطل مسار المفتاح كلياً (fail-closed). مفتاح في الرابط
 * (?key=) مرفوض صراحة منذ الإصلاح الأمني — لا أسرار في عناوين URL.
 * لا يجوز توثيق بلاغ بمجرد إرساله — التوثيق قرار بشري موثق في سجل التدقيق:
 *  confirm : تأكيد البلاغ (✓ مراجَع ومؤكد) مع تسجيل المراجِع والوقت
 *  reject  : رفض البلاغ (لا يظهر للعامة)
 *  revoke  : إلغاء توثيق سابق عند ظهور أدلة جديدة (يعود بانتظار المراجعة)
 */

/** مصدر الإذن: جلسة إشرافية (تُسجل باسم صاحبها) أو مفتاح خادم — أو null للرفض */
async function gate(req: NextRequest) {
  return authorizePanel(req, { envVar: "ADMIN_KEY", header: "x-admin-key" });
}

const actionSchema = z.object({
  action: z.enum(["confirm", "reject", "revoke"]),
  id: z.string().min(3).max(100),
});

/** GET — قوائم التوثيق: بانتظار المراجعة + المؤكدة + المرفوضة + توثيقات النطاقات الآلية */
export async function GET(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel("مفتاح الإدارة غير صحيح");
  try {
    const [pending, confirmed, rejected, confirmedCount, totalReports, badgeScans] = await Promise.all([
      db.threatReport.findMany({ where: { status: "pending" }, orderBy: { createdAt: "desc" }, take: 30 }),
      db.threatReport.findMany({ where: { status: "confirmed" }, orderBy: { reviewedAt: "desc" }, take: 30 }),
      db.threatReport.findMany({ where: { status: "rejected" }, orderBy: { reviewedAt: "desc" }, take: 15 }),
      db.threatReport.count({ where: { status: "confirmed" } }),
      db.threatReport.count(),
      db.urlScan.findMany({
        where: { badgeMark: { in: ["verified", "official"] } },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: { id: true, url: true, host: true, score: true, badge: true, badgeEvidence: true, badgeVerifiedAt: true, badgeRecheckAt: true, createdAt: true },
      }),
    ]);
    return noStore(NextResponse.json({
      pending, confirmed, rejected, badgeScans,
      stats: { confirmedCount, totalReports, pendingCount: pending.length },
    }));
  } catch (err) {
    console.error("[admin/verification] GET:", err);
    return noStore(NextResponse.json({ error: "تعذر جلب بيانات التوثيق" }, { status: 500 }));
  }
}

/** POST — تنفيذ قرار التوثيق مع تسجيل كامل (من راجع، متى، ما القرار) في سجل التدقيق */
export async function POST(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel("مفتاح الإدارة غير صحيح");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "صيغة الطلب غير صالحة" }, { status: 400 });
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "قرار التوثيق ومعرف البلاغ مطلوبان" }, { status: 400 });
  }

  const { action, id } = parsed.data;
  const now = new Date();
  try {
    const existing = await db.threatReport.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "البلاغ غير موجود" }, { status: 404 });
    }

    if (action === "confirm") {
      if (existing.status === "confirmed") {
        return noStore(NextResponse.json({ error: "البلاغ مؤكد مسبقاً" }, { status: 409 }));
      }
      const updated = await db.threatReport.update({
        where: { id },
        data: { status: "confirmed", verified: true, reviewedAt: now, reviewedBy: "فريق درعك — لوحة التوثيق" },
      });
      await writeAudit({
        req, actor: auditActor(auth), action: "admin-action",
        targetType: "report", targetId: existing.reference ?? existing.id,
        meta: { event: "verification-decision", decision: "confirm", via: auth === "env-key" ? "server-key" : typeof auth === "string" ? "owner-session" : auth.user.role },
      });
      return noStore(NextResponse.json({ report: updated, message: "✓ تم توثيق البلاغ وتسجيل المراجعة" }));
    }

    if (action === "reject") {
      const updated = await db.threatReport.update({
        where: { id },
        data: { status: "rejected", verified: false, reviewedAt: now, reviewedBy: "فريق درعك — لوحة التوثيق" },
      });
      await writeAudit({
        req, actor: auditActor(auth), action: "admin-action",
        targetType: "report", targetId: existing.reference ?? existing.id,
        meta: { event: "verification-decision", decision: "reject", via: auth === "env-key" ? "server-key" : typeof auth === "string" ? "owner-session" : auth.user.role },
      });
      return noStore(NextResponse.json({ report: updated, message: "تم رفض البلاغ — لن يظهر في القائمة العامة" }));
    }

    // revoke — إلغاء توثيق سابق عند ظهور أدلة جديدة
    const updated = await db.threatReport.update({
      where: { id },
      data: { status: "pending", verified: false, reviewedAt: now, reviewedBy: "إلغاء توثيق — فريق درعك" },
    });
    await writeAudit({
      req, actor: auditActor(auth), action: "admin-action",
      targetType: "report", targetId: existing.reference ?? existing.id,
      meta: { event: "verification-decision", decision: "revoke", via: auth === "env-key" ? "server-key" : typeof auth === "string" ? "owner-session" : auth.user.role },
    });
    return noStore(NextResponse.json({ report: updated, message: "تم إلغاء التوثيق — البلاغ عاد لقائمة المراجعة" }));
  } catch (err) {
    console.error("[admin/verification] POST:", err);
    return noStore(NextResponse.json({ error: "تعذر تنفيذ قرار التوثيق" }, { status: 500 }));
  }
}
