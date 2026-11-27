import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { forbidden } from "@/lib/auth/identity";

import { supervisorOrOwner } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * سجل التدقيق — عرض للمراجعة الإشرافية (moderator وأعلى):
 * كل حدث بفاعله ودوره وقت الإجراء وIP مقنّع — لا IP خام ولا فك تشفير هنا.
 */
export async function GET(req: NextRequest) {
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const limit = Math.min(200, Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50);
  const action = req.nextUrl.searchParams.get("action") ?? undefined;

  const events = await db.auditLog.findMany({
    where: action ? { action } : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  // AuditLog يخزن actorId نصاً (لا علاقة) — نسترد الأسماء بطلبات منفصلة
  const actorIds = [...new Set(events.map((e) => e.actorId).filter(Boolean))] as string[];
  const actors = await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, username: true, role: true } });
  const actorById = new Map(actors.map((a) => [a.id, a]));

  return NextResponse.json({
    events: events.map((e) => {
      const actor = e.actorId ? actorById.get(e.actorId) : null;
      return {
        id: e.id,
        action: e.action,
        actorUsername: actor?.username ?? null,
        actorRole: e.actorRole ?? actor?.role ?? null,
        targetType: e.targetType,
        targetId: e.targetId,
        meta: JSON.parse(e.metaJson || "{}"),
        ipPrefix: e.ipHash ? e.ipHash.slice(0, 8) : null,
        createdAt: e.createdAt.toISOString(),
      };
    }),
  });
}
