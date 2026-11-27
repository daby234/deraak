import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/**
 * «جلساتي» — الشفافية بيد المستخدم:
 * GET  — الجلسات النشطة (الحالية معلَّمة current) بلا أي رمز خام أو IP.
 * DELETE {id}      — إبطال جلسة بعينها (حتى الحالية = خروج).
 * POST   {action:"revoke-others"} — إبطال كل الجلسات الأخرى دفعة واحدة.
 * الإبطال خادمي حقيقي: الجلسة المُبطلة تُرفض فوراً في currentUser().
 */

const deleteSchema = z.object({ id: z.string().min(6).max(64) });
const postSchema = z.object({ action: z.enum(["revoke-others"]) });

export async function GET(req: NextRequest) {
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;
  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });

  const rows = await db.userSession.findMany({
    where: {
      userId: cs.user.id,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true },
  });

  return NextResponse.json({
    sessions: rows.map((s) => ({ ...s, current: s.id === cs.sessionId })),
  });
}

export async function DELETE(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "معرّف جلسة غير صالح" }, { status: 400 });

  const res = await db.userSession.updateMany({
    where: { id: parsed.data.id, userId: cs.user.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (res.count === 0) return NextResponse.json({ error: "لا جلسة نشطة بهذا المعرف" }, { status: 404 });
  return NextResponse.json({ revoked: res.count });
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "إجراء غير مدعوم" }, { status: 400 });

  const res = await db.userSession.updateMany({
    where: { userId: cs.user.id, id: { not: cs.sessionId }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return NextResponse.json({ revoked: res.count });
}
