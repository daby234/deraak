import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail, revokeAllUserSessions } from "@/lib/auth/session";
import { isAdmin, forbidden } from "@/lib/auth/identity";
import { writeAudit } from "@/lib/auth/audit";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * قرارات الاعتذارات — مراجعة بشرية بقرار معلل:
 * - GET (moderator/admin): الاعتذارات المفتوحة (بالهوية + آخر إجراء على صاحبها).
 * - POST القرار: approved → رفع الحظر/التعليق (admin) واستعادة النشاط،
 *   rejected → بقاء الحالة مع بيان السبب. الحظر الدائم يرفعه admin حصراً.
 * كل قرار يُسجل ModerationEvent (إن أعاد النشاط) + AuditLog دائماً.
 */
export async function GET(req: NextRequest) {
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const appeals = await db.appeal.findMany({
    where: { status: "open" },
    orderBy: { createdAt: "asc" },
    take: 100,
    include: {
      user: { select: { username: true, name: true, status: true } },
    },
  });

  // v3.5.1 — استعلام واحد مجمّع بدل استعلام لكل اعتراض (N+1 مُقاس):
  // آخر حدث إشرافي لكل مستخدم معنّى يُجلب دفعة واحدة ثم يُطابق في الذاكرة —
  // نفس النتائج والترتيب والدلالة حرفياً.
  const appealUserIds = [...new Set(appeals.map((a) => a.userId ?? "").filter(Boolean))];
  const lastByUser = new Map<string, { action: string; reason: string | null; createdAt: Date }>();
  if (appealUserIds.length > 0) {
    const events = await db.moderationEvent.findMany({
      where: { targetUserId: { in: appealUserIds } },
      orderBy: { createdAt: "desc" },
      select: { targetUserId: true, action: true, reason: true, createdAt: true },
      take: 500,
    });
    for (const e of events) {
      if (!lastByUser.has(e.targetUserId)) {
        lastByUser.set(e.targetUserId, { action: e.action, reason: e.reason, createdAt: e.createdAt });
      }
    }
  }
  const withLastAction = appeals.map((a) => {
    const last = lastByUser.get(a.userId ?? "") ?? null;
    return {
      id: a.id,
      username: a.user?.username ?? a.username,
      userStatus: a.user?.status ?? "banned(غير مسجل)",
      message: a.message,
      contact: a.contact,
      lastAction: last ?? null,
      createdAt: a.createdAt.toISOString(),
    };
  });

  return NextResponse.json({ appeals: withLastAction });
}

const decideSchema = z.object({
  appealId: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
  decisionReason: z.string().trim().min(10, "قرار الاعتذار معلل — 10 محارف على الأقل").max(1000),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = decideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }

  const appeal = await db.appeal.findUnique({ where: { id: parsed.data.appealId }, include: { user: true } });
  if (!appeal) return NextResponse.json({ error: "الاعتذار غير موجود" }, { status: 404 });
  if (appeal.status !== "open") {
    return NextResponse.json({ error: "هذا الاعتذار مُقرَّر من قبل — لا إعادة قرار على نفس الاعتذار" }, { status: 409 });
  }

  await db.appeal.update({
    where: { id: appeal.id },
    data: {
      status: parsed.data.decision,
      decidedById: current === "owner" ? null : current.user.id, // المالك بلا صف User — سياق القرار في AuditLog
      decisionReason: parsed.data.decisionReason,
      decidedAt: new Date(),
    },
  });

  // القبول يعيد النشاط — للاعتذارات الحسابية المسجلة (رفع الحظر الدائم admin حصراً)
  if (parsed.data.decision === "approved" && appeal.userId) {
    if (appeal.user?.status === "banned" && current !== "owner" && !isAdmin(current.user)) {
      return NextResponse.json({ error: "رفع حظر دائم يتطلب دور admin — سُجّل القرار وسيُطبَّق من مشرف admin" }, { status: 403 });
    }
    await db.user.update({ where: { id: appeal.userId }, data: { status: "active", suspendedUntil: null } });
    await db.moderationEvent.create({
      data: {
        targetUserId: appeal.userId,
        actorId: current === "owner" ? null : current.user.id,
        action: "unban",
        reason: `قبول اعتذار (${appeal.id}): ${parsed.data.decisionReason}${current === "owner" ? " — عبر بوابة المالك" : ""}`,
      },
    });
    await revokeAllUserSessions(appeal.userId);
  }

  await writeAudit({
    req,
    actor: auditActor(current),
    action: "appeal-decide",
    targetType: "appeal",
    targetId: appeal.id,
    meta: {
      decision: parsed.data.decision,
      reason: parsed.data.decisionReason,
      targetUserId: appeal.userId ?? null,
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json({
    ok: true,
    decision: parsed.data.decision,
    note:
      parsed.data.decision === "approved"
        ? appeal.userId
          ? "قُبل الاعتذار وعاد الحساب نشطاً — سيرى صاحبه القرار المعلل عند دخوله"
          : "قُبل الاعتذار العلني — إن لم يكن مرتبطاً بحساب مسجل فليراجع صاحبه مسار الدخول بعد رفع الحظر يدوياً من لوحة المستخدمين"
        : "رُفض الاعتذار — بقي الحساب على حالته وسيطّلع صاحبه المسجل على سبب الرفض",
  });
}
