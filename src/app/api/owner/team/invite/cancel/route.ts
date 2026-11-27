import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { ownerOnly, TEAM_RATE_LIMITS, teamAudit, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/team/invite/cancel — إلغاء دعوة معلقة (v3.4.1) — المالك حصراً.
 * الإلغاء نهائي وحيد: التحديث مشروط بـ status=pending — حتى تسابق إلغائين
 * متزامنين يفوز أحدهما فقط. الدعوة الملغاة يُرفض استهلاكها أبداً.
 */

const bodySchema = z.object({ inviteId: z.string().trim().min(10).max(64) });

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-cancel:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.cancel.max, TEAM_RATE_LIMITS.cancel.windowMs);
  const limBlock = teamRateBlock("طلبات كثيرة — انتظر قليلاً", lim);
  if (limBlock) return noStore(limBlock);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: "معرف الدعوة غير صالح" }, { status: 400 }));
  }

  const invite = await db.teamInvite.findUnique({ where: { id: parsed.data.inviteId }, select: { id: true, status: true, targetUsername: true, role: true } });
  if (!invite || invite.status !== "pending") {
    return noStore(NextResponse.json({ error: "الدعوة غير معلقة — لا إلغاء لها" }, { status: 409 }));
  }

  // تحديث مشروط — يحسم تسابق الإلغاء/القبول المتزامن
  const cancelled = await db.teamInvite.updateMany({
    where: { id: invite.id, status: "pending" },
    data: { status: "cancelled", resolvedAt: new Date() },
  });
  if (cancelled.count !== 1) {
    return noStore(NextResponse.json({ error: "الدعوة تغيّرت للتو — حدّث القائمة" }, { status: 409 }));
  }

  await teamAudit({
    req,
    action: "team-invite-cancelled",
    targetType: "team-invite",
    targetId: invite.id,
    meta: { targetUsername: invite.targetUsername, role: invite.role },
  });

  return noStore(NextResponse.json({ ok: true }));
}
