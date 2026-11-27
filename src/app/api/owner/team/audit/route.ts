import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { ownerOnly, TEAM_RATE_LIMITS, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/team/audit — سجل تغييرات الفريق (v3.4.1) — المالك حصراً.
 * يقرأ AuditLog حيث action يبدأ بـ «team-» — كل إجراءات إدارة الفريق موثقة
 * بفاعلها (via owner-session) والمستهدف والنتيجة. meta آمنة بالتصميم: لا
 * كلمات ولا رموز دعوات خام ولا مفاتيح جلسات — والسجل للقراءة فقط.
 */

const querySchema = z.object({
  limit: z.coerce.number().int().min(5).max(50).default(30),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.string().trim().max(40).optional(),
});

export async function GET(req: NextRequest) {
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }
  if (req.headers.get("origin") && !sameOriginOk(req)) return csrfFail();

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-audit:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.auditRead.max, TEAM_RATE_LIMITS.auditRead.windowMs);
  const limBlock = teamRateBlock("طلبات كثيرة — انتظر قليلاً", lim);
  if (limBlock) return noStore(limBlock);

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: "معاملات غير صالحة" }, { status: 400 }));
  }
  const { limit, offset, action } = parsed.data;
  const where = {
    action: action ? { startsWith: `team-${action}` } : { startsWith: "team-" },
  };
  const total = await db.auditLog.count({ where });
  const events = await db.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    skip: offset,
    select: { id: true, action: true, targetType: true, targetId: true, metaJson: true, createdAt: true },
  });

  const nextOffset = offset + limit < total ? offset + limit : null;
  return noStore(
    NextResponse.json({
      total,
      nextOffset,
      events: events.map((e) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(e.metaJson) as Record<string, unknown>;
        } catch {
          /* meta تالفة نادرة — تعرض فارغة */
        }
        return {
          id: e.id,
          action: e.action,
          targetType: e.targetType,
          targetId: e.targetId,
          meta,
          createdAt: e.createdAt.toISOString(),
        };
      }),
    })
  );
}
