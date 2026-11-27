import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizePanel, denyPanel, denyBlocked, noStore } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * GET /api/admin/platform — إحصاءات مجهولة بالكامل + صحة النظام.
 * حماية بمفتاح إدارة التوثيق نفسه (ADMIN_KEY) — مقارنة زمن-ثابتة.
 * لا بيانات تعريفية ولا محتوى بلاغات: عدّادات فقط.
 */

/** إحصاءات المنصة للإشراف فقط: جلسة إشرافية (admin/moderator بـ2FA) أو مفتاح خادم انتقالي — بلا قيم صلبة */
async function gate(req: NextRequest) {
  return authorizePanel(req, { envVar: "ADMIN_KEY", header: "x-admin-key" });
}

export async function GET(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel("مفتاح الإدارة غير صحيح");
  try {
    const [
      users,
      blackmailTotal,
      assistantReports,
      formReports,
      referralConsents,
      communityReports,
      checks,
      urlScans,
      evidenceFiles,
      authorityDemo,
      authorityReal,
    ] = await Promise.all([
      db.user.count(),
      db.blackmailReport.count(),
      db.blackmailReport.count({ where: { source: "assistant" } }),
      db.blackmailReport.count({ where: { source: "form" } }),
      db.blackmailReport.count({ where: { consentReferral: true } }),
      db.threatReport.count(),
      db.checkLog.count(),
      db.urlScan.count(),
      db.evidenceFile.count(),
      db.authorityCase.count({ where: { isDemo: true } }),
      db.authorityCase.count({ where: { isDemo: false } }),
    ]);
    return noStore(NextResponse.json({
      counts: {
        users,
        blackmailTotal,
        assistantReports,
        formReports,
        referralConsents,
        communityReports,
        checks,
        urlScans,
        evidenceFiles,
        authorityDemo,
        authorityReal,
      },
      health: { db: "ok", mode: "demo-authority", at: new Date().toISOString() },
    }));
  } catch (e) {
    console.error("admin/platform:", e);
    return NextResponse.json({ error: "تعذر جلب إحصاءات المنصة" }, { status: 500 });
  }
}
