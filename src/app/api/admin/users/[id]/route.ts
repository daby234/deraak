import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail, revokeAllUserSessions } from "@/lib/auth/session";
import { isAdmin, forbidden } from "@/lib/auth/identity";
import { writeAudit } from "@/lib/auth/audit";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * تفاصيل مستخدم + إجراءات الإشراف — RBAC صارم من الجلسة:
 * - GET (moderator/admin): التاريخ الإشرافي وآخر محاولات الدخول (IP مقنّع)
 *   وعدّادات البلاغات — بلا محتوى بلاغات الابتزاز الحساس.
 * - POST إجراءات بقرار بشري مُعلَّل:
 *   • warn/suspend → moderator وأعلى (suspend مؤقت بأيام مع suspendedUntil).
 *   • ban (دائم) → admin حصراً + مبرر ≥ 15 محرفاً + confirm:true — مراجعة
 *     بشرية إلزامية ولا حظر آلي أبداً؛ يُبطل كل جلسات الهدف فوراً.
 *   • unban → admin حصراً (رفع بعد اعتذار مقبول).
 * كل إجراء يُسجل ModerationEvent + AuditLog — أثر كامل مُعلَّل.
 */

const actionSchema = z.object({
  action: z.enum(["warn", "suspend", "ban", "unban"]),
  reason: z.string().trim().min(15, "المبرر إلزامي — 15 محرفاً على الأقل يوثق قرار المراجعة").max(1000),
  evidenceRef: z.string().trim().max(200).optional().or(z.literal("")),
  days: z.number().int().min(1).max(90).optional(),
  confirm: z.boolean().optional(),
});

const GENERIC = { error: "غير مصرّح أو طلب غير صالح" };

async function loadTarget(id: string) {
  return db.user.findUnique({ where: { id }, include: { _count: { select: { threatReports: true, blackmailReports: true, appeals: true, moderationTarget: true } } } });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });
  const { id } = await ctx.params;

  const target = await loadTarget(id);
  if (!target) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });

  const { findLatestUserIpEvent } = await import("@/lib/auth/user-ip");
  const ipEvent = await findLatestUserIpEvent(id, target.username);

  const events = await db.moderationEvent.findMany({
    where: { targetUserId: id },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { actor: { select: { username: true } } },
  });

  return NextResponse.json({
    user: {
      id: target.id,
      name: target.name,
      username: target.username,
      contactType: target.contactType,
      contactMasked: target.contact ? `${target.contact.slice(0, 3)}•••` : null,
      role: target.role,
      status: target.status,
      suspendedUntil: target.suspendedUntil?.toISOString() ?? null,
      phoneVerified: target.phoneVerifiedAt != null,
      createdAt: target.createdAt.toISOString(),
      counts: {
        publicReports: target._count.threatReports,
        secretReports: target._count.blackmailReports,
        appeals: target._count.appeals,
        moderationEvents: target._count.moderationTarget,
      },
    },
    events: events.map((e) => ({
      id: e.id,
      action: e.action,
      reason: e.reason,
      evidenceRef: e.evidenceRef,
      relatedReport: e.relatedReport,
      expiresAt: e.expiresAt?.toISOString() ?? null,
      createdAt: e.createdAt.toISOString(),
      actorUsername: e.actor?.username ?? "نظام",
    })),
    lastAttempt: ipEvent
      ? {
          id: ipEvent.id,
          createdAt: ipEvent.createdAt.toISOString(),
          success: ipEvent.success,
          kind: ipEvent.kind,
          // مصدر البيانات بصدق: ربط مباشر بمعرف المستخدم، أو إرث بصمة المعرف
          // (قد لا يعكس المستخدم الحالي إن تغيّر اسمه) — لا ادعاء يقين
          linkage: ipEvent.linkage,
          ipHash: ipEvent.ipHash,
          recoverable: ipEvent.ipEnc,
          ipMasked: ipEvent.ipMask ?? (ipEvent.ipEnc ? "مقنّع — الكشف عبر مسار مُدقَّق" : "غير معروف — بلا عنوان مسجل"),
        }
      : null,
  });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });
  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(GENERIC, { status: 400 });
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? GENERIC.error }, { status: 400 });
  }
  const { action, reason, evidenceRef, days, confirm } = parsed.data;

  // الحظر الدائم: admin حصراً + تأكيد صريح — مراجعة بشرية لا تُتجاوز (المالك بديل كامل عن admin)
  if (action === "ban" && current !== "owner" && (!isAdmin(current.user) || confirm !== true)) {
    return NextResponse.json(
      { error: "الحظر الدائم يتطلب دور admin وتأكيداً صريحاً بعد مراجعة بشرية موثقة" },
      { status: 403 }
    );
  }
  if (action === "unban" && current !== "owner" && !isAdmin(current.user)) {
    return NextResponse.json({ error: "رفع الحظر يتطلب دور admin" }, { status: 403 });
  }
  if (current !== "owner" && id === current.user.id) {
    return NextResponse.json({ error: "لا يمكن تنفيذ إجراء إشرافي على حسابك الخاص" }, { status: 400 });
  }

  const target = await loadTarget(id);
  if (!target) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });

  let status = target.status;
  let suspendedUntil: Date | null = target.suspendedUntil;
  if (action === "suspend") {
    status = "suspended";
    suspendedUntil = days ? new Date(Date.now() + days * 86_400_000) : new Date(Date.now() + 7 * 86_400_000);
    await revokeAllUserSessions(id);
  } else if (action === "ban") {
    status = "banned";
    suspendedUntil = null;
    await revokeAllUserSessions(id); // كل جلساته تموت فوراً
  } else if (action === "unban") {
    status = "active";
    suspendedUntil = null;
  } // warn: لا تغيير حالة — تحذير موثق فقط

  await db.user.update({ where: { id }, data: { status, suspendedUntil } });
  await db.moderationEvent.create({
    data: {
      targetUserId: id,
      actorId: current === "owner" ? null : current.user.id, // المالك بلا صف User — السياق في AuditLog
      action,
      reason: current === "owner" ? `${reason} — عبر بوابة المالك` : reason,
      evidenceRef: evidenceRef || null,
      expiresAt: action === "suspend" ? suspendedUntil : null,
    },
  });
  await writeAudit({
    req,
    actor: auditActor(current),
    action: "user-action",
    targetType: "user",
    targetId: id,
    meta: {
      event: action,
      reason,
      evidenceRef: evidenceRef || null,
      days: days ?? null,
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json({
    ok: true,
    action,
    status,
    note:
      action === "ban"
        ? "حُظر الحساب نهائياً وأُبطلت كل جلساته — صاحبه يرى إشعار الحظر عند محاولة الدخول وله مسار اعتذار علني"
        : action === "suspend"
          ? `عُلّق الحساب حتى ${suspendedUntil?.toISOString().slice(0, 10)} — صاحبه يدخل بوضع مقيد (قراءة واعتذار)`
          : action === "warn"
            ? "سُجّل تحذير موثق بحساب الهدف — بلا تغيير في حالته"
            : "رُفع الحظر — الحساب عاد نشطاً",
  });
}
