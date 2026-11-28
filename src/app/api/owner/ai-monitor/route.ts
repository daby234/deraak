import { NextRequest, NextResponse } from "next/server";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { noStore } from "@/lib/auth/admin-auth";
import { getAiStatus } from "@/lib/ai/status";
import { geminiPilotConfig } from "@/lib/ai/gemini-pilot";
import { snapshotAiMetrics } from "@/lib/ai/metrics";
import { labActiveEnabled } from "@/lib/lab/lab";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/ai-monitor — لوحة مراقبة الذكاء الاصطناعي للمالك (v3.4.3).
 *
 * ما يعرضه (بلا أي محتوى ضحايا أو مستخدمين):
 * - حالة المحركات (فحص عميق مصغّر مؤقت 120 ثانية — صادق بأربع حالات).
 * - عدادات الاستخدام لكل أداة: إجمالي/نموذج/محلي/رفض — من العملية الحالية
 *   مع ملاحظة صدق صريحة أنها تقريب تشغيلي.
 * - حالة المختبر الأخلاقي (مفتاح الإيقاف) + آخر أحداث الحدث (بلا محتوى).
 */
export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — الدخول عبر بوابة المالك أولاً" }, { status: 401 }));
  }

  // الفحص العميق هنا مقصود إدارياً — مكتفي مؤقتاً حتى لا يضغط كل فتح للوحة على المزود
  const status = await getAiStatus(true);
  const metrics = snapshotAiMetrics();
  const labEnabled = await labActiveEnabled();

  // أحداث المختبر الأخيرة — بيانات حدث فقط
  let labEvents: Array<{ kind: string; domain: string | null; outcome: string; detail: string; createdAt: string }> = [];
  // v3.5.1 — الصدق الإحصائي: فشل القراءة يُعلن (degraded) ولا يتنكر كقائمة فارغة عادية
  const degraded = { labEvents: false, labAuthorizations: false };
  try {
    const rows = await db.labEvent.findMany({ orderBy: { createdAt: "desc" }, take: 30 });
    labEvents = rows.map((r) => ({
      kind: r.kind,
      domain: r.domain,
      outcome: r.outcome,
      detail: r.detail,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch {
    degraded.labEvents = true; // فشل حقيقي — لا أصفار زائفة
  }

  // التفويضات النشطة (أسماء نطاقات عامة بطبيعتها — لا بيانات شخصية)
  let labAuthorizations: Array<{ domain: string; verifiedAt: string; expiresAt: string; method: string | null }> = [];
  try {
    const rows = await db.labVerification.findMany({
      where: { status: "verified", expiresAt: { gt: new Date() } },
      orderBy: { verifiedAt: "desc" },
      take: 20,
      select: { domain: true, verifiedAt: true, expiresAt: true, method: true },
    });
    labAuthorizations = rows.map((r) => ({
      domain: r.domain,
      verifiedAt: r.verifiedAt?.toISOString() ?? "",
      expiresAt: r.expiresAt.toISOString(),
      method: r.method,
    }));
  } catch {
    degraded.labAuthorizations = true; // فشل حقيقي — لا أصفار زائفة
  }

  return noStore(
    NextResponse.json({
      status,
      geminiPilot: geminiPilotConfig(),
      metrics,
      lab: { enabled: labEnabled, events: labEvents, authorizations: labAuthorizations, degraded },
    }),
  );
}
