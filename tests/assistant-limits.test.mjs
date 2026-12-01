import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
function limits(user, shared) {
  const calls = [];
  const subject = createTsLoader(root, {
    "@/lib/ai/rate-limit": { checkAiRateShared: async () => user },
    "@/lib/auth/rate-limit": { limitKeyedSharedStrict: async (...args) => {
      calls.push(args);
      return typeof shared === "function" ? shared(calls.length) : shared;
    } },
  })("src/lib/ai/assistant-limits.ts");
  return { ...subject, calls };
}

test("external inference never degrades to unshared limits", async () => {
  const blocked = limits({ allowed: true, degraded: true }, { allowed: true });
  assert.deepEqual(await blocked.checkAssistantBudget("synthetic-ip"), { allowed: false, unavailable: true, retryAfterSec: 60 });
  assert.equal(blocked.calls.length, 0);
});

test("per-user and application-wide quotas are both enforced before inference", async () => {
  const denied = limits({ allowed: false, retryAfterSec: 17 }, { allowed: true });
  assert.deepEqual(await denied.checkAssistantBudget("synthetic-ip"), { allowed: false, retryAfterSec: 17 });
  assert.equal(denied.calls.length, 0);
  const shared = limits({ allowed: true }, count => count === 1 ? { allowed: true } : { allowed: false, retryAfterSec: 300 });
  assert.equal((await shared.checkAssistantBudget("synthetic-ip")).allowed, false);
  assert.deepEqual(shared.calls.map(call => call.slice(1)), [[20, 60000], [200, 86400000]]);
  assert.ok(shared.calls.every(call => !call[0].includes("synthetic-ip")));
});

test("shared quota outages fail closed", async () => {
  for (const verdict of [{ allowed: false, unavailable: true }, () => { throw new Error("private connection details"); }]) {
    const subject = limits({ allowed: true }, verdict);
    const result = await subject.checkAssistantBudget("synthetic-ip");
    assert.equal(result.allowed, false);
    assert.equal(result.unavailable, true);
  }
});

test("concurrent upstream slots release exactly once", () => {
  const subject = limits({ allowed: true }, { allowed: true });
  const held = [];
  try {
    for (let n = 0; n < 4; n++) { const release = subject.claimAssistantSlot(); assert.equal(typeof release, "function"); held.push(release); }
    assert.equal(subject.claimAssistantSlot(), null);
    held[0](); held[0]();
    const replacement = subject.claimAssistantSlot();
    assert.equal(typeof replacement, "function");
    held.push(replacement);
    assert.equal(subject.claimAssistantSlot(), null);
  } finally { held.forEach(release => release()); }
  const fresh = subject.claimAssistantSlot();
  assert.equal(typeof fresh, "function");
  fresh();
});

test("context-only continuation fails honestly when its preceding exchange is too large", () => {
  const { prepareChatHistory } = createTsLoader(root)("src/lib/ai/chat-contract.ts");
  assert.throws(() => prepareChatHistory([
    { role: "user", content: "س".repeat(4000) },
    { role: "assistant", content: "ج".repeat(3000) },
    { role: "user", content: "أكمل" },
  ]), /اذكر الموضوع/);
  const complete = prepareChatHistory([
    { role: "user", content: "اشرح الكسور" },
    { role: "assistant", content: "الربع واحد من أربعة" },
    { role: "user", content: "أكمل" },
  ]);
  assert.equal(complete.messages.length, 3);
  assert.equal(complete.contextTrimmed, false);
});
