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
 * POST /api/owner/team/role — تعيين/تغيير/تخفيض دور إشرافي (v3.4.1) — المالك حصراً.
 * الضمانات:
 * - لا جلسة إشرافية (admin/moderator) تجوز لها هذا المسار إطلاقاً — حارس
 *   ownerOnly حصراً، فلا إدارة أدوار إلا من قناة المالك الموثقة.
 * - الدور الجديد يُتحقق خادمياً من قائمة مغلقة — لا قيمة يصوغها العميل.
 * - الترقية إلى admin/moderator تشترط الحساب نشطاً — المحظور لا يُمنح سلطة.
 * - التغيير داخل معاملة مع تحديث مشروط على الدور الحالي — تسابق طلبين
 *   متزامنين يُحسم تحسماً واحداً.
 * - أي منح/تخفيض يُبطل كل جلسات العضو فوراً — الوصول الجديد يمر حصراً عبر
 *   دخول جديد يُلزم TOTP الإلزامي للإشراف (supervisorFrom القائمة).
 * - كل محاولة تُوثَّق: الفاعل (via owner-session)، المستهدف، من → إلى، النتيجة.
 */

const bodySchema = z.object({
  userId: z.string().trim().min(10).max(64),
  role: z.enum(["admin", "moderator", "user"]),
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
  const lim = await limitKeyedSharedStrict(`team-role:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.role.max, TEAM_RATE_LIMITS.role.windowMs);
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
  const { userId, role, reason } = parsed.data;

  const target = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, name: true, role: true, status: true },
  });
  if (!target) {
    // المستهدف غير موجود — توثيق المحاولة ثم رفض عام (لا تعداد حسابات)
    await teamAudit({ req, action: "team-role-change", ok: false, targetType: "user", targetId: userId, meta: { to: role, note: "target-not-found" } });
    return noStore(NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 }));
  }
  if (target.role === role) {
    return noStore(NextResponse.json({ error: "الدور المطلوب هو الدور الحالي — لا تغيير" }, { status: 400 }));
  }
  if (role !== "user" && target.status !== "active") {
    await teamAudit({
      req, action: "team-role-change", ok: false, targetType: "user", targetId: target.id,
      meta: { from: target.role, to: role, note: `target-status-${target.status}` },
    });
    return noStore(NextResponse.json({ error: "الحساب غير نشط — لا منح صلاحيات لحساب معلّق أو محظور" }, { status: 409 }));
  }

  // المعاملة الذرية: تحديث مشروط على الدور المقروء — لا مسار يتجاوز فحص حالة العضو
  const promotedAt = role === "user" ? null : new Date();
  const changed = await db.$transaction(async (tx) => {
    const res = await tx.user.updateMany({
      where: { id: target.id, role: target.role }, // مشروط — يحسم التسابق
      data: { role, promotedAt },
    });
    return res.count === 1;
  });
  if (!changed) {
    return noStore(NextResponse.json({ error: "الدور تغيّر للتو من جلسة أخرى — حدّث القائمة وأعد المحاولة" }, { status: 409 }));
  }

  // إبطال فوري لكل جلسات العضو — أي وصول إشرافي لاحق يتطلب دخولاً جديداً
  // ينجز TOTP الإلزامي (جلسة قديمة بلا mfaVerifiedAt ترفضها supervisorFrom أصلاً)
  await revokeAllUserSessions(target.id);

  await teamAudit({
    req,
    action: "team-role-change",
    targetType: "user",
    targetId: target.id,
    meta: { targetUsername: target.username, from: target.role, to: role, reason: reason || undefined },
  });

  return noStore(
    NextResponse.json({
      ok: true,
      from: target.role,
      to: role,
      sessionsRevoked: true,
      totpRequired: role !== "user",
    })
  );
}
