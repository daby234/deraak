import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [verdictGroups, kindGroups, totalChecks, reportsTotal, topCategories, recentLogs] =
      await Promise.all([
        db.checkLog.groupBy({ by: ["verdict"], _count: { _all: true } }),
        db.checkLog.groupBy({ by: ["kind"], _count: { _all: true } }),
        db.checkLog.count(),
        db.threatReport.count({ where: { status: { not: "rejected" } } }), // v3.6.1 — توحيد مع الموجز: المرفوضة خارج العدّ
        db.threatReport.groupBy({
          by: ["category"],
          _count: { _all: true },
          where: { status: { not: "rejected" } }, // v3.6.1 — التصنيفات بلا المرفوضة
          orderBy: { _count: { category: "desc" } },
          take: 6,
        }),
        db.checkLog.findMany({
          where: { createdAt: { gte: sevenDaysAgo } },
          select: { verdict: true, createdAt: true },
        }),
      ]);

    const verdictCounts = { safe: 0, suspicious: 0, dangerous: 0 } as Record<string, number>;
    for (const g of verdictGroups) verdictCounts[g.verdict] = g._count._all;

    const kindCounts = { url: 0, phone: 0, message: 0 } as Record<string, number>;
    for (const g of kindGroups) kindCounts[g.kind] = g._count._all;

    // اتجاه آخر 7 أيام — v3.6.1: تجميع بتوقيت Asia/Aden (+3 ثابت بلا صيفي) بدل UTC،
    // فيقع كل فحص في يومه المحلي الصحيح حتى عند منتصف الليل العدني.
    const ADEN_OFFSET_MS = 3 * 60 * 60 * 1000;
    const adenDayKey = (ms: number) => new Date(ms + ADEN_OFFSET_MS).toISOString().slice(0, 10);
    const days: Array<{ date: string; safe: number; suspicious: number; dangerous: number }> = [];
    for (let i = 6; i >= 0; i--) {
      days.push({ date: adenDayKey(Date.now() - i * 86_400_000), safe: 0, suspicious: 0, dangerous: 0 });
    }
    for (const log of recentLogs) {
      const day = days.find((d) => d.date === adenDayKey(log.createdAt.getTime()));
      if (day && day[log.verdict as "safe"] !== undefined) day[log.verdict as "safe"] += 1;
    }

    return NextResponse.json({
      totalChecks,
      reportsTotal,
      verdictCounts,
      kindCounts,
      topCategories: topCategories.map((c) => ({
        category: c.category,
        count: c._count._all,
      })),
      daily: days,
    });
  } catch (err) {
    console.error("stats error:", err);
    return NextResponse.json({ error: "تعذر جلب الإحصائيات" }, { status: 500 });
  }
}
