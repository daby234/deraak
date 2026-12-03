import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { readTotpChallenge } from "@/lib/auth/totp-service";
import { verifyPassword } from "@/lib/auth/password";
import { hasFreshGooglePrimaryProof } from "@/lib/auth/primary-auth";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { beginPasskeyFlow, PASSKEY_COOKIE, PASSKEY_FLOW_TTL_SECONDS } from "@/lib/auth/passkey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.object({
  kind: z.enum(["register", "authenticate"]),
  challengeToken: z.string().min(10).max(800).optional(),
  password: z.string().max(512).optional(),
});

/** A passkey never grants privileges without verified primary authentication. */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const blocked = await ipBanGuard(req);
  if (blocked) return blocked;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  const { kind, challengeToken, password } = parsed.data;
  const challenge = challengeToken ? await readTotpChallenge(challengeToken, kind === "register" ? "setup" : "verify") : null;
  const existing = await currentUser(req);
  // Registration during initial MFA enrollment has a signed primary-auth challenge.
  // Later registration requires a full current session with verified MFA.
  const userId = challenge?.uid ?? (kind === "register" && existing?.mfaVerifiedAt ? existing.user.id : null);
  if (!userId || (existing && challenge && existing.user.id !== challenge.uid)) {
    return NextResponse.json({ error: "سجّل الدخول من جديد أولاً" }, { status: 401 });
  }
  const ipH = await ipHash(clientIpFrom(req));
  const limit = await limitKeyedSharedStrict("passkey-options:" + userId + ":" + (ipH ?? "unknown"), 8, 15 * 60_000);
  if (limit.unavailable) return NextResponse.json({ error: "خدمة الحماية غير متاحة مؤقتاً" }, { status: 503 });
  if (!limit.allowed) return NextResponse.json({ error: "محاولات كثيرة — حاول لاحقاً" }, { status: 429 });
  // Adding a new second factor is a sensitive security change.
  // A logged-in session, even one with a previously verified MFA factor,
  // is not enough by itself to register a new authenticator.
  if (kind === "register" && !challenge) {
    if (!existing?.mfaVerifiedAt || existing.user.id !== userId) {
      return NextResponse.json({ error: "يجب تأكيد هويتك أولاً" }, { status: 401 });
    }
    if (existing.user.passwordHash) {
      if (!password || !await verifyPassword(password, existing.user.passwordHash)) {
        return NextResponse.json({ error: "أدخل كلمة المرور الحالية لتفعيل مفتاح المرور" }, { status: 401 });
      }
    } else if (!await hasFreshGooglePrimaryProof(req, existing)) {
      return NextResponse.json({ error: "سجّل الدخول باستخدام Google من جديد لتأكيد هويتك" }, { status: 401 });
    }
  }
  try {
    const { token, options } = await beginPasskeyFlow(userId, kind);
    const res = NextResponse.json({ options }, { headers: { "Cache-Control": "private, no-store" } });
    res.cookies.set(PASSKEY_COOKIE, token, {
      httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
      path: "/api/auth/passkey", maxAge: PASSKEY_FLOW_TTL_SECONDS,
    });
    return res;
  } catch {
    return NextResponse.json({ error: "تعذر بدء مصادقة البصمة — تحقق من حسابك" }, { status: 409 });
  }
}
