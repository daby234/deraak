import { NextRequest, NextResponse } from "next/server";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { forbidden } from "@/lib/auth/identity";
import { writeAudit } from "@/lib/auth/audit";
import { unbanIp } from "@/lib/auth/ipban";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/** رفع حظر IP — admin حصراً؛ الرفع فوري وموثق في سجل التدقيق */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req, ["admin"]); // v3.3.9 — admin حصراً أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const { id } = await ctx.params;
  const ok = await unbanIp(id);
  if (!ok) return NextResponse.json({ error: "الحظر غير موجود" }, { status: 404 });

  await writeAudit({
    req,
    actor: auditActor(current),
    action: "ip-unban",
    targetType: "banned-ip",
    targetId: id,
    meta: current === "owner" ? { via: "owner-session" } : {},
  });

  return NextResponse.json({ ok: true, note: "رُفع الحظر — العنوان يعود للسماح فوراً" });
}
