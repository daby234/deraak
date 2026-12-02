import type { NextRequest } from "next/server";
import { clientIpFrom, encryptIp, ipHash, maskIp, validIpOrNull } from "@/lib/auth/ip";

/** Sensitive incident-report IP retention (30 days).
 *  Plaintext is never persisted and old reports are never backfilled.
 */
export const REPORT_IP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Railway's public HTTP edge replaces X-Real-IP. This source is trusted only
 * with explicit deployment configuration, public HTTPS origin matching and an
 * isolated service environment (no internal untrusted callers / TCP ingress).
 * Private network callers could forge these headers; do not enable the switch
 * unless the deployment's ingress trust boundary has been reviewed.
 */
export function reportClientIp(req: NextRequest): string {
  const existing = clientIpFrom(req);
  if (existing !== "unknown") return existing;

  if (process.env.REPORT_IP_TRUST_RAILWAY_EDGE !== "1") return "unknown";
  const origin = process.env.APP_PUBLIC_ORIGIN?.trim();
  if (!origin) return "unknown";

  let expected: URL;
  try {
    expected = new URL(origin);
  } catch {
    return "unknown";
  }
  if (expected.protocol !== "https:") return "unknown";
  const requestHost = (req.headers.get("host") ?? "").toLowerCase();
  const forwardedHost = (req.headers.get("x-forwarded-host") ?? "").toLowerCase();
  const proto = (req.headers.get("x-forwarded-proto") ?? "").toLowerCase();
  // Proxy-inserted headers are useful only for the known public HTTPS domain.
  if (requestHost !== expected.host.toLowerCase() ||
      forwardedHost !== expected.host.toLowerCase() ||
      proto !== "https") return "unknown";

  const raw = (req.headers.get("x-real-ip") ?? "").trim();
  return validIpOrNull(raw) ?? "unknown";
}

export async function reportIpData(req: NextRequest, at = new Date()) {
  const ip = reportClientIp(req);
  const hasIp = ip !== "unknown";
  const [hash, encrypted] = hasIp
    ? await Promise.all([ipHash(ip), encryptIp(ip)])
    : [null, null];
  return {
    reportIpHash: hash,
    reportIpEnc: encrypted,
    reportIpMasked: hasIp ? maskIp(ip) : null,
    reportIpRecordedAt: hasIp ? at : null,
    reportIpExpiresAt: hasIp ? new Date(at.getTime() + REPORT_IP_RETENTION_MS) : null,
  };
}

/** Expired/legacy metadata is never returned to an admin response. */
export function displayReportIp(input: {
  reportIpMasked?: string | null;
  reportIpExpiresAt?: Date | null;
}, now = new Date()): string {
  if (!input.reportIpMasked || !input.reportIpExpiresAt ||
      input.reportIpExpiresAt <= now) return "غير متاح";
  return input.reportIpMasked;
}
