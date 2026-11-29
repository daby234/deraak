import { APP_VERSION_NUM } from "@/lib/version";
import { resolveProjectFile } from "@/lib/auth/deploy-config";
import { NextResponse } from "next/server";
import { appendFile } from "node:fs/promises";

export const dynamic = "force-dynamic";

async function logVisit(req: Request) {
  try {
    const entry = JSON.stringify({
      t: new Date().toISOString(),
      host: req.headers.get("host") ?? "",
      ua: (req.headers.get("user-agent") ?? "").slice(0, 160),
      ref: req.headers.get("referer") ?? "",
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
      version: APP_VERSION_NUM, // v3.7.1 — من المصدر الواحد
      buildTime: "2026-11-29T19:52:00Z",
      changelog: "v3.7.1 — مساعد درعك الذكي هو المسار الأساسي لمساندة ضحايا الابتزاز والتهديد. توحيد مداخل الخدمات، والبلاغات والأدلة والمتابعة في الرئيسية، والأدوات المساندة في مكان واحد.",
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
