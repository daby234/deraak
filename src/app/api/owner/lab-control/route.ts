import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ownerFromRequest, ownerAudit } from "@/lib/auth/owner-auth";
import { noStore } from "@/lib/auth/admin-auth";
import { setLabActiveEnabled, logLabEvent } from "@/lib/lab/lab";

export const runtime = "nodejs";

/**
 * POST /api/owner/lab-control — مفتاح الإيقاف الإداري السريع للمختبر (v3.4.3).
 * جلسة المالك حصراً. الإيقاف يمنع كل الفحص النشط فوراً (بوابة requireVerifiedDomain
 * تقرأه قبل كل مهمة) — التحقق من الملكية يبقى متاحاً لأنه غير تدخلي.
 */
const bodySchema = z.object({ enabled: z.boolean() });

export async function POST(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح" }, { status: 401 }));
  }

  let enabled: boolean;
  try {
    enabled = bodySchema.parse(await req.json()).enabled;
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }

  try {
    await setLabActiveEnabled(enabled);
    await logLabEvent("kill-switch", enabled ? "allowed" : "rejected", null, enabled ? "المالك فعّل الفحص النشط" : "المالك أوقف الفحص النشط فوراً");
    await ownerAudit({ req, action: "ai-lab-control", ok: true, meta: { enabled } });
    return NextResponse.json({ ok: true, enabled });
  } catch {
    await ownerAudit({ req, action: "ai-lab-control", ok: false, meta: { enabled, fail: "db" } });
    return NextResponse.json({ error: "تعذر تنفيذ التغيير — أعد المحاولة" }, { status: 500 });
  }
}
