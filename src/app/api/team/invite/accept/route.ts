import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { currentUser, sameOriginOk, csrfFail, revokeAllUserSessions } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { writeAudit } from "@/lib/auth/audit";
import { ownerAudit } from "@/lib/auth/owner-auth";
import { TEAM_RATE_LIMITS, hashInviteToken, lazyExpireInvite, inviteIdentityMatches, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/team/invite/accept — قبول دعوة فريق (v3.4.1) — مسار عام محدود المعدل.
 * الضمانات:
 * - يتطلب جلسة مستخدم نشطة مطابقة للهوية المستهدفة — الرابط وحده لا يمنح شيئاً،
 *   فلا استهلاك من غير صاحب المعرف حتى لو تسرب الرابط.
 * - وحيدة الاستخدام بحقيقة: التحديث مشروط بـ status=pending داخل معاملة واحدة
 *   مع المنح — تسابق قبولين متزامنين يفوز أحدهما والآخر يُرفض.
 * - الدعوة المنتهية/الملغاة/المستخدمة تُرفض، وحساب إشرافي قائم لا يُمنح ثانية.
 * - المنح يُبطل كل جلسات المستخدم فوراً — العودة تمر حصراً عبر دخول جديد
 *   يُلزم تهيئة/تحقق TOTP الإلزامي لحسابات الإشراف (بوابة الدخول القائمة).
 * - الرمز لا يُسجل خاماً في أي مكان — المحاولات تُحصى ببصمة الرمز + IP.
 * - توثيق القبول باسم المستخدم الفاعل في AuditLog ومزامنة حدث بسجل المالك.
 */

const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

const bodySchema = z.object({ token: z.string().trim().min(40).max(64) });

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success || !TOKEN_RE.test(parsed.data.token)) {
    return noStore(NextResponse.json({ error: "رمز الدعوة غير صالح" }, { status: 400 }));
  }
  const token = parsed.data.token;

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  // v3.4.5 — خلية مشتركة صارمة (مفتاحا IP وبصمة الرمز): fail-closed عند تعطل
  // الخلفية المشتركة المعلنة — لا تخفيض صامت لعدّاد لكل عملية يُتجاوز بالتوازي.
  const limIp = await limitKeyedSharedStrict(`invite-accept:ip:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.inviteAccept.max, TEAM_RATE_LIMITS.inviteAccept.windowMs);
  const limTok = await limitKeyedSharedStrict(`invite-accept:tok:${hashInviteToken(token).slice(0, 24)}`, TEAM_RATE_LIMITS.inviteAcceptToken.max, TEAM_RATE_LIMITS.inviteAcceptToken.windowMs);
  const limBlock = teamRateBlock("محاولات كثيرة — انتظر قبل إعادة المحاولة", limIp, limTok);
  if (limBlock) return noStore(limBlock);

  const cs = await currentUser(req);
  if (!cs) {
    return noStore(
      NextResponse.json(
        { error: "سجّل الدخول (أو أنشئ الحساب) بالمعرف المستهدف في الدعوة ثم أعد المحاولة", needsAuth: true },
        { status: 401 }
      )
    );
  }
  if (cs.user.status !== "active") {
    return noStore(NextResponse.json({ error: "حسابك غير نشط — لا قبول لدعوات حالياً" }, { status: 403 }));
  }
  if (cs.user.role !== "user") {
    return noStore(NextResponse.json({ error: "حسابك إشرافي بالفعل — لا قبول لدعوات" }, { status: 409 }));
  }

  const invite = await db.teamInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    select: { id: true, role: true, targetUsername: true, targetUserId: true, status: true, expiresAt: true },
  });
  if (!invite) {
    return noStore(NextResponse.json({ error: "الدعوة غير صالحة" }, { status: 404 }));
  }
  const expired = await lazyExpireInvite(invite);
  if (expired) {
    return noStore(NextResponse.json({ error: "انتهت صلاحية الدعوة — اطلب دعوة جديدة من المالك" }, { status: 410 }));
  }
  if (invite.status !== "pending") {
    return noStore(NextResponse.json({ error: "الدعوة غير قابلة للاستخدام — استُهلكت أو أُلغيت" }, { status: 409 }));
  }
  // v3.4.5 — الهوية بالمعرف الداخلي الثابت حصراً: اسم المستخدم وحده ليس إثباتاً
  // (حجز اسم ≠ ملكية هوية). الدعوة بلا ربط حساب موثق تُرفض كلياً.
  if (!invite.targetUserId) {
    return noStore(
      NextResponse.json(
        { error: "هذه الدعوة غير مرتبطة بحساب مثبت الهوية — اطلب من المالك إصدار دعوة جديدة بعد إنشاء الحساب وتسجيل الدخول" },
        { status: 403 }
      )
    );
  }
  if (cs.user.id !== invite.targetUserId) {
    return noStore(
      NextResponse.json(
        { error: `الدعوة مرتبطة بالمعرف «${invite.targetUsername}» — دخلت بحساب آخر` },
        { status: 403 }
      )
    );
  }
  if (!inviteIdentityMatches(invite.targetUsername, cs.user.username)) {
    return noStore(
      NextResponse.json(
        { error: `الدعوة مرتبطة بالمعرف «${invite.targetUsername}» — دخلت بمعرف آخر` },
        { status: 403 }
      )
    );
  }

  // المعاملة الذرية: فحص حالة الحساب + قفل الدعوة + منح الدور معاً — التسابق
  // (قبولان متزامنان، أو إلغاء متزامن، أو تغيّر حالة الحساب بين الفحص والمنح:
  // حظر/تعليق/ترقية سابقة) يُحسم داخل المعاملة نفسها، فلا منح إلا لشروط صالحة.
  const accepted = await db.$transaction(async (tx): Promise<"ok" | "consumed" | "invalid-user"> => {
    const fresh = await tx.user.findUnique({
      where: { id: cs.user.id },
      select: { status: true, role: true, username: true },
    });
    if (!fresh || fresh.status !== "active" || fresh.role !== "user" || !inviteIdentityMatches(invite.targetUsername, fresh.username)) {
      return "invalid-user";
    }
    const res = await tx.teamInvite.updateMany({
      where: { id: invite.id, status: "pending", expiresAt: { gt: new Date() } },
      data: { status: "accepted", resolvedAt: new Date(), acceptedByUserId: cs.user.id },
    });
    if (res.count !== 1) return "consumed";
    await tx.user.update({
      where: { id: cs.user.id },
      data: { role: invite.role, promotedAt: new Date() },
    });
    return "ok";
  });
  if (accepted === "invalid-user") {
    return noStore(NextResponse.json({ error: "حالة الحساب تغيّرت للتو — لا يمكن قبول الدعوة في هذه الحالة" }, { status: 403 }));
  }
  if (accepted === "consumed") {
    return noStore(NextResponse.json({ error: "الدعوة استُهلكت للتو — حدّث الصفحة" }, { status: 409 }));
  }

  // إبطال كل الجلسات (بما فيها الحالية) — الدخول الجديد يفرض TOTP الإلزامي
  await revokeAllUserSessions(cs.user.id);

  // توثيق مزدوج: فاعل القبول باسمه في AuditLog + مزامنة في سجل المالك
  await writeAudit({
    req,
    actor: cs.user,
    action: "team-invite-accepted",
    targetType: "team-invite",
    targetId: invite.id,
    meta: { role: invite.role, targetUsername: invite.targetUsername, userId: cs.user.id },
  });
  await ownerAudit({
    req,
    action: "team-invite-accepted",
    meta: { inviteId: invite.id, role: invite.role, targetUsername: invite.targetUsername, username: cs.user.username },
  });

  return noStore(
    NextResponse.json({
      ok: true,
      role: invite.role,
      needsRelogin: true,
      totpRequired: true,
      message:
        "قُبلت الدعوة — سجّل الدخول من جديد لإكمال تهيئة التحقق بخطوتين الإلزامي وتفعيل صلاحياتك",
    })
  );
}
