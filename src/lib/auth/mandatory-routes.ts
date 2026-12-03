/**
 * Only authentication/bootstrap operations are public. All actual DERAAK
 * features, including incident submission and report tracking, need a real
 * authenticated session. Owner routes have their *own* server-side login.
 */
const PUBLIC_API_METHODS: Readonly<Record<string, readonly string[]>> = {
  "/api/auth/login": ["POST"],
  "/api/auth/register": ["POST"],
  "/api/auth/session": ["GET", "DELETE"],
  "/api/auth/logout": ["POST"],
  "/api/auth/capabilities": ["GET"],
  "/api/auth/password": ["POST"],
  "/api/auth/google/start": ["GET"],
  "/api/auth/google/callback": ["GET"],
  "/api/auth/2fa/pending": ["POST"],
  "/api/auth/2fa/setup": ["POST"],
  "/api/auth/2fa/verify": ["POST"],
  "/api/auth/2fa/confirm": ["POST"],
  "/api/auth/passkey/options": ["POST"],
  "/api/auth/passkey/complete": ["POST"],
  "/api/health": ["GET", "HEAD"],
  "/api/ping": ["GET", "HEAD"],
  "/api/version": ["GET", "HEAD"],
  // Appeal is account recovery for a banned user, not access to the platform.
  "/api/appeals": ["POST"],
};

export function requiresAppSession(path: string, method: string): boolean {
  const pathname = path !== "/" ? path.replace(/\/+$/, "") : path;
  const verb = method.toUpperCase();

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    // The separate owner console already requires server-side owner credentials.
    if (pathname === "/api/owner" || pathname.startsWith("/api/owner/")) return false;
    return !(PUBLIC_API_METHODS[pathname]?.includes(verb) ?? false);
  }

  // Authentication UI is rendered on / with no session. Other pages need one.
  if (pathname === "/" || pathname === "/owner" || pathname === "/about" || pathname === "/privacy") {
    return verb !== "GET" && verb !== "HEAD";
  }

  if (pathname.startsWith("/_next/") || pathname.startsWith("/icons/") ||
      pathname.startsWith("/.well-known/")) return false;
  if (/\.(?:css|js|mjs|map|ico|png|jpe?g|webp|gif|svg|avif|woff2?|ttf|otf|txt|xml|webmanifest)$/i.test(pathname)) {
    return false;
  }
  if (["/sw.js", "/manifest.json", "/robots.txt", "/sitemap.xml"].includes(pathname)) return false;

  return true;
}
