import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/ai/gemini-pilot.ts", import.meta.url), "utf8");
const { outputText, diagnostics } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }, reportDiagnostics: true });
assert.equal(diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const compiledModule = { exports: {} };
let calls = [];
let response;
const env = {};
const mockFetch = async (url, options) => { calls.push({ url, options }); if (response instanceof Error) throw response; return response; };
new Function("module", "exports", "process", "fetch", outputText)(compiledModule, compiledModule.exports, { env }, mockFetch);
const { geminiPilotConfig, runGeminiPilot } = compiledModule.exports;
const valid = { classification: "phishing", urgency: "elevated", explanation: "اشتباه تصيد", actions: ["لا تشارك الرمز", "افتح الموقع الرسمي"], followUp: "" };
const good = value => ({ ok: true, json: async () => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(value) }] } }] }) });

test("no key, no request", async () => {
  assert.equal(geminiPilotConfig().configured, false);
  assert.deepEqual(await runGeminiPilot("phishing"), { ok: false, reason: "not-configured" });
  assert.equal(calls.length, 0);
});
test("only fixed fictional case is sent, provider key is header-only, response reports Gemini", async () => {
  env.GEMINI_API_KEY = "fake-test-key";
  calls = []; response = good(valid);
  const out = await runGeminiPilot("phishing");
  assert.equal(out.ok, true); assert.equal(out.engine, "gemini"); assert.equal(out.matchesExpected, true);
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(options.headers["x-goog-api-key"], "fake-test-key");
  assert.equal(options.redirect, "error");
  assert.match(JSON.parse(options.body).contents[0].parts[0].text, /حالة اختبار افتراضية/);
  assert.doesNotMatch(options.body, /fake-test-key/);
});
test("reject unknown cases and invalid model without contacting provider", async () => {
  calls = [];
  assert.deepEqual(await runGeminiPilot("private victim text"), { ok: false, reason: "invalid-case" });
  env.GEMINI_MODEL = "https://example.test";
  assert.deepEqual(await runGeminiPilot("phishing"), { ok: false, reason: "invalid-model" });
  delete env.GEMINI_MODEL;
  assert.equal(calls.length, 0);
});
test("quota/auth/provider/network failures are reported without upstream details", async () => {
  for (const [status, reason] of [[429, "quota"], [403, "authentication"], [500, "provider-error"]]) {
    response = { ok: false, status };
    assert.deepEqual(await runGeminiPilot("phishing"), { ok: false, reason });
  }
  response = new Error("secret upstream response");
  assert.deepEqual(await runGeminiPilot("phishing"), { ok: false, reason: "provider-error" });
});
test("invalid and incomplete structured responses are rejected, wrong classification is visible", async () => {
  response = good({ ...valid, actions: [] });
  assert.deepEqual(await runGeminiPilot("phishing"), { ok: false, reason: "invalid-response" });
  response = good({ ...valid, classification: "unknown" });
  const out = await runGeminiPilot("phishing");
  assert.equal(out.ok, true); assert.equal(out.matchesExpected, false);
});

test("seven fixed fixtures, multi-turn dialogue, education control, no arbitrary text", async () => {
  const { GEMINI_PILOT_CASES, getGeminiPilotFixture } = compiledModule.exports;
  assert.equal(GEMINI_PILOT_CASES.length, 7);
  assert.equal(getGeminiPilotFixture("private text"), null);
  assert.equal(getGeminiPilotFixture("followup").conversation.length, 3);
  assert.equal(getGeminiPilotFixture("education").expected, "unknown");
  calls = []; response = good({ ...valid, classification: "malware" });
  assert.equal((await runGeminiPilot("device")).matchesExpected, true);
  assert.match(JSON.parse(calls[0].options.body).contents[0].parts[0].text, /حالة اختبار افتراضية/);
});
const hybridSource = readFileSync(new URL("../src/lib/ai/gemini-hybrid.ts", import.meta.url), "utf8");
const hybridOutput = ts.transpileModule(hybridSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const hybridModule = { exports: {} };
let localCalls = [], localUrgency = "urgent", localType = "phishing", remoteOverride;
new Function("require", "module", "exports", hybridOutput)((id) => {
  if (id === "@/lib/ai/gemini-pilot") return { ...compiledModule.exports, runGeminiPilot: async (scenario) => {
    assert.ok(localCalls.length, "local first");
    return remoteOverride ?? runGeminiPilot(scenario);
  }};
  if (id === "@/lib/ai/cyber-agent") return { analyzeCyberCase: async (conversation, opts) => {
    localCalls.push({ conversation, opts });
    return { type: localType, urgency: localUrgency, recommendedActions: ["local-first"], nextQuestion: "local question" };
  }};
  throw new Error("Unexpected import: " + id);
}, hybridModule, hybridModule.exports);
const { runGeminiHybrid } = hybridModule.exports;
test("hybrid uses only fixtures, disables external consent and metrics; never downgrades urgency", async () => {
  localCalls = []; calls = []; response = good(valid);
  assert.deepEqual(await runGeminiHybrid("private victim details"), { ok: false, reason: "invalid-case" });
  assert.equal(localCalls.length, 0); assert.equal(calls.length, 0);
  const out = await runGeminiHybrid("phishing");
  assert.equal(out.hybrid.mode, "agreement");
  assert.deepEqual(localCalls[0].opts, { consent: false, recordMetrics: false });
  assert.equal(out.hybrid.urgency, "urgent");
  assert.deepEqual(out.hybrid.actions, ["local-first"]);
  assert.equal(out.hybrid.followUp, "local question");
});
test("escalation only on expected agreement; disagreements are visible", async () => {
  localCalls = []; localUrgency = "elevated"; response = good({ ...valid, urgency: "urgent" });
  assert.equal((await runGeminiHybrid("phishing")).hybrid.urgency, "urgent");
  response = good({ ...valid, classification: "blackmail", urgency: "urgent" });
  let out = await runGeminiHybrid("phishing");
  assert.equal(out.hybrid.mode, "disagreement");
  assert.equal(out.hybrid.urgency, "elevated");
  localType = "blackmail";
  out = await runGeminiHybrid("phishing");
  assert.equal(out.hybrid.mode, "disagreement");
  assert.equal(out.local.matchesExpected, false);
  localType = "phishing";
});
test("provider failure retains local protection", async () => {
  localCalls = []; remoteOverride = { ok: false, reason: "quota" };
  try {
    const out = await runGeminiHybrid("phishing");
    assert.equal(out.ok, false); assert.equal(out.reason, "quota");
    assert.equal(out.hybrid.mode, "local-fallback");
    assert.deepEqual(out.hybrid.actions, ["local-first"]);
    assert.equal(out.hybrid.urgency, "elevated");
  } finally { remoteOverride = undefined; }
});
