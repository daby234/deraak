import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createTsLoader } from "./helpers/load-ts.mjs";

let session = null;
let sessionFailure = false;
const NextResponse = {
  next: () => ({ kind: "next" }),
  json: (body, opts = {}) => ({ kind: "json", body, status: opts.status ?? 200 }),
};
const load = createTsLoader(process.cwd(), {
  "next/server": { NextResponse },
  "@/lib/auth/session": {
    currentUser: async () => {
      if (sessionFailure) throw new Error("database unavailable");
      return session;
    },
  },
});
const { proxy } = load("src/proxy.ts");
const { requiresUserSession } = load("src/lib/auth/required-login.ts");

const request = (pathname, method = "GET") => ({
  nextUrl: { pathname },
  method,
});

test("all user-facing scans, chat, reports and account-directory APIs require login", () => {
  for (const path of [
    "/api/check", "/api/checks", "/api/scan/url", "/api/analyze-message",
    "/api/verified-accounts", "/api/ai/chat", "/api/ai/assess",
    "/api/blackmail/report", "/api/blackmail/track", "/api/reports",
    "/api/stats", "/api/lab/inspect",
  ]) {
    assert.equal(requiresUserSession(path), true, path);
  }
});

test("registration, login, recovery, appeal and independent owner are still reachable", () => {
  for (const path of [
    "/api/auth/login", "/api/auth/register", "/api/auth/password",
    "/api/auth/session", "/api/auth/2fa/verify", "/api/auth/google/start",
    "/api/owner/session", "/api/authority/processing", "/api/health",
  ]) {
    assert.equal(requiresUserSession(path), false, path);
  }
  assert.equal(requiresUserSession("/api/appeals", "POST"), false);
  assert.equal(requiresUserSession("/api/appeals", "GET"), true);
});

test("unauthenticated direct API requests receive 401, not data", async () => {
  session = null;
  sessionFailure = false;
  for (const path of ["/api/check", "/api/ai/chat", "/api/blackmail/report", "/api/reports"]) {
    const result = await proxy(request(path, "POST"));
    assert.equal(result.status, 401, path);
    assert.equal(result.body.needsAuth, true);
  }
});

test("valid session allows request through to individual API authorization", async () => {
  session = { user: { id: "test-user", status: "active" }, sessionId: "session-1" };
  sessionFailure = false;
  const result = await proxy(request("/api/ai/chat", "POST"));
  assert.equal(result.kind, "next");
  session = null;
});

test("session lookup errors fail closed instead of exposing API", async () => {
  session = null;
  sessionFailure = true;
  const result = await proxy(request("/api/scan/url", "POST"));
  assert.equal(result.status, 503);
  sessionFailure = false;
});

test("login page does not mount user tools for guest/loading states", () => {
  const shell = readFileSync("src/components/shell/app-shell.tsx", "utf8");
  assert.match(shell, /if \(status !== "authed" \|\| mfaBackupPending\)/);
  assert.match(shell, /<AuthView \/>/);
  assert.match(shell, /<main className="d27-main">\{children\}<\/main>/);
  const view = readFileSync("src/components/auth/auth-view.tsx", "utf8");
  assert.match(view, /acknowledgeMfaBackup\(\)/);
});
