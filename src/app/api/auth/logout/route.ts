import { NextRequest, NextResponse } from "next/server";
import { revokeSessionByToken, clearSessionCookie, sameOriginOk, csrfFail } from "@/lib/auth/session";

export const runtime = "nodejs";

/** تسجيل الخروج — إبطال الجلسة على الخادم ثم حذف الكوكي. الاثنان معاً وليس أحدهما */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const token = req.cookies.get("deraak_session")?.value ?? "";
  try { if (token) await revokeSessionByToken(token); }
  catch { return NextResponse.json({ error: "تعذر إبطال الجلسة الآن — أعد المحاولة" }, { status: 503 }); }
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
