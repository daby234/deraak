import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAdvancedScan, type ScanReport } from "@/lib/security/url-scanner";
import { checkScanRate } from "@/lib/security/rate-limit";
import { getIP } from "@/lib/auth/ip";
import { readBoundedJson, RequestBodyError } from "@/lib/security/request-body";
import {
  redactForStorage,
  checkLogExpiryFrom,
  hostOnlyOf,
  sanitizeReportForStorage,
} from "@/lib/checks/redact";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 30;

const bodySchema = z.object({
  url: z.string().min(3).max(2048),
});

/**
 * POST /api/scan/url — الفحص الشامل للروابط
 * حمايات: حد معدل لكل IP، تحقق مدخلات، مهلة إجمالية، تخزين مؤقت،
 * تسجيل أخطاء واضح، وحفظ التقرير في قاعدة درعك.
 */
/**
 * v3.6.1 — المسح التصحيحي الخامل لصفوف UrlScan القديمة التي فاتها ترحيل v3.4.6
 * الخصوصي (كانت تحمل الرابط الكامل وتقريراً خاماً). يعمل على الصفوف المعلومة
 * 'privacySweep'='pending' من الترحيل 20261125120000: تنقية عميق لنصوص التقرير،
 * المضيف حصراً في حقل url، وضبط انتهاء الاحتفاظ — ثم ينظف العلم. idempotent
 * وقابل للاستئناف (تحديد بعلم نصي — آمن على أي حجم وتكرار تشغيل)، وفشله لا
 * يوقف الفحص. ويحذف خاملاً الصفوف المنتهية الاحتفاظ (حذف حقيقي لا وسم).
 */
async function sweepLegacyUrlScans(): Promise<void> {
  try {
    await db.urlScan.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    // معياران: الصفوف المعلومة من الترحيل + أي صف بلا انتهاء (كُتب بكود سابق
    // للترقية — انتهاء NULL في هذه النسخة = صف ما قبل v3.6.1 حصراً).
    const flagged = await db.urlScan.findMany({
      where: {
        OR: [
          { reportJson: { contains: '"privacySweep":"pending"' } },
          { expiresAt: null },
        ],
      },
      select: { id: true, url: true, reportJson: true },
      take: 200,
    });
    for (const row of flagged) {
      try {
        const parsed = JSON.parse(row.reportJson) as Record<string, unknown>;
        parsed.privacySweep = "done";
        await db.urlScan.update({
          where: { id: row.id },
          data: {
            url: hostOnlyOf(row.url),
            reportJson: JSON.stringify(sanitizeReportForStorage(parsed)),
            expiresAt: checkLogExpiryFrom(),
          },
        });
      } catch {
        /* صف تالف — يبقى معلماً ويُعاد لاحقاً؛ لا يوقف مسح البقية */
      }
    }
    // صفوف CheckLog القديمة بلا انتهاء (فاتها الترحيل السابق) — ضبط احتفاظ
    await db.checkLog.updateMany({
      where: { expiresAt: null },
      data: { expiresAt: checkLogExpiryFrom() },
    });
  } catch {
    /* المسح تحسين — فشله لا يوقف الفحص */
  }
}

export async function POST(req: NextRequest) {
  const ip = getIP(req);

  const rate = await checkScanRate(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: rate.unavailable ? "خدمة الفحص غير متاحة مؤقتاً — أعد المحاولة لاحقاً" : `تجاوزت حد الفحوصات المسموح — حاول مجدداً بعد ${rate.retryAfterSec ?? 60} ثانية` },
      { status: rate.unavailable ? 503 : 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60), "Cache-Control": "no-store" } }
    );
  }
  void sweepLegacyUrlScans();

  let body: unknown;
  try {
    body = await readBoundedJson(req, 16 * 1024, { timeoutMs: 5000 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestBodyError ? error.message : "صيغة الطلب غير صالحة" }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "الرابط مطلوب وطوله يجب أن يكون بين 3 و2048 حرفاً" },
      { status: 400 }
    );
  }

  const scanStart = Date.now();
  const controller = new AbortController();
  const signal = AbortSignal.any([req.signal, controller.signal]);
  const timeout = setTimeout(() => controller.abort(new DOMException("انتهت المهلة الإجمالية للفحص", "TimeoutError")), 25_000);
  try {
    const report: ScanReport = await runAdvancedScan(parsed.data.url, { signal });
    signal.throwIfAborted();

    // حفظ التقرير في قاعدة درعك (مع سجل فحص للإحصائيات وسجل توثيق العلامة)
    try {
      const { db } = await import("@/lib/db");
      const badgeEvidence =
        report.badge === "official"
          ? report.tests.find((t) => t.id === "impersonation")?.evidence ?? null
          : report.badge === "verified" || report.badge === "partial"
            ? `اجتياز ${report.coverage.executed}/${report.coverage.total} اختباراً بدرجة ${report.score}/100`
            : null;
      const badgeRecheck =
        report.tests
          .map((t) => t.recheckAfter)
          .filter((x): x is string => Boolean(x))
          .sort()[0] ?? null; // الأقرب موعداً — العلامة تُعاد مراجعتها مع أول اختبار تنتهي صلاحيته
      // v3.6.1 — سياسة تنقية الروابط: المضيف حصراً في UrlScan وCheckLog
      // (المسار/الاستعلام/بيانات الدخول لا يدخلان القاعدة أبداً)، والتقرير
      // المخزن منقّى بعمق (كل رابط داخل التفاصيل → مضيفه)، وانتهاء الاحتفاظ
      // وفق سياسة سجل الفحوصات نفسها.
      await db.$transaction([
        db.urlScan.create({
          data: {
            url: hostOnlyOf(report.url),
            host: report.host,
            score: report.score,
            verdict: report.verdict,
            tier: report.tier,
            badge: report.badge,
            badgeMark: report.badge ?? (report.verdict === "dangerous" ? "failed" : report.verdict === "suspicious" ? "partial" : "unverified"),
            badgeEvidence,
            badgeVerifiedAt: new Date(report.scannedAt),
            badgeRecheckAt: badgeRecheck ? new Date(badgeRecheck) : null,
            reportJson: JSON.stringify(sanitizeReportForStorage(report)),
            expiresAt: checkLogExpiryFrom(),
          },
        }),
        db.checkLog.create({
          data: {
            kind: "url",
            ...redactForStorage("url", report.url),
            verdict: report.verdict,
            score: report.score,
            expiresAt: checkLogExpiryFrom(),
          },
        }),
      ]);
    } catch (dbErr) {
      // فشل الحفظ لا يفشل الفحص — يسجل ويكمل
      console.error("[scan/url] فشل حفظ التقرير:", dbErr);
    }

    return NextResponse.json({ report }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطأ غير معروف";
    console.error(`[scan/url] فشل فحص (${Math.round((Date.now() - scanStart) / 100) / 10}s):`, msg);
    return NextResponse.json(
      { error: `تعذر إتمام الفحص الشامل: ${msg}` },
      { status: signal.aborted ? (controller.signal.aborted ? 504 : 408) : 500, headers: { "Cache-Control": "no-store" } }
    );
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
