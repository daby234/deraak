/** Scanner quotas use the same durable, privacy-preserving counters as auth. */
import { ipHash } from "@/lib/auth/ip";
import { limitKeyedSharedStrict, type StrictRateVerdict } from "@/lib/auth/rate-limit";

export interface RateVerdict {
  allowed: boolean;
  retryAfterSec?: number;
}

/** Eight scans/minute and fifty/hour; fail closed if configured counters fail. */
export async function checkScanRate(ip: string): Promise<StrictRateVerdict> {
  const key = (await ipHash(ip)) ?? "deployment-unknown";
  const minute = await limitKeyedSharedStrict("scan:m1:" + key, 8, 60_000);
  if (!minute.allowed) return minute;
  return limitKeyedSharedStrict("scan:h1:" + key, 50, 3_600_000);
}
