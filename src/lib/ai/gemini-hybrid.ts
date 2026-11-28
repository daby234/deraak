/**
 * Owner-only comparison with fixed fictional scenarios. Local guidance stays
 * authoritative. Matching external classification may raise, never lower,
 * urgency. Generated advice remains separate for review.
 */
import { analyzeCyberCase } from "@/lib/ai/cyber-agent";
import { getGeminiPilotFixture, runGeminiPilot, type GeminiPilotCase } from "@/lib/ai/gemini-pilot";
const rank = { routine: 0, elevated: 1, urgent: 2 } as const;
export async function runGeminiHybrid(scenario: GeminiPilotCase) {
  const fixture = getGeminiPilotFixture(scenario);
  if (!fixture) return { ok: false as const, reason: "invalid-case" };
  const outcome = await analyzeCyberCase(fixture.conversation, { consent: false, recordMetrics: false });
  const local = {
    classification: outcome.type, urgency: outcome.urgency,
    actions: outcome.recommendedActions, followUp: outcome.nextQuestion,
    matchesExpected: outcome.type === fixture.expected,
  };
  const remote = await runGeminiPilot(scenario);
  const agrees = remote.ok && remote.matchesExpected && local.matchesExpected &&
    remote.result.classification === local.classification;
  const urgency = agrees && remote.ok && rank[remote.result.urgency] > rank[local.urgency]
    ? remote.result.urgency : local.urgency;
  return { ...remote, local, hybrid: {
    mode: !remote.ok ? "local-fallback" : agrees ? "agreement" : "disagreement",
    classification: local.classification, urgency,
    actions: local.actions, followUp: local.followUp, expected: fixture.expected,
  }};
}
