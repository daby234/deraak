import { NextRequest, NextResponse } from "next/server";
import { getAiStatus } from "@/lib/ai/status";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { checkAiRate, checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/ai/status — تشخيص حالة المحركات بصدق خادمي بلا أسرار.
 *
 * - الزيارة العامة: فحص سطحي رخيص مؤقت 60 ثانية — «configured/unavailable»
 *   فقط (تهيئة عميل/وجود مفتاح) بلا أي استدعاء نموذج مدفوع.
 * - ?deep=1: فحص حي مصغّر (completion من كلمتين + ping OpenAI) — للمالك
 *   حصراً بجلسة سارية، مؤقت 120 ثانية وحد معدل صارم خاص. لا يعلن «يعمل»
 *   دون تجربة، ولا يجرّب شيئاً مكلفاً في زيارة عامة.
 * لا يُكشف أي مفتاح أو إعداد خاص — حالات وملصقات عربية فقط.
 */
export async function GET(req: NextRequest) {
  const ip = getIP(req);
  // حد معدل رخيص يمنع ضخ السطح العام — الذاكرة تكفي هنا (النقطة مجانية)
  const mem = checkAiRate(ip, "detect");
  if (!mem.allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }

  const url = new URL(req.url);
  const wantsDeep = url.searchParams.get("deep") === "1";
  let deep = false;
  if (wantsDeep) {
    // العمق الإداري: جلسة مالك صارمة + حد مشترك صارم (fail-closed)
    const owner = await ownerFromRequest(req);
    if (owner) {
      const shared = await checkAiRateShared(ip, "lab");
      deep = shared.allowed;
      if (!shared.allowed) {
        return NextResponse.json({ error: "فحوصات عميقة كثيرة — انتظر", retryAfterSec: shared.retryAfterSec }, { status: 429 });
      }
    }
  }

  const report = await getAiStatus(deep);
  return NextResponse.json(report, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
