import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth/session";

export const runtime = "nodejs";

/**
 * بلاغاتي المجتمعية — تُقرأ من جلسة الخادم حصراً: كل استعلام مقيّد
 * ب ownerId = المستخدم الحالي، فلا تظهر بلاغات مستخدم لمستخدم آخر أبداً.
 * تعيد الحالة والتوثيق ومرجع الحذف وقفل المعالجة الرسمية لكل بلاغ.
 */
export async function GET(req: NextRequest) {
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول لعرض بلاغاتك المحفوظة" }, { status: 401 });

  const reports = await db.threatReport.findMany({
    where: { ownerId: current.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      reference: true,
      kind: true,
      value: true,
      category: true,
      description: true,
      severity: true,
      status: true,
      verified: true,
      reviewedAt: true,
      createdAt: true,
      authorityProcessingStartedAt: true,
    },
  });

  return NextResponse.json({
    reports: reports.map((r) => ({
      ...r,
      deletable: r.authorityProcessingStartedAt === null,
    })),
  });
}
