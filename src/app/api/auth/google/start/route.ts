import { NextRequest, NextResponse } from "next/server";
import { googleConfigured, googleAuthUrl, beginGoogleFlow, googlePublicOrigin, GOOGLE_STATE_COOKIE, GOOGLE_RETURN_COOKIE, GOOGLE_FLOW_TTL_SECONDS } from "@/lib/auth/google";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const origin = googlePublicOrigin(req.nextUrl.origin);
  const cfg = googleConfigured(origin);
  if (!cfg) return NextResponse.redirect(`${origin}/#auth?google=not-configured`, { headers: { "Cache-Control": "no-store" } });
  // The browser must reach the callback's canonical host before we create the
  // flow or set its host-only state cookie. Aliases cannot carry that cookie.
  const canonicalHost = new URL(origin).host.toLowerCase();
  // On Railway, NextRequest.nextUrl can describe the internal upstream address.
  // Check the externally forwarded host as well, but only accept an EXACT
  // match to the configured canonical host; never use the header as a redirect.
  const matchesCanonicalHost = [
    req.nextUrl.host,
    req.headers.get("host"),
    req.headers.get("x-forwarded-host"),
  ].some((host) => host?.toLowerCase() === canonicalHost);
  if (!matchesCanonicalHost) {
    const canonicalStart = new URL("/api/auth/google/start", origin);
    if (req.nextUrl.searchParams.get("intent") === "security") canonicalStart.searchParams.set("intent", "security");
    return NextResponse.redirect(canonicalStart, { headers: { "Cache-Control": "private, no-store" } });
  }
  const hash = await ipHash(clientIpFrom(req));
  const limit = await limitKeyedSharedStrict(`google-start:${hash ?? "unknown"}`, hash ? 10 : 100, 15 * 60_000);
  if (!limit.allowed || limit.unavailable) return NextResponse.redirect(`${origin}/#auth?google=rate-limited`, { headers: { "Cache-Control": "no-store" } });
  const { state, codeVerifier, nonce } = await beginGoogleFlow();
  const response = NextResponse.redirect(googleAuthUrl(cfg, state, codeVerifier, nonce));
  response.headers.set("Cache-Control", "private, no-store");
  response.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google", maxAge: GOOGLE_FLOW_TTL_SECONDS,
  });
  // Only an allowlisted in-app destination is remembered; no URL is accepted.
  const securityIntent = req.nextUrl.searchParams.get("intent") === "security";
  response.cookies.set(GOOGLE_RETURN_COOKIE, securityIntent ? "security" : "", {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google", maxAge: securityIntent ? GOOGLE_FLOW_TTL_SECONDS : 0,
  });
  return response;
}
