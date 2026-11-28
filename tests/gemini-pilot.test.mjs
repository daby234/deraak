import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/ai/gemini-pilot.ts", import.meta.url), "utf8");
const { outputText, diagnostics } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }, reportDiagnostics: true });
assert.equal(diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const module = { exports: {} };
let calls = [];
let response;
const env = {};
const mockFetch = async (url, options) => { calls.push({ url, options }); if (response instanceof Error) throw response; return response; };
new Function("module", "exports", "process", "fetch", outputText)(module, module.exports, { env }, mockFetch);
const { geminiPilotConfig, runGeminiPilot } = module.exports;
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
