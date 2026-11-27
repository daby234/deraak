import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth/session";

export const runtime = "nodejs";

/**
 * بلاغاتي السرّية (ابتزاز) — تُقرأ من جلسة الخادم حصراً وبمعزل تام عن باقي
 * المستخدمين: كل استعلام مقيّد ب ownerId = المستخدم الحالي. تعيد التفاصيل
 * الكاملة لبلاغات المالك نفسه فقط (حالته ودفتر أحداثه ورسائل الدعم) —
 * بلا هاشات الرموز ولا أي أسرار تخزينية.
 */
export async function GET(req: NextRequest) {
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول لعرض بلاغاتك المحفوظة" }, { status: 401 });

  const reports = await db.blackmailReport.findMany({
    where: { ownerId: current.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      reference: true,
      category: true,
      platform: true,
      description: true,
      suspectHint: true,
      incidentDate: true,
      status: true,
      riskLevel: true,
      timelineJson: true,
      messagesJson: true,
      contactPref: true,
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
