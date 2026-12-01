import { NextRequest, NextResponse } from "next/server";
import { getAiStatus } from "@/lib/ai/status";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Configuration-only status. No automatic paid health probe is performed. */
export async function GET(req: NextRequest) {
  const ip = getIP(req);
  // حد معدل رخيص يمنع ضخ السطح العام — الذاكرة تكفي هنا (النقطة مجانية)
  const mem = checkAiRate(ip, "detect");
  if (!mem.allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }

  const url = new URL(req.url);
  const wantsDeep = url.searchParams.get("deep") === "1";
  if (wantsDeep) {
    const owner = await ownerFromRequest(req);
    if (!owner) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    return NextResponse.json({ error: "الفحص الحي لهذا المحرك غير مفعّل؛ هذه الواجهة تعرض حالة التهيئة فقط", code: "live-probe-unavailable" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }

  const report = await getAiStatus(false);
  return NextResponse.json(report, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
