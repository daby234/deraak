import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSecret } from "@/lib/auth/ip";
import { credentialRevision } from "@/lib/auth/totp-service";
import { hashSessionToken, SESSION_COOKIE, type CurrentSession } from "@/lib/auth/session";

export const GOOGLE_PRIMARY_COOKIE = "deraak_google_primary";
export const PRIMARY_AUTH_TTL_SECONDS = 5 * 60;
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/auth" };

/** Only a completed server-verified Google callback may mint this proof. A newly
 * created or renewed session alone is not proof of a fresh provider login. */
export async function setGooglePrimaryProof(
  response: NextResponse,
  user: { id: string; passwordHash: string | null; totpEnabledAt: Date | null },
  sessionToken: string,
): Promise<NextResponse> {
  const payload = Buffer.from(JSON.stringify({
    uid: user.id, session: hashSessionToken(sessionToken), rev: credentialRevision(user),
    exp: Math.floor(Date.now() / 1000) + PRIMARY_AUTH_TTL_SECONDS,
  })).toString("base64url");
  const key = await getSecret("google-primary-proof-key", "GOOGLE_PRIMARY_PROOF_SECRET", 32);
  const signature = createHmac("sha256", key).update(payload).digest("base64url");
  response.cookies.set(GOOGLE_PRIMARY_COOKIE, `${payload}.${signature}`, { ...cookieOptions, maxAge: PRIMARY_AUTH_TTL_SECONDS });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function hasFreshGooglePrimaryProof(req: NextRequest, current: CurrentSession): Promise<boolean> {
  const token = req.cookies.get(GOOGLE_PRIMARY_COOKIE)?.value ?? "";
  const sessionToken = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (!token || token.length > 1000 || !sessionToken) return false;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const key = await getSecret("google-primary-proof-key", "GOOGLE_PRIMARY_PROOF_SECRET", 32);
  const expected = Buffer.from(createHmac("sha256", key).update(payload).digest("base64url"));
  const actual = Buffer.from(token.slice(dot + 1));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  let claim: { uid?: unknown; session?: unknown; rev?: unknown; exp?: unknown };
  try { claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return false; }
  return typeof claim.exp === "number" && Number.isFinite(claim.exp) &&
    claim.exp > Math.floor(Date.now() / 1000) &&
    claim.uid === current.user.id && claim.session === hashSessionToken(sessionToken) &&
    claim.rev === credentialRevision(current.user);
}
