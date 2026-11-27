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
      version: APP_VERSION_NUM, // v3.6.1 — من المصدر الواحد
      buildTime: "2026-11-25T10:00:00Z",
      changelog: "v3.6.1 — ثمانية إصلاحات: (1) رموز TOTP الاحتياطية تُعرض فور نجاح التفعيل ولا تُغلقها شاشة الحساب قبل «حفظتُ الرموز»؛ (2) البلاغات المرفوضة مستبعدة من كل مطابقات الفحص السريع (روابط/أرقام/رسائل)؛ (3) الفحص المتقدم يحدّث جزء بلاغات المجتمع لحظياً ويعيد حساب النتيجة، والكاش للفحوص الخارجية حصراً؛ (4) حدود الإرسال/المساندة مفصولة عن التتبع/الخزانة/الإدارة (مُثبت اختبارياً)؛ (5) رمز توثيق الهاتف مرتبط بالحساب والرقم مع استهلاك ذري لا استهلاك مزدوج؛ (6) مسح سجل الفحص محلي وخادمي مع ضابط ملكية بالمعرّف؛ (7) الإحصاءات تطابق الموجز (بلا المرفوضة) وتجميع الأيام بتوقيت آسيا/عدن؛ (8) توحيد الإصدار من مصدر واحد وإصلاح وسم الصفحة الذي كان 3.3.4",
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
