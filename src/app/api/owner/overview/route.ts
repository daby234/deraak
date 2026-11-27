import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { ownerFromRequest } from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/overview — بطاقات نظرة عامة للوحة المالك (v3.4.0).
 * كل قيمة من استعلام قاعدة حقيقي مصرّح به — بلا تقديرات ولا أرقام تجميلية.
 * القيمة غير المتاحة (تعثر استعلام) تُميَّز صادقاً عن الصفر: available:false
 * وvalue:null — لا يعرض الواجهة «0» لما لا يُعرف. البيانات ملخصة حصراً:
 * عدّادات وحالات، بلا أي محتوى بلاغات ولا أدلة ولا معرفات حساسة.
 */

interface Metric {
  key: string;
  label: string;
  value: number | null;
  available: boolean;
}

async function safeMetric(key: string, label: string, fn: () => Promise<number>): Promise<Metric> {
  try {
    return { key, label, value: await fn(), available: true };
  } catch {
    // تعثر الاستعلام لا يعني صفراً — صدق العرض قبل كل شيء
    return { key, label, value: null, available: false };
  }
}

export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — الدخول عبر بوابة المالك أولاً" }, { status: 401 }));
  }

  const dayAgo = new Date(Date.now() - 86_400_000);
  const now = new Date();

  const metrics = await Promise.all([
    // بلاغات الابتزاز — بالحالات الفعلية في المخطط (received/review/action/resolved)
    safeMetric("blackmail-total", "إجمالي بلاغات الابتزاز", () => db.blackmailReport.count()),
    safeMetric("blackmail-new24h", "بلاغات ابتزاز آخر 24 ساعة", () => db.blackmailReport.count({ where: { createdAt: { gte: dayAgo } } })),
    safeMetric("blackmail-received", "بلاغات جديدة (لم تُراجع)", () => db.blackmailReport.count({ where: { status: "received" } })),
    safeMetric("blackmail-review", "قيد المراجعة", () => db.blackmailReport.count({ where: { status: "review" } })),
    safeMetric("blackmail-action", "إجراء جارٍ", () => db.blackmailReport.count({ where: { status: "action" } })),
    safeMetric("blackmail-resolved", "بلاغات تم حلها", () => db.blackmailReport.count({ where: { status: "resolved" } })),
    // البلاغات المجتمعية (روابط/أرقام/رسائل نصب)
    safeMetric("threat-total", "بلاغات مجتمعية (روابط وأرقام)", () => db.threatReport.count()),
    safeMetric("threat-pending", "بلاغات مجتمعية بانتظار المراجعة", () => db.threatReport.count({ where: { status: "pending" } })),
    // المستخدمون
    safeMetric("users-active", "مستخدمون نشطون", () => db.user.count({ where: { status: "active" } })),
    safeMetric("users-suspended", "معلّقون مؤقتاً", () => db.user.count({ where: { status: "suspended" } })),
    safeMetric("users-banned", "محظورون نهائياً", () => db.user.count({ where: { status: "banned" } })),
    // الأمن والإشراف
    safeMetric("flags-pending", "أعلام إساءة بانتظار القرار", () => db.abuseFlag.count({ where: { status: "pending" } })),
    safeMetric("appeals-open", "اعتذارات مفتوحة", () => db.appeal.count({ where: { status: "open" } })),
    safeMetric("ipbans-active", "حظر IP ساري الآن", () =>
      db.bannedIP.count({ where: { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } })
    ),
    safeMetric("auth-fails-24h", "فشلات مصادقة آخر 24 ساعة", () =>
      db.loginAttempt.count({ where: { success: false, createdAt: { gte: dayAgo } } })
    ),
    safeMetric("evidence-files", "ملفات الأدلة في الخزنة", () => db.evidenceFile.count()),
  ]);

  return noStore(NextResponse.json({ ok: true, at: new Date().toISOString(), metrics }));
}

export async function POST() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
