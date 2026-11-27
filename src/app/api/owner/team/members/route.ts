import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom } from "@/lib/auth/ip";
import { ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { ownerOnly, TEAM_RATE_LIMITS, lastActivityFromSessions, TEAM_ROLES, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/team/members — قائمة الفريق للمالك حصراً (v3.4.1).
 * - mode=team (الافتراضي): أعضاء الفريق الإشرافي الحاليون (admin/moderator)
 *   مع الدور والحالة و2FA وتاريخ التعيين وآخر نشاط + الدعوات المعلقة.
 * - mode=candidates: بحث مستخدمي الدور «user» للترقية (q إلزامي ≥ 2 محرفاً)
 *   — لا يُعيد إلا الحقول الآمنة.
 * - كل الحقول عرضية فقط: لا كلمات مرور ولا أسرار TOTP ولا رموز استرداد.
 */

const querySchema = z.object({
  mode: z.enum(["team", "candidates"]).default("team"),
  q: z.string().trim().max(64).default(""),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
  roleFilter: z.enum(["all", "admin", "moderator"]).default("all"),
  statusFilter: z.enum(["all", "active", "suspended", "banned"]).default("all"),
});

export async function GET(req: NextRequest) {
  const owner = await ownerOnly(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — جلسة المالك مطلوبة" }, { status: 401 }));
  }
  // GET لا يغيّر حالة — لكن حماية CSRF تُطبَّق لو وصل Origin تالفاً صراحةً
  if (req.headers.get("origin") && !sameOriginOk(req)) return csrfFail();

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const lim = await limitKeyedSharedStrict(`team-members:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.membersRead.max, TEAM_RATE_LIMITS.membersRead.windowMs);
  const limBlock = teamRateBlock("طلبات كثيرة — انتظر قليلاً ثم أعد المحاولة", lim);
  if (limBlock) return noStore(limBlock);

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: "معاملات غير صالحة" }, { status: 400 }));
  }
  const { mode, q, page, pageSize, roleFilter, statusFilter } = parsed.data;

  if (mode === "candidates") {
    if (q.length < 2) {
      return noStore(NextResponse.json({ error: "اكتب حرفين على الأقل للبحث" }, { status: 400 }));
    }
    const like = q.toLowerCase();
    const candidates = await db.user.findMany({
      where: {
        role: "user",
        OR: [
          { username: { contains: like } },
          { name: { contains: like } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, name: true, username: true, status: true, createdAt: true },
    });
    return noStore(
      NextResponse.json({
        candidates: candidates.map((c) => ({
          id: c.id,
          name: c.name,
          username: c.username,
          status: c.status,
          memberSince: c.createdAt.toISOString(),
        })),
      })
    );
  }

  // mode=team — الأعضاء الحاليون + الدعوات المعلقة
  const where = {
    role: roleFilter === "all" ? { in: [...TEAM_ROLES] } : roleFilter,
    ...(statusFilter === "all" ? {} : { status: statusFilter }),
    ...(q
      ? { OR: [{ username: { contains: q.toLowerCase() } }, { name: { contains: q } }] }
      : {}),
  };
  const total = await db.user.count({ where });
  const members = await db.user.findMany({
    where,
    orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      name: true,
      username: true,
      role: true,
      status: true,
      promotedAt: true,
      totpEnabledAt: true,
      createdAt: true,
      sessions: {
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        orderBy: { lastSeenAt: "desc" },
        take: 1,
        select: { lastSeenAt: true },
      },
    },
  });

  const pendingInvites = await db.teamInvite.findMany({
    where: { status: "pending", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      role: true,
      targetUsername: true,
      note: true,
      createdAt: true,
      expiresAt: true,
    },
  });
  // الدعوات المنتهية تُرشَّح بـ expiresAt صراحةً — والتعليم الخامل يجري في مسارات القبول

  return noStore(
    NextResponse.json({
      total,
      page,
      pages: Math.max(1, Math.ceil(total / pageSize)),
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        username: m.username,
        role: m.role,
        status: m.status,
        promotedAt: m.promotedAt?.toISOString() ?? null,
        totpEnabled: !!m.totpEnabledAt,
        lastActivity: lastActivityFromSessions(m.sessions),
        memberSince: m.createdAt.toISOString(),
      })),
      invites: pendingInvites.map((i) => ({
        id: i.id,
        role: i.role,
        targetUsername: i.targetUsername,
        note: i.note,
        createdAt: i.createdAt.toISOString(),
        expiresAt: i.expiresAt.toISOString(),
      })),
    })
  );
}
