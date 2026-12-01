import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser, revokeSessionByToken, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/identity";
import { createHash } from "node:crypto";

export const runtime = "nodejs";

/**
 * الجلسة الحالية:
 * GET    → المستخدم من كوكي HttpOnly، أو 401 لزائر — تُستدعى عند كل إقلاع للتطبيق.
 * DELETE → تسجيل خروج التوافق: يبطل رمز x-session-token القديم (ما قبل v3.3)
 *          إن أرسله عميل قديم، ويبطل كوكي الجلسة إن وُجد — هجرة نظيفة بلا جلسات يتيمة.
 */

export async function GET(req: NextRequest) {
  const current = await currentUser(req);
  if (!current) {
    return NextResponse.json({ error: "لا جلسة نشطة" }, { status: 401 });
  }
  return NextResponse.json({ user: publicUser(current.user) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const legacy = req.headers.get("x-session-token") ?? "";
  if (legacy) {
    const legacyHash = createHash("sha256").update(legacy).digest("hex");
    await db.userSession.updateMany({ where: { tokenHash: legacyHash, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  const token = req.cookies.get("deraak_session")?.value ?? "";
  if (token) await revokeSessionByToken(token);
  const res = NextResponse.json({ ok: true });
  res.cookies.set("deraak_session", "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
