import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { revokeAllUserSessions } from "@/lib/auth/session";
import { ownerOnly, TEAM_RATE_LIMITS, teamAudit, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/team/suspend — تعليق/استئناف الوصول الإداري لعضو (v3.4.1) — المالك حصراً.
 * - التعليق: status=suspended (يبقى الدور محفوظاً لكن supervisorFrom تشترط
 *   الحالة نشطة — فلا وصول إشرافي معلّق) + حدث ModerationEvent موثق بالسبب
 *   + إبطال كل الجلسات فوراً.
 * - الاستئناف: من suspended إلى active حصراً — لا يرفع الحظر الإشرافي القائم
 *   عبر مساراته الخاصة (الحظر قرار إشرافي بمراجعته وفق النظام القائم).
 * - الحسابات ذات الدور user لا معنى لتعليق وصولها الإداري — رفض صريح.
 */

const bodySchema = z.object({
  userId: z.string().trim().min(10).max(64),
  action: z.enum(["suspend", "resume"]),
  reason: z.string().trim().max(200).optional().or(z.literal("")),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-suspend:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.suspend.max, TEAM_RATE_LIMITS.suspend.windowMs);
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
  const { userId, action } = parsed.data;
  const reason = (parsed.data.reason ?? "").trim();
  if (action === "suspend" && reason.length < 3) {
    return noStore(NextResponse.json({ error: "السبب إلزامي عند تعليق الوصول الإداري" }, { status: 400 }));
  }

  const target = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, name: true, role: true, status: true },
  });
  if (!target) {
    return noStore(NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 }));
  }
  if (target.role === "user") {
    return noStore(NextResponse.json({ error: "الحساب ليس إشرافياً — لا وصول إداري لتعليقه" }, { status: 400 }));
  }

  if (action === "suspend") {
    if (target.status === "suspended") {
      return noStore(NextResponse.json({ error: "الوصول الإداري معلّق بالفعل" }, { status: 400 }));
    }
    if (target.status === "banned") {
      return noStore(NextResponse.json({ error: "الحساب محظور — لا تعليق فوق الحظر" }, { status: 409 }));
    }
    await db.$transaction([
      db.user.update({ where: { id: target.id }, data: { status: "suspended" } }),
      db.moderationEvent.create({
        data: {
          targetUserId: target.id,
          action: "suspend",
          reason,
        },
      }),
    ]);
    await revokeAllUserSessions(target.id);
    await teamAudit({
      req, action: "team-access-suspended", targetType: "user", targetId: target.id,
      meta: { targetUsername: target.username, role: target.role, reason },
    });
    return noStore(NextResponse.json({ ok: true, status: "suspended", sessionsRevoked: true }));
  }

  // resume — من suspended فقط
  if (target.status !== "suspended") {
    return noStore(NextResponse.json({ error: "الوصول الإداري ليس معلقاً — لا استئناف" }, { status: 400 }));
  }
  await db.$transaction([
    db.user.update({ where: { id: target.id }, data: { status: "active", suspendedUntil: null } }),
    db.moderationEvent.create({
      data: {
        targetUserId: target.id,
        action: "note",
        reason: reason || "استئناف الوصول الإداري بقرار المالك",
      },
    }),
  ]);
  await teamAudit({
    req, action: "team-access-resumed", targetType: "user", targetId: target.id,
    meta: { targetUsername: target.username, role: target.role },
  });
  return noStore(NextResponse.json({ ok: true, status: "active" }));
}
