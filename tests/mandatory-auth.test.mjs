import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const load = createTsLoader(root);
const { requiresAppSession } = load("src/lib/auth/mandatory-routes.ts");

test("guest can bootstrap login but cannot reach any app API", () => {
  for (const [path, method] of [
    ["/api/auth/login", "POST"], ["/api/auth/register", "POST"],
    ["/api/auth/capabilities", "GET"], ["/api/auth/session", "GET"],
    ["/api/auth/password", "POST"], ["/api/auth/google/callback", "GET"],
    ["/api/auth/2fa/verify", "POST"], ["/api/auth/2fa/setup", "POST"],
    ["/api/health", "GET"], ["/api/version", "GET"],
    ["/api/appeals", "POST"], ["/", "GET"], ["/owner", "GET"],
    ["/about", "GET"], ["/about", "HEAD"],
    ["/privacy", "GET"], ["/privacy", "HEAD"],
    ["/_next/static/chunks/example.js", "GET"], ["/icons/icon-192.png", "GET"],
  ]) {
    assert.equal(requiresAppSession(path, method), false, path);
  }
  for (const [path, method] of [
    ["/api/blackmail/report", "POST"], ["/api/blackmail/admin", "GET"],
    ["/api/verified-accounts", "GET"], ["/api/ai/chat", "POST"],
    ["/api/ai/status", "GET"], ["/api/reports/mine", "GET"],
    ["/api/scan/url", "POST"], ["/api/auth/phone", "POST"],
    ["/api/auth/2fa/disable", "POST"], ["/api/appeals", "GET"],
    ["/api/auth/login", "GET"], ["/authority", "GET"],
    ["/team-invite", "GET"], ["/", "POST"], ["/api/unknown", "GET"],
    ["/about", "POST"], ["/privacy", "POST"],
  ]) {
    assert.equal(requiresAppSession(path, method), true, path);
  }
});

let session;
const NextResponse = {
  next: () => ({ kind: "next" }),
  json: (body, opts = {}) => ({ kind: "json", status: opts.status ?? 200, body }),
  redirect: (url, status) => ({ kind: "redirect", url: url.toString(), status }),
};
const proxyLoad = createTsLoader(root, {
  "next/server": { NextResponse },
  "@/lib/auth/session": { currentUser: async () => {
    if (session === "error") throw new Error("synthetic DB outage");
    return session;
  } },
});
const { proxy } = proxyLoad("src/proxy.ts");
const req = (path, method = "GET") => ({
  nextUrl: { pathname: path },
  method,
  url: "https://deraak.example" + path,
  cookies: { get: () => ({ value: "untrusted-user-supplied-cookie" }) },
});

test("forged cookies cannot bypass required DB session validation", async () => {
  session = null;
  const report = await proxy(req("/api/blackmail/report", "POST"));
  assert.equal(report.kind, "json");
  assert.equal(report.status, 401);
  assert.equal((await proxy(req("/api/verified-accounts"))).status, 401);
  const page = await proxy(req("/authority"));
  assert.equal(page.kind, "redirect");
  assert.equal(page.url, "https://deraak.example/");
  assert.equal((await proxy(req("/api/auth/register", "POST"))).kind, "next");
  assert.equal((await proxy(req("/"))).kind, "next");
  assert.equal((await proxy(req("/about"))).kind, "next");
  assert.equal((await proxy(req("/privacy"))).kind, "next");
});

test("valid authenticated session unlocks protected route and APIs", async () => {
  session = { user: { id: "fixture-user", status: "active" } };
  assert.equal((await proxy(req("/api/blackmail/report", "POST"))).kind, "next");
  assert.equal((await proxy(req("/authority"))).kind, "next");
});

test("session store errors fail closed rather than opening a guest route", async () => {
  session = "error";
  const response = await proxy(req("/api/ai/chat", "POST"));
  assert.equal(response.kind, "json");
  assert.equal(response.status, 503);
});

test("the main interface mounts only after confirmed sign-in", () => {
  const shell = readFileSync(resolve(root, "src/components/shell/app-shell.tsx"), "utf8");
  const view = readFileSync(resolve(root, "src/components/auth/auth-view.tsx"), "utf8");
  assert.match(shell, /status === "loading"/);
  assert.match(shell, /status !== "authed" \|\| !user/);
  assert.match(shell, /<AuthView \/>/);
  assert.doesNotMatch(view, /لا حساب مطلوب إطلاقاً|بلا حساب تتابع بلاغك/);
});
