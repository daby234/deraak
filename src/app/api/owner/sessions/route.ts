import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { ownerFromRequest, ownerAudit } from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * إدارة جلسات المالك — v3.4.0 (لوحة المالك، للمالك حصراً):
 * GET  → قائمة جلسات المالك (نشطة/ملغاة/منتهية) بلا أي رمز خام — بصمة IP
 *        مقنّعة (بادئة hash) ومتصفح مختصر فقط.
 * POST → إبطال صريح: {sessionId} لجلسة واحدة من جلسات هذا الحساب، أو
 *        {others:true} لإبطال كل الجلسات النشطة عدا الحالية (الخروج من
 *        بقية الأجهزة). الإبطال خادمي وموثق في OwnerAuditLog بلا أسرار.
 */

export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — الدخول عبر بوابة المالك أولاً" }, { status: 401 }));
  }
  const sessions = await db.ownerSession.findMany({
    where: { ownerId: owner.accountId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const now = Date.now();
  return noStore(
    NextResponse.json({
      ok: true,
      currentSessionId: owner.sessionId,
      sessions: sessions.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        revokedAt: s.revokedAt?.toISOString() ?? null,
        expired: s.expiresAt.getTime() <= now,
        userAgent: s.userAgent ? s.userAgent.slice(0, 90) : null,
        ipPrefix: s.ipHash ? s.ipHash.slice(0, 8) : null,
      })),
    })
  );
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — الدخول عبر بوابة المالك أولاً" }, { status: 401 }));
  }

  let body: { sessionId?: unknown; others?: unknown };
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }

  if (body.others === true) {
    const result = await db.ownerSession.updateMany({
      where: { ownerId: owner.accountId, id: { not: owner.sessionId }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await ownerAudit({ req, action: "owner-session-revoke", meta: { mode: "others", revoked: result.count } });
    return noStore(NextResponse.json({ ok: true, revoked: result.count, message: `أُبطلت ${result.count} جلسة أخرى — بقيت جلستك الحالية` }));
  }

  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!sessionId) return noStore(NextResponse.json({ error: "معرّف الجلسة مطلوب" }, { status: 400 }));
  if (sessionId === owner.sessionId) {
    // إبطال الجلسة الحالية عبر هذا المسار = خروج — التخزين الخام للرمز عندنا
    // غير متاح هنا، فنوجّه لمسار الخروج المخصص الذي يقرأ الكوكي.
    return noStore(
      NextResponse.json({ error: "هذه جلستك الحالية — استخدم زر «خروج» لإبطالها" }, { status: 400 })
    );
  }
  const session = await db.ownerSession.findFirst({ where: { id: sessionId, ownerId: owner.accountId } });
  if (!session) return noStore(NextResponse.json({ error: "لا جلسة بهذا المعرّف في حسابك" }, { status: 404 }));
  const result = await db.ownerSession.updateMany({
    where: { id: session.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await ownerAudit({ req, action: "owner-session-revoke", meta: { mode: "single", revoked: result.count } });
  return noStore(
    NextResponse.json({
      ok: true,
      revoked: result.count,
      message: result.count > 0 ? "أُبطلت الجلسة خادمياً" : "الجلسة ملغاة أصلاً",
    })
  );
}
