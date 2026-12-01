import { NextRequest, NextResponse } from "next/server";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { readTotpChallenge } from "@/lib/auth/totp-service";
import { MFA_PENDING_COOKIE, clearPendingMfa } from "@/lib/auth/mfa-pending";
import { db } from "@/lib/db";
import { publicUser } from "@/lib/auth/identity";

export const runtime = "nodejs";

/** Resume browser-bound Google MFA without putting the challenge in a URL. */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const token = req.cookies.get(MFA_PENDING_COOKIE)?.value ?? "";
  for (const kind of ["verify", "setup"] as const) {
    const challenge = await readTotpChallenge(token, kind);
    if (!challenge) continue;
    const user = await db.user.findUnique({ where: { id: challenge.uid } });
    if (!user || user.status === "banned") break;
    return NextResponse.json(kind === "verify"
      ? { needs2fa: true, challengeToken: token, user: publicUser(user) }
      : { needsTotpSetup: true, setupToken: token, user: publicUser(user) },
    { headers: { "Cache-Control": "private, no-store" } });
  }
  return clearPendingMfa(NextResponse.json({ error: "انتهت خطوة التحقق — ابدأ تسجيل الدخول من جديد" }, { status: 401 }));
}
