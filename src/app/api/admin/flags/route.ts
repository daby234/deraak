import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { forbidden } from "@/lib/auth/identity";
import { writeAudit } from "@/lib/auth/audit";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * أعلام الإساءة — قائمة مراجعة بشرية حصراً:
 * - GET (moderator/admin): الأعلام المعلّقة بإشاراتها المتزامنة كاملة.
 * - POST قرار المراجعة: dismissed (بريء/إشارة ضعيفة) أو actioned (اتُخذ
 *   إجراء موثق منفصل عبر /api/admin/users/[id]) — بلا أي عقوبة آلية،
 *   والبلاغ غير المثبت ليس بلاغاً كاذباً تلقائياً.
 */
export async function GET(req: NextRequest) {
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const flags = await db.abuseFlag.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  // subjectUserId نص فقط (بلا علاقة في المخطط) — نسترد المستخدمين بطلبات منفصلة
  const subjectIds = [...new Set(flags.map((f) => f.subjectUserId).filter(Boolean))] as string[];
  const subjects = await db.user.findMany({ where: { id: { in: subjectIds } }, select: { id: true, username: true, name: true, status: true } });
  const subjectById = new Map(subjects.map((s) => [s.id, s]));

  return NextResponse.json({
    flags: flags.map((f) => {
      const subject = f.subjectUserId ? subjectById.get(f.subjectUserId) : null;
      return {
        id: f.id,
        kind: f.kind,
        status: f.status,
        signals: JSON.parse(f.signalsJson || "{}"),
        subjectUsername: subject?.username ?? null,
        subjectStatus: subject?.status ?? null,
        ipPrefix: f.ipHash ? f.ipHash.slice(0, 8) : null,
        reviewedAt: f.reviewedAt?.toISOString() ?? null,
        reviewNotes: f.reviewNotes,
        createdAt: f.createdAt.toISOString(),
      };
    }),
  });
}

const decideSchema = z.object({
  flagId: z.string().min(1),
  decision: z.enum(["dismissed", "actioned"]),
  notes: z.string().trim().min(5, "ملاحظات المراجعة إلزامية — توثّق أساس القرار البشري").max(1000),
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

  const flag = await db.abuseFlag.findUnique({ where: { id: parsed.data.flagId } });
  if (!flag) return NextResponse.json({ error: "العلم غير موجود" }, { status: 404 });

  await db.abuseFlag.update({
    where: { id: flag.id },
    data: {
      status: parsed.data.decision,
      reviewedById: current === "owner" ? null : current.user.id, // المالك بلا صف User — سياق القرار في AuditLog
      reviewedAt: new Date(),
      reviewNotes: parsed.data.notes,
    },
  });
  await writeAudit({
    req,
    actor: auditActor(current),
    action: "flag-decide",
    targetType: "flag",
    targetId: flag.id,
    meta: {
      decision: parsed.data.decision,
      notes: parsed.data.notes,
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json({
    ok: true,
    note:
      parsed.data.decision === "dismissed"
        ? "أُغلق العلم كإشارة ضعيفة أو غير مُثبتة — لم يُتخذ أي إجراء على صاحبه"
        : "سُجّل العلم كإجراء مُتَّخذ — الإجراء نفسه (تحذير/تعليق/حظر) يُنفَّذ ويوثَّق عبر واجهة المستخدمين منفصلة بقرار بشري",
  });
}
