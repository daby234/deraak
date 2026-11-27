import { NextRequest, NextResponse } from "next/server";
import { currentUser, revokeSessionByToken, clearSessionCookie, sameOriginOk, csrfFail } from "@/lib/auth/session";

export const runtime = "nodejs";

/** تسجيل الخروج — إبطال الجلسة على الخادم ثم حذف الكوكي. الاثنان معاً وليس أحدهما */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const token = req.cookies.get("deraak_session")?.value ?? "";
  if (token) await revokeSessionByToken(token);
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
