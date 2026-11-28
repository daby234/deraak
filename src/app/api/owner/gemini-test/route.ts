import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { noStore } from "@/lib/auth/admin-auth";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { GEMINI_PILOT_CASES } from "@/lib/ai/gemini-pilot";
import { runGeminiHybrid } from "@/lib/ai/gemini-hybrid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ scenario: z.enum(GEMINI_PILOT_CASES) }).strict();
function json(value: unknown, status = 200) {
  return noStore(NextResponse.json(value, { status }));
}
export async function POST(req: NextRequest) {
  if (!(await ownerFromRequest(req))) return json({ ok: false, reason: "unauthorized" }, 401);
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json({ ok: false, reason: "invalid-case" }, 400);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, reason: "invalid-case" }, 400);
  // A small global budget, fail closed if the configured shared limiter fails.
  for (const [suffix, max, windowMs] of [["minute", 2, 60_000], ["day", 20, 86_400_000]] as const) {
    const limit = await limitKeyedSharedStrict("ai:gemini-pilot:" + suffix, max, windowMs);
    if (!limit.allowed) return json({ ok: false, reason: limit.unavailable ? "limiter-unavailable" : "rate-limit" }, limit.unavailable ? 503 : 429);
  }
  const result = await runGeminiHybrid(parsed.data.scenario);
  return json(result, "local" in result ? 200 : 400);
}
