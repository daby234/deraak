import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail, currentUser, setSessionCookie, createSessionForUser, revokeAllUserSessions } from "@/lib/auth/session";
import { readTotpChallenge } from "@/lib/auth/totp-service";
import { limitKeyedSharedStrict, recordAuthAttempt } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";
import { publicUser } from "@/lib/auth/identity";
import { PASSKEY_COOKIE, consumePasskeyFlow, enrollPasskey, authenticatePasskey } from "@/lib/auth/passkey";
import { clearPendingMfa } from "@/lib/auth/mfa-pending";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.object({
  kind: z.enum(["register", "authenticate"]),
  challengeToken: z.string().min(10).max(800).optional(),
  response: z.unknown(),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const blocked = await ipBanGuard(req);
  if (blocked) return blocked;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  const { kind, challengeToken, response } = parsed.data;
  const challenge = challengeToken ? await readTotpChallenge(challengeToken, kind === "register" ? "setup" : "verify") : null;
  const current = await currentUser(req);
  const userId = challenge?.uid ?? (kind === "register" && current?.mfaVerifiedAt ? current.user.id : null);
  if (!userId || (current && challenge && current.user.id !== challenge.uid)) {
    return NextResponse.json({ error: "انتهى إثبات الهوية — سجّل الدخول مرة أخرى" }, { status: 401 });
  }
  const ipH = await ipHash(clientIpFrom(req));
  const limit = await limitKeyedSharedStrict("passkey-verify:" + userId + ":" + (ipH ?? "unknown"), 8, 15 * 60_000);
  if (limit.unavailable) return NextResponse.json({ error: "خدمة الحماية غير متاحة مؤقتاً" }, { status: 503 });
  if (!limit.allowed) return NextResponse.json({ error: "محاولات كثيرة — حاول لاحقاً" }, { status: 429 });
  const cookie = req.cookies.get(PASSKEY_COOKIE)?.value ?? "";
  const flow = await consumePasskeyFlow(cookie, kind, userId);
  const fail = (status = 401) => NextResponse.json({ error: "تعذّر التحقق من مفتاح المرور — أعد المحاولة" }, { status, headers: { "Cache-Control": "private, no-store" } });
  if (!flow) return fail();
  try {
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "active") return fail(403);
    let backupCodes: string[] = [];
    if (kind === "register") {
      backupCodes = await enrollPasskey(userId, flow.challenge, response);
      await revokeAllUserSessions(userId);
    } else {
      await authenticatePasskey(userId, flow.challenge, response);
    }
    const ip = await ipHash(clientIpFrom(req));
    const token = await createSessionForUser(userId, ip, req.headers.get("user-agent"), { mfaVerified: true });
    await recordAuthAttempt({ req, kind: "login", identifier: user.username ?? user.id, success: true, userId });
    const res = clearPendingMfa(setSessionCookie(NextResponse.json({ user: publicUser(user), backupCodes }, {
      headers: { "Cache-Control": "private, no-store" },
    }), token));
    res.cookies.set(PASSKEY_COOKIE, "", {
      httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
      path: "/api/auth/passkey", maxAge: 0,
    });
    return res;
  } catch {
    return fail();
  }
}
