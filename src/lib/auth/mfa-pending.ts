import { NextResponse } from "next/server";
import { CHALLENGE_TTL_SEC } from "@/lib/auth/totp-service";

export const MFA_PENDING_COOKIE = "deraak_mfa_pending";
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/auth/2fa" };

export function setPendingMfa(res: NextResponse, token: string): NextResponse {
  res.headers.set("Cache-Control", "private, no-store");
  res.cookies.set(MFA_PENDING_COOKIE, token, { ...cookieOptions, maxAge: CHALLENGE_TTL_SEC });
  return res;
}

export function clearPendingMfa(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "private, no-store");
  res.cookies.set(MFA_PENDING_COOKIE, "", { ...cookieOptions, maxAge: 0 });
  return res;
}
