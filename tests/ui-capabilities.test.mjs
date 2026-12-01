import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("OAuth error hashes and existing service hashes resolve to the intended view", () => {
  const { viewFromHash, NAV_ITEMS } = createTsLoader(root)("src/components/shell/nav-config.ts");
  for (const item of NAV_ITEMS) assert.equal(viewFromHash(item.href), item.view);
  assert.equal(viewFromHash("#auth?google=failed"), "auth");
  assert.equal(viewFromHash("#auth?mfa=pending"), "auth");
  assert.equal(viewFromHash("#not-a-view"), "dashboard");
});

function serviceWorker(fetch) {
  const listeners = {}; const deleted = []; const waits = [];
  const cache = { addAll: async () => {}, match: async path => path === "/offline.html" ? new Response("offline-page") : undefined, put: async () => {} };
  const context = { URL, Response, AbortSignal, Error,
    self: { addEventListener: (name, fn) => { listeners[name] = fn; }, location: { origin: "https://example.invalid" }, clients: { claim: async () => {} }, skipWaiting() {} },
    caches: { keys: async () => ["deraak-static-old", "deraak-static-v380-assistant", "unrelated-owned-cache"], open: async () => cache, delete: async key => { deleted.push(key); } }, fetch,
  };
  vm.runInNewContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), context);
  return { listeners, deleted, waits, event: { waitUntil(p) { waits.push(p); } } };
}

test("worker activation preserves unrelated caches and removes old application assets", async () => {
  const sw = serviceWorker(async () => new Response("ok"));
  sw.listeners.activate(sw.event); await Promise.all(sw.waits);
  assert.deepEqual(sw.deleted, ["deraak-static-old"]);
});

test("worker gives an offline fallback for navigation 5xx, while preserving ordinary errors", async () => {
  for (const status of [200, 404, 503]) {
    const sw = serviceWorker(async () => new Response("network", { status }));
    let response;
    sw.listeners.fetch({ ...sw.event, request: { method: "GET", url: "https://example.invalid/", mode: "navigate" }, respondWith(p) { response = p; } });
    assert.equal(await (await response).text(), status >= 500 ? "offline-page" : "network");
  }
});

test("worker never intercepts confidential API traffic or mutations", () => {
  const sw = serviceWorker(() => { throw new Error("unexpected network"); });
  for (const request of [{ method: "POST", url: "https://example.invalid/api/blackmail/track" }, { method: "GET", url: "https://example.invalid/api/auth/session" }]) {
    sw.listeners.fetch({ ...sw.event, request, respondWith() { assert.fail("private traffic was intercepted"); } });
  }
});

test("AI capabilities never advertise a performed live probe or send file content externally", async () => {
  let externalCalls = 0; let owner = null;
  const stubs = {
    "@/lib/ai/assistant-provider": { getAssistantConfig: () => ({ configured: true, provider: "groq", model: "openai/gpt-oss-120b" }) },
    "@/lib/ai/zai": { sanitizeText: (v, n) => String(v).slice(0, n), chatJson: () => { externalCalls++; throw new Error("must not send files"); } },
    "@/lib/auth/owner-auth": { ownerFromRequest: async () => owner },
    "@/lib/auth/ip": { getIP: () => "unknown" },
    "@/lib/ai/rate-limit": { checkAiRate: () => ({ allowed: true }), checkAiRateShared: async () => ({ allowed: true }) },
    "@/lib/ai/metrics": { recordAiCall() {}, recordAiReject() {} },
  };
  const load = createTsLoader(root, stubs);
  const status = load("src/app/api/ai/status/route.ts");
  const publicStatus = await (await status.GET(new Request("https://example.invalid/api/ai/status"))).json();
  assert.equal(publicStatus.provider, "groq"); assert.equal(publicStatus.configured, true); assert.equal(publicStatus.overall, "configured"); assert.equal(publicStatus.deep, false); assert.equal(publicStatus.deepSupported, false);
  assert.equal((await status.GET(new Request("https://example.invalid/api/ai/status?deep=1"))).status, 401);
  owner = { id: "synthetic-owner" };
  assert.equal((await status.GET(new Request("https://example.invalid/api/ai/status?deep=1"))).status, 409);
  const fileScan = load("src/app/api/ai/file-scan/route.ts");
  const response = await fileScan.POST(new Request("https://example.invalid/api/ai/file-scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "example.txt", mime: "text/plain", dataBase64: Buffer.from("A synthetic file without credentials.").toString("base64"), mode: "code-config", consent: true }) }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.expert.mode, "local"); assert.match(result.expert.note, /غير مفعّلة/); assert.equal(externalCalls, 0);
});
