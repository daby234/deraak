/**
 * Public entrypoints required for signing in, password recovery, appeal and
 * independent owner/authority administration.
 * All other DERAAK APIs require a live user session.
 */
export function requiresUserSession(pathname: string, method = "GET"): boolean {
  if (!pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/api/auth/")) return false; // Each auth handler owns its own checks.
  if (pathname.startsWith("/api/owner/") || pathname.startsWith("/api/authority/")) return false;
  if (pathname === "/api/health" || pathname === "/api/ping" || pathname === "/api/version") return false;
  if (pathname === "/api/appeals" && method.toUpperCase() === "POST") return false; // Banned users need appeals.
  if (pathname === "/api/team/invite" && method.toUpperCase() === "GET") return false; // Token-only preview.
  return true;
}
