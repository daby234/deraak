import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth/session";
import { requiresAppSession } from "@/lib/auth/mandatory-routes";

/**
 * DERAAK's server-side mandatory authentication boundary. A spoofed cookie
 * string is never sufficient: currentUser checks the DB token, expiry,
 * revocation, account ban status and second-factor requirement on every hit.
 */
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (!requiresAppSession(pathname, request.method)) return NextResponse.next();

  try {
    if (await currentUser(request)) return NextResponse.next();
  } catch {
    // Never degrade to anonymous access if the session store is unavailable.
    return NextResponse.json({ error: "تعذر التحقق من الجلسة حالياً" }, {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "سجّل الدخول أولاً لاستخدام خدمات درعك" }, {
      status: 401,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  return NextResponse.redirect(new URL("/", request.url), 307);
}

export const config = {
  matcher: "/:path*",
};
