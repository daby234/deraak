import { NextRequest, NextResponse } from "next/server";
import { googleConfigured, exchangeGoogleCode, googlePublicOrigin, matchesGoogleState, GOOGLE_STATE_COOKIE, GOOGLE_RETURN_COOKIE } from "@/lib/auth/google";
import { resolveGoogleUser } from "@/lib/auth/google-identity";
import { createSessionForUser, setSessionCookie, clearSessionCookie } from "@/lib/auth/session";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";
import { mfaRequirement } from "@/lib/auth/mfa-policy";
import { issueTotpChallenge } from "@/lib/auth/totp-service";
import { setPendingMfa } from "@/lib/auth/mfa-pending";
import { setGooglePrimaryProof } from "@/lib/auth/primary-auth";

export const runtime = "nodejs";

function finish(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.cookies.set(GOOGLE_STATE_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/google", maxAge: 0 });
  res.cookies.set(GOOGLE_RETURN_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/google", maxAge: 0 });
  return res;
}

function fail(origin: string, code: string): NextResponse {
  return finish(NextResponse.redirect(`${origin}/#auth?google=${encodeURIComponent(code)}`));
}

export async function GET(req: NextRequest) {
  const origin = googlePublicOrigin(req.nextUrl.origin);
  const cfg = googleConfigured(origin);
  if (!cfg) return fail(origin, "not-configured");
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const browserState = req.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? "";
  if (!matchesGoogleState(state, browserState)) return fail(origin, "invalid-state");
  if (req.nextUrl.searchParams.has("error") || !code || code.length > 4096) return fail(origin, "user-cancel");
  const ipH = await ipHash(clientIpFrom(req));
  const limit = await limitKeyedSharedStrict(`google-cb:${ipH ?? "unknown"}`, ipH ? 10 : 100, 3_600_000);
  if (!limit.allowed || limit.unavailable) return fail(origin, "rate-limited");
  const result = await exchangeGoogleCode(cfg, code, state);
  if (!result.ok) {
    await writeAudit({ req, action: "auth-event", targetType: "session", meta: { event: "google-callback-failed", reason: result.reason } });
    return fail(origin, result.reason);
  }
  try {
    const { user, separateAccount } = await resolveGoogleUser(result.profile);
    if (user.status === "banned") return fail(origin, "banned");
    const mfa = mfaRequirement(user);
    if (mfa) {
      const challenge = await issueTotpChallenge(user.id, mfa);
      return finish(clearSessionCookie(setPendingMfa(NextResponse.redirect(`${origin}/#auth?mfa=1`), challenge)));
    }
    const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"));
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "google-login" } });
    const destination = req.cookies.get(GOOGLE_RETURN_COOKIE)?.value === "security" && !separateAccount ? "#settings" : `#auth${separateAccount ? "?google=separate-account" : ""}`;
    const response = setSessionCookie(NextResponse.redirect(`${origin}/${destination}`), token);
    return finish(await setGooglePrimaryProof(response, user, token));
  } catch {
    return fail(origin, "temporarily-unavailable");
  }
}
