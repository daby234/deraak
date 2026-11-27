import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { checkUsername } from "@/lib/auth/identity";
import {
  ownerOnly,
  TEAM_RATE_LIMITS,
  INVITE_TTL_DEFAULT_HOURS,
  INVITE_TTL_MAX_HOURS,
  INVITE_TTL_MIN_HOURS,
  generateInviteToken,
  hashInviteToken,
  inviteUrlFor,
  teamAudit,
  teamRateBlock,
} from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/team/invite — إنشاء دعوة إشرافية (v3.4.1، مجددة في v3.4.5) — المالك حصراً.
 * - مقيّدة بالدور (admin|moderator) وصلاحية زمنية، ومرتبطة حصراً بحساب مستخدم
 *   موجود ونشط: تُخزَّن targetUserId (المعرف الداخلي الثابت) فلا منح دور لحساب
 *   مبني على حجز اسم فقط (v3.4.5 — اسم مستخدم وحده ليس إثبات هوية).
 *   لا حساب بهذا المعرف؟ المالك يطلب من العضو إنشاء حساب عادي أولاً ثم يعيد
 *   الدعوة — مسار «دعوة قبل التسجيل» مُوقوف: إثبات ملكية بريد/هاتف موثوق من
 *   الخادم غير متاح في هذه المنصة (لا بريد ولا SMS) فلا يُخترع بديل غير موثوق.
 * - الرمز 256 بت — يُخزَّن sha256 حصراً، والخام يعود في هذا الرد مرة واحدة
 *   (رابط ينسخه المالك يدوياً) ولا يدخل أي سجل أو قاعدة.
 * - الحجب الدفاعي: لا دعوة ثانية معلقة لنفس الحساب، ولا دعوة لحساب إشرافي
 *   قائم أو محظور — الرسائل لا تكشف حالة حسابات لا علاقة للمالك بها.
 */

const bodySchema = z.object({
  role: z.enum(["admin", "moderator"]),
  username: z.string().trim().min(3).max(32),
  note: z.string().trim().max(140).optional().or(z.literal("")),
  ttlHours: z.coerce.number().int().min(INVITE_TTL_MIN_HOURS).max(INVITE_TTL_MAX_HOURS).optional(),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-invite:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.invite.max, TEAM_RATE_LIMITS.invite.windowMs);
  const limBlock = teamRateBlock("دعوات كثيرة قريباً — انتظر قبل إنشاء دعوة جديدة", lim);
  if (limBlock) return noStore(limBlock);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 }));
  }
  const uname = checkUsername(parsed.data.username);
  if (!uname.ok || !uname.normalized) {
    return noStore(NextResponse.json({ error: uname.error ?? "معرف غير صالح" }, { status: 400 }));
  }
  const targetUsername = uname.normalized;
  const ttlHours = parsed.data.ttlHours ?? INVITE_TTL_DEFAULT_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);

  // حالة الهوية المستهدفة — v3.4.5: الدعوة تتطلب حساباً موجوداً نشطاً بلا دور إشرافي
  const existing = await db.user.findUnique({ where: { username: targetUsername }, select: { id: true, role: true, status: true } });
  if (!existing) {
    return noStore(
      NextResponse.json(
        { error: "لا يوجد حساب بهذا المعرف — اطلب من العضو إنشاء حساب عادي وتسجيل الدخول أولاً، ثم أعد إصدار الدعوة" },
        { status: 409 }
      )
    );
  }
  if (existing.role !== "user") {
    return noStore(NextResponse.json({ error: "هذا الحساب إشرافي بالفعل — استخدم ترقية/تخفيض الأدوار" }, { status: 409 }));
  }
  if (existing.status !== "active") {
    return noStore(NextResponse.json({ error: "حساب هذا المعرف ليس نشطاً حالياً — عالج حالته أولاً" }, { status: 409 }));
  }
  const dupe = await db.teamInvite.findFirst({
    where: { targetUserId: existing.id, status: "pending", expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (dupe) {
    return noStore(NextResponse.json({ error: "توجد دعوة معلقة لنفس المعرف — ألغِها أولاً أو انتظر انتهاءها" }, { status: 409 }));
  }

  const rawToken = generateInviteToken();
  const invite = await db.teamInvite.create({
    data: {
      tokenHash: hashInviteToken(rawToken),
      role: parsed.data.role,
      targetUsername,
      targetUserId: existing.id,
      note: parsed.data.note ? parsed.data.note : null,
      expiresAt,
    },
    select: { id: true, role: true, targetUsername: true, expiresAt: true },
  });

  await teamAudit({
    req,
    action: "team-invite-created",
    targetType: "team-invite",
    targetId: invite.id,
    meta: { role: invite.role, targetUsername, targetUserId: existing.id, ttlHours, existingUser: true },
  });

  return noStore(
    NextResponse.json({
      ok: true,
      invite: { id: invite.id, role: invite.role, targetUsername, expiresAt: invite.expiresAt.toISOString() },
      inviteUrl: inviteUrlFor(req, rawToken),
      // لمسة صادقة للعميل: الرابط يُعرض مرة واحدة — لا استرجاع له لاحقاً
      once: true,
    })
  );
}
