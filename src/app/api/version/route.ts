import { APP_VERSION_NUM } from "@/lib/version";
import { resolveProjectFile } from "@/lib/auth/deploy-config";
import { NextResponse } from "next/server";
import { appendFile } from "node:fs/promises";

export const dynamic = "force-dynamic";

async function logVisit(req: Request) {
  try {
    let ref = "";
    try { ref = new URL(req.headers.get("referer") ?? "").origin; } catch { /* No valid referrer. */ }
    const entry = JSON.stringify({
      t: new Date().toISOString(),
      host: req.headers.get("host") ?? "",
      ua: (req.headers.get("user-agent") ?? "").slice(0, 160),
      ref,
    });
    const logFile = resolveProjectFile(process.env.VISIT_LOG_FILE?.trim() || "visit-log.jsonl");
    await appendFile(logFile, entry + "\n", "utf8");
  } catch {
    /* التسجيل اختياري — لا يؤثر على الاستجابة */
  }
}

/**
 * GET /api/version — نقطة تحقق إصدار منصة درعك.
 * الواجهة تستعلم عنها دورياً: إن اختلف الرقم عن المخزَّن محلياً
 * تظهر رسالة «نسخة جديدة متوفرة» مع زر تحديث فوري.
 */
export async function GET(req: Request) {
  void logVisit(req);
  return NextResponse.json(
    {
      app: "deraak",
      version: APP_VERSION_NUM,
      buildTime: "2026-12-01T16:20:00Z", // Candidate metadata, not the server's current time.
      changelog: "v3.8.0 — إعادة بناء المساعد بمحادثة سياقية متدفقة، وإزالة التكامل السابق، وتحسين الإيقاف وإعادة المحاولة والخصوصية. تشغيل النموذج يتطلب تهيئة الخدمة والتحقق الحي.",
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
