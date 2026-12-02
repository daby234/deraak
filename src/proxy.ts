import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/session";
import { requiresUserSession } from "@/lib/auth/required-login";

/**
 * Next.js 16 Node.js proxy. This is the security boundary, not the visual
 * sign-in screen: direct requests to AI, scans, reports and other user APIs
 * must also have a valid, unexpired, unrevoked session cookie.
 */
export async function proxy(req: NextRequest) {
  if (!requiresUserSession(req.nextUrl.pathname, req.method)) {
    return NextResponse.next();
  }
  try {
    const session = await currentUser(req);
    if (!session) {
      return NextResponse.json(
        { error: "يلزم تسجيل الدخول لاستخدام درعك", needsAuth: true },
        { status: 401, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return NextResponse.next();
  } catch (error) {
    console.error("[auth-proxy] Cannot verify session:", error);
    return NextResponse.json(
      { error: "تعذر التحقق من الجلسة حالياً", needsAuth: true },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export const config = {
  matcher: ["/api/:path*"],
};
