import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtureDate = new Date("2026-12-01T12:00:00.000Z");
const fixtureStatus = { overall: "configured", overallLabel: "تهيئة اختبار", cached: false, checkedAt: fixtureDate.toISOString(), vision: false, deep: false, engines: [{ engine: "fixture", state: "configured", label: "محرك اختبار" }] };
const fixtureMetrics = { kinds: [{ kind: "chat", label: "المساعد الذكي", total: 7, ai: 2, local: 4, rejected: 1, visionImages: 0 }], rejects: { validation: 1 }, note: "عدادات اختبار دون محتوى محادثة" };
const fixtureEvent = { kind: "headers-inspect", domain: "fixture.example", outcome: "completed", detail: "فحص اصطناعي", createdAt: fixtureDate };
const fixtureAuthorization = { domain: "fixture.example", verifiedAt: fixtureDate, expiresAt: new Date("2026-12-02T12:00:00.000Z"), method: "txt" };

function routeFixture({ owner = true, eventFailure = false } = {}) {
  const calls = { status: [], metrics: 0, lab: 0, events: 0, authorizations: 0 };
  const load = createTsLoader(root, {
    "@/lib/auth/owner-auth": { ownerFromRequest: async () => owner ? { accountId: "fixture-owner", sessionId: "fixture-session" } : null },
    "@/lib/auth/admin-auth": { noStore(response) { response.headers.set("Cache-Control", "private, no-store"); return response; } },
    "@/lib/ai/status": { getAiStatus: async deep => { calls.status.push(deep); return fixtureStatus; } },
    "@/lib/ai/metrics": { snapshotAiMetrics: () => { calls.metrics++; return fixtureMetrics; } },
    "@/lib/lab/lab": { labActiveEnabled: async () => { calls.lab++; return true; } },
    "@/lib/db": { db: {
      labEvent: { findMany: async () => { calls.events++; if (eventFailure) throw new Error("synthetic storage failure"); return [fixtureEvent]; } },
      labVerification: { findMany: async () => { calls.authorizations++; return [fixtureAuthorization]; } },
    } },
  });
  return { calls, route: load("src/app/api/owner/ai-monitor/route.ts") };
}

test("owner monitoring still rejects an unauthenticated request before reading operational data", async t => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("monitoring must not call a model"));
  const { calls, route } = routeFixture({ owner: false });
  const response = await route.GET(new Request("https://fixture.invalid/api/owner/ai-monitor"));
  assert.equal(response.status, 401);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(calls, { status: [], metrics: 0, lab: 0, events: 0, authorizations: 0 });
});

test("owner monitoring returns capabilities, usage and lab activity without a provider pilot or inference", async t => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("opening monitoring must not run inference"));
  const { calls, route } = routeFixture();
  const response = await route.GET(new Request("https://fixture.invalid/api/owner/ai-monitor"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["lab", "metrics", "status"]);
  assert.deepEqual(body.status, fixtureStatus);
  assert.deepEqual(body.metrics, fixtureMetrics);
  assert.equal(body.lab.enabled, true);
  assert.equal(body.lab.events[0].createdAt, fixtureDate.toISOString());
  assert.equal(body.lab.authorizations[0].domain, "fixture.example");
  assert.deepEqual(body.lab.degraded, { labEvents: false, labAuthorizations: false });
  assert.deepEqual(calls, { status: [false], metrics: 1, lab: 1, events: 1, authorizations: 1 });
  for (const path of ["src/lib/ai/gemini-pilot.ts", "src/lib/ai/gemini-hybrid.ts", "src/app/api/owner/gemini-test/route.ts"]) {
    assert.equal(existsSync(new URL("../" + path, import.meta.url)), false, "retired pilot code must not remain callable");
  }
});

test("a partial lab read failure remains visible while the available monitoring data survives", async () => {
  const { route } = routeFixture({ eventFailure: true });
  const response = await route.GET(new Request("https://fixture.invalid/api/owner/ai-monitor"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.lab.degraded, { labEvents: true, labAuthorizations: false });
  assert.deepEqual(body.lab.events, []);
  assert.equal(body.lab.authorizations.length, 1);
  assert.equal(body.metrics.kinds[0].total, 7);
  assert.equal(JSON.stringify(body).includes("synthetic storage failure"), false);
});

function monitorUi(t, initial) {
  const slots = []; const effects = []; const cleanups = [];
  const requests = []; const responses = [{ status: 200, body: initial }];
  let cursor = 0; let tree;
  const hooks = {
    useState(value) { const index = cursor++; if (!(index in slots)) slots[index] = value; return [slots[index], next => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }]; },
    useCallback(callback) { cursor++; return callback; },
    useEffect(effect) { const index = cursor++; if (!(index in slots)) { slots[index] = true; effects.push(effect); } },
  };
  const Button = () => null;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    const response = responses.shift();
    assert.ok(response, "every monitor request must have a supplied response");
    return { ok: response.status < 400, json: async () => response.body };
  });
  const load = createTsLoader(root, { react: hooks, "@/components/ui/button": { Button }, sonner: { toast: { success() {}, error() {} } } });
  const { OwnerAiMonitor } = load("src/components/owner/owner-ai-monitor.tsx");
  const render = () => { cursor = 0; tree = OwnerAiMonitor(); while (effects.length) cleanups.push(effects.shift()()); return tree; };
  const all = predicate => {
    const nodes = [];
    function visit(value) {
      if (Array.isArray(value)) { value.forEach(visit); return; }
      if (!value || typeof value !== "object" || !value.props) return;
      if (predicate(value)) nodes.push(value);
      visit(value.props.children);
    }
    visit(tree); return nodes;
  };
  const text = value => typeof value === "string" || typeof value === "number" ? String(value) : Array.isArray(value) ? value.map(text).join(" ") : value?.props ? text(value.props.children) : "";
  t.after(() => { for (const cleanup of cleanups) cleanup?.(); });
  render();
  return { requests, responses, render, all, text: () => text(tree),
    async flush() { await new Promise(resolve => setTimeout(resolve, 5)); render(); },
    click(label) { const button = all(node => node.type === Button && text(node).trim() === label)[0]; assert.ok(button, "expected action: " + label); button.props.onClick(); render(); },
  };
}

test("owner UI retains usage, lab authorizations and the working kill switch after pilot removal", async t => {
  const { route } = routeFixture();
  const initial = await (await route.GET(new Request("https://fixture.invalid/api/owner/ai-monitor"))).json();
  const ui = monitorUi(t, initial);
  await ui.flush();
  assert.match(ui.text(), /عدادات الاستخدام لكل أداة/);
  assert.match(ui.text(), /fixture\.example/);
  assert.equal(ui.all(node => node.type === "select").length, 0);
  assert.doesNotMatch(ui.text(), /Gemini|GEMINI_API_KEY|مختبر المقارنة الهجين/);
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.requests[0].url, "/api/owner/ai-monitor");
  ui.responses.push({ status: 200, body: { ok: true } }, { status: 200, body: { ...initial, lab: { ...initial.lab, enabled: false } } });
  ui.click("إيقاف فوري");
  await ui.flush();
  assert.equal(ui.requests[1].url, "/api/owner/lab-control");
  assert.deepEqual(JSON.parse(ui.requests[1].options.body), { enabled: false });
  assert.equal(ui.requests[2].url, "/api/owner/ai-monitor");
  assert.match(ui.text(), /تفعيل الفحص النشط/);
  ui.responses.push({ status: 200, body: initial });
  ui.click("تحديث الحالة");
  await ui.flush();
  assert.equal(ui.requests[3].url, "/api/owner/ai-monitor");
});
