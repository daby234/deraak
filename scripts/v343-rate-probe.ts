#!/usr/bin/env bun
/**
 * مسبار v3.4.3 — سلوك حد معدل الذكاء الاصطناعي بقاعدة معطوبة عمداً:
 * - النقاط المكلفة (blackmail/analysis): fail-closed — حجب آمن.
 * - المساعدة الطارئة (chat): تخفيض موثق — مسموح مع شارة degraded.
 */
export {};
process.env.DATABASE_URL = "file:/nonexistent/v343-broken.db";
process.env.RATE_LIMIT_BACKEND = "db";

const { checkAiRateShared } = await import("@/lib/ai/rate-limit");

const vision = await checkAiRateShared("203.0.113.77", "blackmail");
const chat = await checkAiRateShared("203.0.113.77", "chat");

console.log(
  JSON.stringify({
    visionBlocked: vision.allowed === false,
    chatAllowed: chat.allowed === true,
    chatDegraded: chat.degraded === true,
  }),
);
process.exit(0);
