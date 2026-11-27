import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { revokeAllUserSessions } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { ownerOnly, TEAM_RATE_LIMITS, teamAudit, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/team/sessions — إبطال كل جلسات عضو إشرافي (v3.4.1) — المالك حصراً.
 * نطاق ضيق عمداً: الأعضاء الإشرافيون فقط (admin/moderator) — جلسات المستخدمين
 * العاديين ليست من اختصاص هذه الوحدة، وقرارات الحظر تمر بمساراتها الموثقة.
 */

const bodySchema = z.object({ userId: z.string().trim().min(10).max(64) });

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-sessions:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.sessionsRevoke.max, TEAM_RATE_LIMITS.sessionsRevoke.windowMs);
  const limBlock = teamRateBlock("طلبات كثيرة — انتظر قليلاً ثم أعد المحاولة", lim);
  if (limBlock) return noStore(limBlock);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 }));
  }

  const target = await db.user.findUnique({
    where: { id: parsed.data.userId },
    select: { id: true, username: true, role: true },
  });
  if (!target) {
    return noStore(NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 }));
  }
  if (target.role !== "admin" && target.role !== "moderator") {
    return noStore(NextResponse.json({ error: "الإبطال متاح لأعضاء الفريق الإشرافي حصراً" }, { status: 400 }));
  }

  await revokeAllUserSessions(target.id);
  await teamAudit({
    req, action: "team-sessions-revoked", targetType: "user", targetId: target.id,
    meta: { targetUsername: target.username, role: target.role },
  });

  return noStore(NextResponse.json({ ok: true, sessionsRevoked: true }));
}
