import { checkAiRateShared } from "@/lib/ai/rate-limit";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";

type Budget = { allowed: boolean; unavailable?: boolean; retryAfterSec?: number };

/** External inference fails closed if the shared limiter cannot be enforced.
 * Other local emergency/report features keep their existing behavior. */
export async function checkAssistantBudget(ip: string): Promise<Budget> {
  try {
    const user = await checkAiRateShared(ip, "chat");
    if (user.degraded) return { allowed: false, unavailable: true, retryAfterSec: 60 };
    if (!user.allowed) return user;
    // An application-wide cap complements per-user limits and provider quotas.
    // It is not a claim that a provider account has unlimited or paid capacity.
    for (const [key, max, window] of [
      ["ai:assistant:groq:global:minute:v1", 20, 60_000],
      ["ai:assistant:groq:global:day:v1", 200, 86_400_000],
    ] as const) {
      const verdict = await limitKeyedSharedStrict(key, max, window);
      if (!verdict.allowed) return { allowed: false, unavailable: verdict.unavailable, retryAfterSec: verdict.retryAfterSec ?? 60 };
    }
    return { allowed: true };
  } catch {
    return { allowed: false, unavailable: true, retryAfterSec: 60 };
  }
}

const runtime = globalThis as typeof globalThis & { __deraakAssistantSlots?: { active: number } };
const slots = runtime.__deraakAssistantSlots ??= { active: 0 };

/** Bound open upstream streams on this process. Release is idempotent. */
export function claimAssistantSlot(): (() => void) | null {
  if (slots.active >= 4) return null;
  slots.active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    slots.active = Math.max(0, slots.active - 1);
  };
}
