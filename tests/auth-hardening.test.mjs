import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";
import { before, after, test } from "node:test";
import ts from "typescript";

// Exercise real route handlers, Prisma transactions, Argon2 and TOTP against an
// isolated temporary SQLite database. No production URL, records or email/SMS.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "deraak-auth-scratch-"));
const require = createRequire(import.meta.url);
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  return resolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, ...rest);
};
const previousTs = Module._extensions[".ts"];
Module._extensions[".ts"] = function (module, filename) {
  const source = readFileSync(filename, "utf8");
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
};

const origin = "https://auth-test.invalid";
const password = `Test-${randomBytes(10).toString("hex")}-Aa1!`;
let db, NextRequest, sessions, mfa, totp, codes, google, identities, login, setupRoute, confirmRoute, verifyRoute, disableRoute, resetRoute, pendingRoute;
let ipCounter = 10;

before(async () => {
  Object.assign(process.env, {
    NODE_ENV: "test", DATABASE_URL: `file:${join(scratch, "auth-scratch.db")}`,
    APP_PUBLIC_ORIGIN: origin, TRUSTED_PROXY_COUNT: "1", RATE_LIMIT_BACKEND: "db",
    SMS_PROVIDER: "console", AUTH_ALLOW_CONSOLE_CODES: "1",
    IP_ENCRYPTION_KEY: randomBytes(32).toString("hex"), IP_HASH_SECRET: randomBytes(32).toString("hex"),
    IDENTIFIER_HASH_SECRET: randomBytes(32).toString("hex"), TOTP_CHALLENGE_SECRET: randomBytes(32).toString("hex"),
    EVIDENCE_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  });
  delete process.env.VERIFICATION_CODE_SECRET;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  writeFileSync(join(scratch, "auth-scratch.db"), "");
  execFileSync(process.execPath, [join(root, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", join(root, "prisma/schema.prisma")], { cwd: root, env: process.env, stdio: "pipe" });
  ({ db } = require("../src/lib/db.ts"));
  ({ NextRequest } = require("next/server"));
  sessions = require("../src/lib/auth/session.ts");
  mfa = require("../src/lib/auth/totp-service.ts");
  totp = require("../src/lib/auth/totp.ts");
  codes = require("../src/lib/auth/codes.ts");
  google = require("../src/lib/auth/google.ts");
  identities = require("../src/lib/auth/google-identity.ts");
  login = require("../src/app/api/auth/login/route.ts");
  setupRoute = require("../src/app/api/auth/2fa/setup/route.ts");
  confirmRoute = require("../src/app/api/auth/2fa/confirm/route.ts");
  verifyRoute = require("../src/app/api/auth/2fa/verify/route.ts");
  disableRoute = require("../src/app/api/auth/2fa/disable/route.ts");
  resetRoute = require("../src/app/api/auth/password/route.ts");
  pendingRoute = require("../src/app/api/auth/2fa/pending/route.ts");
});

after(async () => {
  await db?.$disconnect();
  Module._resolveFilename = resolveFilename;
  if (previousTs) Module._extensions[".ts"] = previousTs;
  else delete Module._extensions[".ts"];
  rmSync(scratch, { recursive: true, force: true });
});

function request(path, body, cookie, method = "POST") {
  return new NextRequest(origin + path, { method, headers: {
    host: "auth-test.invalid", Origin: origin, "Content-Type": "application/json",
    "X-Forwarded-For": `203.0.113.${ipCounter++}`, ...(cookie ? { cookie } : {}),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function user(data = {}) {
  const { hashPassword } = require("../src/lib/auth/password.ts");
  return db.user.create({ data: { name: "Synthetic auth fixture", username: `test_${randomBytes(6).toString("hex")}`, passwordHash: await hashPassword(password), ...data } });
}

async function enroll(account, step = Math.floor(Date.now() / 30_000)) {
  const pending = await mfa.startTotpSetup(account.id);
  const result = await mfa.confirmTotpSetup(account.id, totp.totpCode(pending.secret, step));
  assert.ok(result.backupCodes);
  return { ...pending, ...result };
}

async function cookie(account, verified = false) {
  return `deraak_session=${await sessions.createSessionForUser(account.id, null, "scratch-test", { mfaVerified: verified })}`;
}

async function capturedCode(fn) {
  const original = console.log;
  let output = "";
  console.log = (...parts) => { output += parts.join(" "); };
  try { await fn(); } finally { console.log = original; }
  const code = output.match(/: (\d{6}) —/)?.[1];
  assert.ok(code, "development delivery emitted one synthetic verification code");
  return code;
}

test("login enforces MFA for enrolled ordinary users and all privileged roles", async () => {
  for (const role of ["user", "moderator", "admin", "authority"]) {
    const account = await user({ role });
    const response = await login.POST(request("/api/auth/login", { identifier: account.username, password }));
    assert.equal(response.status, 200);
    const body = await response.json();
    if (role === "user") assert.ok(response.cookies.get("deraak_session")?.value);
    else { assert.equal(body.needsTotpSetup, true); assert.equal(response.cookies.get("deraak_session")?.value, ""); }
  }
  const account = await user();
  await enroll(account);
  const response = await login.POST(request("/api/auth/login", { identifier: account.username, password }));
  assert.equal((await response.json()).needs2fa, true);
  assert.equal(response.cookies.get("deraak_session")?.value, "");
});

test("an enabled factor cannot be overwritten, and unverified sessions cannot access the account", async () => {
  const account = await user({ role: "admin" });
  const enrolled = await enroll(account);
  const before = await db.user.findUnique({ where: { id: account.id } });
  const unverified = await cookie(account);
  assert.equal(await sessions.currentUser(request("/api/auth/session", undefined, unverified, "GET")), null);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, unverified))).status, 401);
  const verified = await cookie(account, true);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, verified))).status, 409);
  assert.ok((await mfa.confirmTotpSetup(account.id, totp.totpCode(enrolled.secret))).error);
  await assert.rejects(mfa.startTotpSetup(account.id));
  assert.equal((await db.user.findUnique({ where: { id: account.id } })).totpSecretEnc, before.totpSecretEnc);
});

test("phone ownership and OTP consumption commit together, with safe conflict retry", async () => {
  const account = await user();
  const session = await cookie(account);
  const identifier = "+967700000099";
  const code = await capturedCode(() => codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
  const conflicting = await user({ contact: identifier, contactType: "phone" });
  const phoneRoute = require("../src/app/api/auth/phone/route.ts");
  const verify = () => phoneRoute.POST(request("/api/auth/phone", { intent: "verify", code }, session));
  assert.equal((await verify()).status, 409);
  assert.equal((await db.user.findUnique({ where: { id: account.id } })).phoneVerifiedAt, null);
  assert.equal((await db.verificationCode.findFirst({ where: { userId: account.id, purpose: "phone-verify" } })).consumedAt, null);
  await db.user.update({ where: { id: conflicting.id }, data: { contact: null } });
  assert.equal((await verify()).status, 200);
  const updated = await db.user.findUnique({ where: { id: account.id } });
  assert.equal(updated.contact, identifier);
  assert.ok(updated.phoneVerifiedAt);
  assert.equal((await verify()).status, 403);
});

test("setup confirmation is one-time and revokes other sessions", async () => {
  const account = await user();
  const old = await cookie(account);
  const active = await cookie(account);
  const current = await sessions.currentUser(request("/api/auth/session", undefined, active, "GET"));
  const pending = await mfa.startTotpSetup(account.id);
  const result = await mfa.confirmTotpSetup(account.id, totp.totpCode(pending.secret), current.sessionId);
  assert.equal(result.backupCodes.length, 8);
  assert.equal(await sessions.currentUser(request("/api/auth/session", undefined, old, "GET")), null);
  assert.ok((await sessions.currentUser(request("/api/auth/session", undefined, active, "GET"))).mfaVerifiedAt);
  assert.ok((await mfa.confirmTotpSetup(account.id, totp.totpCode(pending.secret), current.sessionId)).error);
});

test("a stolen old session cannot enroll MFA or confirm an existing pending secret", async () => {
  const account = await user();
  const victim = await cookie(account);
  const stolen = await cookie(account);
  const stolenSession = await sessions.currentUser(request("/api/auth/session", undefined, stolen, "GET"));
  await db.userSession.update({ where: { id: stolenSession.sessionId }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
  const pending = await mfa.startTotpSetup(account.id);
  const code = totp.totpCode(pending.secret);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, stolen))).status, 401);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", { password: "incorrect" }, stolen))).status, 401);
  assert.equal((await confirmRoute.POST(request("/api/auth/2fa/confirm", { code }, stolen))).status, 400);
  assert.equal((await db.user.findUnique({ where: { id: account.id } })).totpEnabledAt, null);
  assert.ok(await sessions.currentUser(request("/api/auth/session", undefined, victim, "GET")));

  const authorized = await setupRoute.POST(request("/api/auth/2fa/setup", { password }, victim));
  assert.equal(authorized.status, 200);
  const setup = await authorized.json();
  assert.ok(setup.setupToken);
  const confirmed = await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken: setup.setupToken, code: totp.totpCode(setup.secret) }, victim));
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).backupCodes.length, 8);
  assert.ok((await sessions.currentUser(request("/api/auth/session", undefined, victim, "GET"))).mfaVerifiedAt);
  assert.equal(await sessions.currentUser(request("/api/auth/session", undefined, stolen, "GET")), null);
});

test("primary-authenticated setup tokens retain expiry and permit mandatory MFA enrollment", async () => {
  const account = await user({ role: "authority" });
  const initial = await login.POST(request("/api/auth/login", { identifier: account.username, password }));
  const { setupToken } = await initial.json();
  assert.ok(setupToken);
  const started = await setupRoute.POST(request("/api/auth/2fa/setup", { setupToken }));
  assert.equal(started.status, 200);
  const setup = await started.json();
  assert.equal(setup.setupToken, setupToken, "setup must not renew primary authentication");
  const originalNow = Date.now;
  Date.now = () => originalNow() + 301_000;
  try {
    assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", { setupToken }))).status, 401);
    assert.equal((await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken, code: "000000" }))).status, 401);
  } finally { Date.now = originalNow; }
  const completed = await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken, code: totp.totpCode(setup.secret) }));
  assert.equal(completed.status, 200);
  assert.ok(completed.cookies.get("deraak_session")?.value);
});

test("password changes invalidate setup proof and rotate an already disclosed pending secret", async () => {
  const account = await user();
  const session = await cookie(account);
  const first = await setupRoute.POST(request("/api/auth/2fa/setup", { password }, session));
  const pending = await first.json();
  assert.equal(first.status, 200);
  const nextPassword = `${password}-rotated`;
  const { hashPassword } = require("../src/lib/auth/password.ts");
  await db.user.update({ where: { id: account.id }, data: { passwordHash: await hashPassword(nextPassword) } });
  assert.equal((await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken: pending.setupToken, code: totp.totpCode(pending.secret) }, session))).status, 401);
  const restarted = await setupRoute.POST(request("/api/auth/2fa/setup", { password: nextPassword }, session));
  assert.equal(restarted.status, 200);
  const fresh = await restarted.json();
  assert.notEqual(fresh.secret, pending.secret);
  assert.equal((await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken: fresh.setupToken, code: totp.totpCode(fresh.secret) }, session))).status, 200);
});

test("Google-only enrollment requires fresh provider proof bound to the exact session", async () => {
  const account = await user({ passwordHash: null });
  const stale = await cookie(account);
  const staleSession = await sessions.currentUser(request("/api/auth/session", undefined, stale, "GET"));
  await db.userSession.update({ where: { id: staleSession.sessionId }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
  const merelyNew = await cookie(account);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, stale))).status, 401);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, merelyNew))).status, 401, "session age alone is not Google proof");
  const sub = randomBytes(16).toString("hex");
  await db.authIdentity.create({ data: { userId: account.id, provider: "google", providerAccountId: sub } });
  const originalExchange = google.exchangeGoogleCode;
  const previousId = process.env.GOOGLE_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "fixture-client";
  process.env.GOOGLE_CLIENT_SECRET = "fixture-secret";
  google.exchangeGoogleCode = async () => ({ ok: true, profile: { sub, email: null, emailVerified: false, name: null, picture: null } });
  let callback;
  try {
    const state = randomBytes(24).toString("base64url");
    const route = require("../src/app/api/auth/google/callback/route.ts");
    callback = await route.GET(request(`/api/auth/google/callback?state=${state}&code=fixture`, undefined, `deraak_google_state=${state}; deraak_google_return=security`, "GET"));
  } finally {
    google.exchangeGoogleCode = originalExchange;
    if (previousId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = previousId;
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
  }
  assert.equal(callback.status, 307);
  assert.equal(callback.headers.get("location"), `${origin}/#settings`);
  const freshSession = `deraak_session=${callback.cookies.get("deraak_session").value}`;
  const proof = `deraak_google_primary=${callback.cookies.get("deraak_google_primary").value}`;
  const authorized = `${freshSession}; ${proof}`;
  assert.equal((await setupRoute.GET(request("/api/auth/2fa/setup", undefined, authorized, "GET")).then((r) => r.json())).primaryAuthFresh, true);
  assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, `${merelyNew}; ${proof}`))).status, 401);
  const originalNow = Date.now;
  Date.now = () => originalNow() + 301_000;
  try { assert.equal((await setupRoute.POST(request("/api/auth/2fa/setup", {}, authorized))).status, 401); }
  finally { Date.now = originalNow; }
  const setupResponse = await setupRoute.POST(request("/api/auth/2fa/setup", {}, authorized));
  assert.equal(setupResponse.status, 200);
  const setup = await setupResponse.json();
  assert.equal((await confirmRoute.POST(request("/api/auth/2fa/confirm", { setupToken: setup.setupToken, code: totp.totpCode(setup.secret) }, authorized))).status, 200);
});

test("setup restarts cannot clear the second-factor failure lock", async () => {
  const account = await user();
  const pending = await mfa.startTotpSetup(account.id);
  for (let i = 0; i < 5; i++) assert.ok((await mfa.confirmTotpSetup(account.id, "xxxxxx")).error);
  await assert.rejects(mfa.startTotpSetup(account.id));
  assert.ok((await mfa.confirmTotpSetup(account.id, totp.totpCode(pending.secret))).error);
  assert.equal((await db.user.findUnique({ where: { id: account.id } })).totpFailCount, 5);
});

test("TOTP and recovery-code consumption are atomic, and older steps stay rejected", async () => {
  const account = await user();
  const step = Math.floor(Date.now() / 30_000);
  const enrolled = await enroll(account, step - 1);
  const nowCode = totp.totpCode(enrolled.secret, step);
  const results = await Promise.all([mfa.verifySecondFactor(account.id, nowCode), mfa.verifySecondFactor(account.id, nowCode)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal((await mfa.verifySecondFactor(account.id, totp.totpCode(enrolled.secret, step - 1))).ok, false);
  const backup = await Promise.all([mfa.verifySecondFactor(account.id, enrolled.backupCodes[0]), mfa.verifySecondFactor(account.id, enrolled.backupCodes[0])]);
  assert.equal(backup.filter((r) => r.ok).length, 1);
  assert.equal((await mfa.verifySecondFactor(account.id, nowCode)).ok, false, "using backup does not clear TOTP replay history");
});

test("disabling MFA requires the factor even with a correct password", async () => {
  const account = await user();
  const enrolled = await enroll(account);
  const session = await cookie(account, true);
  const denied = await disableRoute.POST(request("/api/auth/2fa/disable", { password }, session));
  assert.equal(denied.status, 400);
  assert.ok((await db.user.findUnique({ where: { id: account.id } })).totpEnabledAt);
  const allowed = await disableRoute.POST(request("/api/auth/2fa/disable", { password, code: enrolled.backupCodes[0] }, session));
  assert.equal(allowed.status, 200);
  assert.equal((await db.user.findUnique({ where: { id: account.id } })).totpEnabledAt, null);
});

test("MFA verification rejects a password revision changed during factor proof", async () => {
  const account = await user();
  const enrolled = await enroll(account);
  const challengeToken = await mfa.issueTotpChallenge(account.id, "verify");
  const original = mfa.verifySecondFactor;
  const { hashPassword } = require("../src/lib/auth/password.ts");
  const nextHash = await hashPassword(`${password}-changed`);
  mfa.verifySecondFactor = async (...args) => {
    const verified = await original(...args);
    assert.equal(verified.ok, true);
    await db.user.update({ where: { id: account.id }, data: { passwordHash: nextHash } });
    return verified;
  };
  try {
    const response = await verifyRoute.POST(request("/api/auth/2fa/verify", { challengeToken, code: enrolled.backupCodes[0] }));
    assert.equal(response.status, 401);
    assert.equal(response.cookies.get("deraak_session"), undefined);
    assert.equal(await db.userSession.count({ where: { userId: account.id } }), 0);
  } finally { mfa.verifySecondFactor = original; }
});

test("a password change invalidates an outstanding MFA challenge", async () => {
  const account = await user();
  await enroll(account);
  const challenge = await mfa.issueTotpChallenge(account.id, "verify");
  assert.equal((await mfa.readTotpChallenge(challenge, "verify")).uid, account.id);
  await db.user.update({ where: { id: account.id }, data: { passwordHash: "changed-in-fixture" } });
  assert.equal(await mfa.readTotpChallenge(challenge, "verify"), null);
});

test("Google-only accounts complete pending MFA without a password or URL token", async () => {
  const account = await user({ passwordHash: null });
  const enrolled = await enroll(account);
  const challenge = await mfa.issueTotpChallenge(account.id, "verify");
  const response = await pendingRoute.POST(request("/api/auth/2fa/pending", undefined, `deraak_mfa_pending=${challenge}`));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.needs2fa, true);
  const verified = await verifyRoute.POST(request("/api/auth/2fa/verify", { challengeToken: body.challengeToken, code: enrolled.backupCodes[0] }));
  assert.equal(verified.status, 200);
  assert.ok(verified.cookies.get("deraak_session")?.value);
  assert.equal(verified.cookies.get("deraak_mfa_pending")?.value, "");
});

test("Google identity takes precedence and a contact collision never links a local password account", async () => {
  const email = `collision-${randomBytes(5).toString("hex")}@example.invalid`;
  const local = await user({ contact: email, contactType: "email" });
  const profile = { sub: randomBytes(20).toString("hex"), email, emailVerified: true, name: "Google fixture", picture: null };
  const result = await identities.resolveGoogleUser(profile);
  assert.notEqual(result.user.id, local.id);
  assert.equal(result.user.contact, null);
  assert.equal(result.user.passwordHash, null);
  assert.equal(result.separateAccount, true);
  assert.equal((await identities.resolveGoogleUser(profile)).user.id, result.user.id);
  assert.equal(await db.authIdentity.count({ where: { userId: local.id } }), 0);
});

test("concurrent first Google logins create one provider identity", async () => {
  const profile = { sub: randomBytes(20).toString("hex"), email: null, emailVerified: false, name: null, picture: null };
  const results = await Promise.all([identities.resolveGoogleUser(profile), identities.resolveGoogleUser(profile)]);
  assert.equal(results[0].user.id, results[1].user.id);
  assert.equal(await db.authIdentity.count({ where: { provider: "google", providerAccountId: profile.sub } }), 1);
});

test("Google state is browser bound, expires at exchange, and is consumed once", async () => {
  const flow = await google.beginGoogleFlow();
  assert.equal(google.matchesGoogleState(flow.state, flow.state), true);
  assert.equal(google.matchesGoogleState(flow.state, ""), false);
  assert.equal(google.matchesGoogleState(flow.state, randomBytes(24).toString("base64url")), false);
  await db.oAuthFlow.update({ where: { id: flow.state }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
  const config = { clientId: "test", clientSecret: "test", redirectUri: `${origin}/api/auth/google/callback` };
  assert.equal((await google.exchangeGoogleCode(config, "unused", flow.state)).reason, "invalid-state");
  const current = await google.beginGoogleFlow();
  const original = globalThis.fetch;
  let exchanges = 0;
  globalThis.fetch = async () => { exchanges++; return new Response("{}", { status: 400 }); };
  try {
    const results = await Promise.all([google.exchangeGoogleCode(config, "unused", current.state), google.exchangeGoogleCode(config, "unused", current.state)]);
    assert.equal(exchanges, 1);
    assert.equal(results.filter((r) => r.reason === "invalid-state").length, 1);
  } finally { globalThis.fetch = original; }
});

test("Google start canonicalizes a secondary host before creating state or cookies", async () => {
  const previousId = process.env.GOOGLE_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  const previousOrigins = process.env.APP_PUBLIC_ORIGINS;
  const alias = "https://secondary-auth-test.invalid";
  process.env.GOOGLE_CLIENT_ID = "fixture-client";
  process.env.GOOGLE_CLIENT_SECRET = "fixture-secret";
  process.env.APP_PUBLIC_ORIGINS = `${origin},${alias}`;
  try {
    const route = require("../src/app/api/auth/google/start/route.ts");
    const before = await db.oAuthFlow.count();
    const redirect = await route.GET(new NextRequest(`${alias}/api/auth/google/start?intent=security&returnTo=https://untrusted.invalid`));
    assert.equal(redirect.headers.get("location"), `${origin}/api/auth/google/start?intent=security`);
    assert.equal(redirect.cookies.get("deraak_google_state"), undefined);
    assert.equal(await db.oAuthFlow.count(), before);
    const started = await route.GET(request("/api/auth/google/start?intent=security", undefined, undefined, "GET"));
    assert.equal(new URL(started.headers.get("location")).hostname, "accounts.google.com");
    assert.ok(started.cookies.get("deraak_google_state")?.value);
    assert.equal(started.cookies.get("deraak_google_return")?.value, "security");
    assert.equal(await db.oAuthFlow.count(), before + 1);
  } finally {
    if (previousId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = previousId;
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
    if (previousOrigins === undefined) delete process.env.APP_PUBLIC_ORIGINS; else process.env.APP_PUBLIC_ORIGINS = previousOrigins;
  }
});

test("Google OAuth start does not redirect-loop when Railway terminates TLS upstream", async () => {
  const previousId = process.env.GOOGLE_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "fixture-client";
  process.env.GOOGLE_CLIENT_SECRET = "fixture-secret";
  try {
    const route = require("../src/app/api/auth/google/start/route.ts");
    const upstreamRequest = new NextRequest(
      "http://auth-test.invalid/api/auth/google/start",
      { headers: { host: "auth-test.invalid" } }
    );
    const before = await db.oAuthFlow.count();
    const response = await route.GET(upstreamRequest);
    assert.equal(new URL(response.headers.get("location")).hostname, "accounts.google.com");
    assert.ok(response.cookies.get("deraak_google_state")?.value);
    assert.equal(await db.oAuthFlow.count(), before + 1);
  } finally {
    if (previousId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = previousId;
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
  }
});

test("Google start accepts canonical external Host behind Railway internal request URL", async () => {
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "fixture-client";
  process.env.GOOGLE_CLIENT_SECRET = "fixture-secret";
  try {
    const route = require("../src/app/api/auth/google/start/route.ts");
    const req = new NextRequest("http://railway-internal.invalid/api/auth/google/start", {
      headers: { host: new URL(origin).host, "x-forwarded-proto": "https" },
    });
    const response = await route.GET(req);
    assert.equal(new URL(response.headers.get("location")).hostname, "accounts.google.com");
    assert.ok(response.cookies.get("deraak_google_state")?.value);
  } finally {
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
  }
});

test("OTP database secret remains stable after module reload", async () => {
  const account = await user();
  const code = await capturedCode(() => codes.issueCode("phone-verify", "+967700000001", "+967700000001", "phone", account.id));
  delete require.cache[require.resolve("../src/lib/auth/codes.ts")];
  const restarted = require("../src/lib/auth/codes.ts");
  assert.equal((await restarted.verifyAndConsumeCode("phone-verify", "+967700000001", code, account.id)).ok, true);
});

test("production rejects console delivery without printing a code or invalidating an old one", async () => {
  const account = await user();
  const identifier = "+967700000002";
  const code = await capturedCode(() => codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
  const originalLog = console.log;
  let logs = 0;
  console.log = () => { logs++; };
  process.env.NODE_ENV = "production";
  try {
    assert.equal(codes.codeDeliveryAvailable("phone"), false);
    await assert.rejects(codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
    assert.equal(logs, 0);
  } finally { process.env.NODE_ENV = "test"; console.log = originalLog; }
  assert.equal((await codes.verifyAndConsumeCode("phone-verify", identifier, code, account.id)).ok, true);
});

test("OTP attempt budget and single-use hold under concurrency", async () => {
  const account = await user();
  const identifier = "+967700000003";
  const code = await capturedCode(() => codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
  const used = await Promise.all([codes.verifyAndConsumeCode("phone-verify", identifier, code, account.id), codes.verifyAndConsumeCode("phone-verify", identifier, code, account.id)]);
  assert.equal(used.filter((r) => r.ok).length, 1);
  await capturedCode(() => codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
  await Promise.all(Array.from({ length: 9 }, () => codes.verifyAndConsumeCode("phone-verify", identifier, "xxxxxx", account.id)));
  const record = await db.verificationCode.findFirst({ where: { identifier, userId: account.id, consumedAt: null } });
  assert.equal(record.attempts, 5);
});

test("reset request responses do not distinguish account existence", async () => {
  const account = await user({ contact: `reset-${randomBytes(6).toString("hex")}@example.invalid`, contactType: "email" });
  const originalLog = console.log;
  console.log = () => {};
  let found;
  try { found = await resetRoute.POST(request("/api/auth/password", { intent: "request", identifier: account.username })); }
  finally { console.log = originalLog; }
  const missing = await resetRoute.POST(request("/api/auth/password", { intent: "request", identifier: `missing_${randomBytes(6).toString("hex")}` }));
  assert.equal(found.status, missing.status);
  assert.deepEqual(await found.json(), await missing.json());
  const weakExisting = await resetRoute.POST(request("/api/auth/password", { intent: "confirm", identifier: account.username, code: "000000", newPassword: "short" }));
  const weakMissing = await resetRoute.POST(request("/api/auth/password", { intent: "confirm", identifier: "missing_weak_fixture", code: "000000", newPassword: "short" }));
  assert.equal(weakExisting.status, weakMissing.status);
  assert.deepEqual(await weakExisting.json(), await weakMissing.json());
});

test("weak reset password does not consume OTP; success revokes sessions and requires login", async () => {
  const account = await user({ contact: `reset-${randomBytes(6).toString("hex")}@example.invalid`, contactType: "email" });
  await enroll(account);
  const oldSession = await cookie(account, true);
  const code = await capturedCode(() => codes.issueCode("password-reset", account.contact, account.contact, "email", account.id));
  const weak = await resetRoute.POST(request("/api/auth/password", { intent: "confirm", identifier: account.username, code, newPassword: "short" }));
  assert.equal(weak.status, 400);
  const pending = await db.verificationCode.findFirst({ where: { purpose: "password-reset", userId: account.id, consumedAt: null } });
  assert.ok(pending);
  assert.equal(pending.attempts, 0);
  const reset = await resetRoute.POST(request("/api/auth/password", { intent: "confirm", identifier: account.username, code, newPassword: `${password}-new` }));
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).requiresLogin, true);
  assert.equal(reset.cookies.get("deraak_session")?.value, "");
  assert.equal(await sessions.currentUser(request("/api/auth/session", undefined, oldSession, "GET")), null);
  assert.ok((await db.user.findUnique({ where: { id: account.id } })).totpEnabledAt);
});

test("failed protected update rolls back OTP consumption", async () => {
  const account = await user();
  const identifier = "+967700000004";
  const code = await capturedCode(() => codes.issueCode("phone-verify", identifier, identifier, "phone", account.id));
  await assert.rejects(codes.verifyAndConsumeCode("phone-verify", identifier, code, account.id, async () => { throw new Error("synthetic rollback"); }));
  assert.equal((await codes.verifyAndConsumeCode("phone-verify", identifier, code, account.id)).ok, true);
});

test("session revocation updates the database and never silently swallows storage failures", async () => {
  const account = await user();
  const session = await cookie(account);
  await sessions.revokeSessionByToken(session.slice("deraak_session=".length));
  assert.equal(await sessions.currentUser(request("/api/auth/session", undefined, session, "GET")), null);
  await db.$executeRawUnsafe('ALTER TABLE "UserSession" RENAME TO "UserSessionUnavailable"');
  try { await assert.rejects(sessions.revokeAllUserSessions(account.id)); }
  finally { await db.$executeRawUnsafe('ALTER TABLE "UserSessionUnavailable" RENAME TO "UserSession"'); }
});

async function ownerFixture() {
  await db.ownerAccount.deleteMany({});
  const { hashPassword } = require("../src/lib/auth/password.ts");
  const owner = await db.ownerAccount.create({ data: { label: "Synthetic owner", passwordHash: await hashPassword(password) } });
  const ownerAuth = require("../src/lib/auth/owner-auth.ts");
  const req = request("/api/owner/auth", { password });
  const token = await ownerAuth.createOwnerSession(req, owner.id);
  const currentCookie = `deraak_owner=${token}`;
  const principal = await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET"));
  return { owner, ownerAuth, currentCookie, principal };
}

test("owner MFA stays opt-in and requires fresh password proof to enroll", async () => {
  const { owner, ownerAuth, currentCookie, principal } = await ownerFixture();
  const auth = require("../src/app/api/owner/auth/route.ts");
  const manage = require("../src/app/api/owner/2fa/route.ts");
  const initial = await auth.POST(request("/api/owner/auth", { password }));
  assert.equal((await initial.json()).ok, true);
  assert.ok(initial.cookies.get("deraak_owner").value);
  assert.equal(principal.mfaEnabled, false);
  assert.equal((await manage.POST(request("/api/owner/2fa", { action: "setup" }, currentCookie))).status, 400);
  const started = await manage.POST(request("/api/owner/2fa", { action: "setup", password }, currentCookie));
  assert.equal(started.status, 200);
  const data = await started.json();
  assert.ok(data.secret && data.otpauth);
  assert.equal((await db.ownerAccount.findUnique({ where: { id: owner.id } })).totpEnabledAt, null, "scanning alone does not enable MFA");
  const confirmed = await manage.POST(request("/api/owner/2fa", { action: "confirm", code: totp.totpCode(data.secret) }, currentCookie));
  const enabled = await confirmed.json();
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.backupCodes.length, 8);
  assert.equal((await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET"))).mfaEnabled, true);
  assert.equal((await manage.POST(request("/api/owner/2fa", { action: "setup", password }, currentCookie))).status, 409);
});

test("enrolled owner logins require TOTP and legacy sessions lose privileged access", async () => {
  const { owner, ownerAuth, currentCookie, principal } = await ownerFixture();
  const ownerMfa = require("../src/lib/auth/owner-mfa.ts");
  const auth = require("../src/app/api/owner/auth/route.ts");
  const verify = require("../src/app/api/owner/2fa/verify/route.ts");
  const old = `deraak_owner=${await ownerAuth.createOwnerSession(request("/api/owner/auth", {}), owner.id)}`;
  const setup = await ownerMfa.startOwnerMfa(owner.id);
  const enrolled = await ownerMfa.confirmOwnerMfa(owner.id, totp.totpCode(setup.secret), principal.sessionId);
  assert.equal(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, old, "GET")), null);
  const login = await auth.POST(request("/api/owner/auth", { password }));
  const challenge = await login.json();
  assert.equal(challenge.needs2fa, true);
  assert.equal(login.cookies.get("deraak_owner").value, "");
  const result = await verify.POST(request("/api/owner/2fa/verify", { challengeToken: challenge.challengeToken, code: enrolled.backupCodes[0] }));
  assert.equal(result.status, 200);
  assert.ok(result.cookies.get("deraak_owner").value);
  const unverified = `deraak_owner=${await ownerAuth.createOwnerSession(request("/api/owner/auth", {}), owner.id)}`;
  assert.equal(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, unverified, "GET")), null);
  assert.ok(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET")));
});

test("owner TOTP and backup codes are atomic and cannot overwrite an active factor", async () => {
  const { owner, principal } = await ownerFixture();
  const ownerMfa = require("../src/lib/auth/owner-mfa.ts");
  const setup = await ownerMfa.startOwnerMfa(owner.id);
  const step = Math.floor(Date.now() / 30_000);
  const enrolled = await ownerMfa.confirmOwnerMfa(owner.id, totp.totpCode(setup.secret, step - 1), principal.sessionId);
  await assert.rejects(ownerMfa.startOwnerMfa(owner.id));
  const current = totp.totpCode(setup.secret, step);
  const results = await Promise.all([ownerMfa.verifyOwnerFactor(owner.id, current), ownerMfa.verifyOwnerFactor(owner.id, current)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  const backups = await Promise.all([ownerMfa.verifyOwnerFactor(owner.id, enrolled.backupCodes[0]), ownerMfa.verifyOwnerFactor(owner.id, enrolled.backupCodes[0])]);
  assert.equal(backups.filter((r) => r.ok).length, 1);
  assert.equal((await ownerMfa.verifyOwnerFactor(owner.id, current)).ok, false);
});

test("owner password changes require the active factor and invalidate sessions and challenges atomically", async () => {
  const { owner, ownerAuth, currentCookie, principal } = await ownerFixture();
  const ownerMfa = require("../src/lib/auth/owner-mfa.ts");
  const passwordRoute = require("../src/app/api/owner/password/route.ts");
  const setup = await ownerMfa.startOwnerMfa(owner.id);
  const enrolled = await ownerMfa.confirmOwnerMfa(owner.id, totp.totpCode(setup.secret), principal.sessionId);
  const challenge = await ownerMfa.issueOwnerMfaChallenge(owner.id);
  const body = { currentPassword: password, newPassword: `${password}-owner-new` };
  assert.equal((await passwordRoute.POST(request("/api/owner/password", body, currentCookie))).status, 400);
  assert.equal((await passwordRoute.POST(request("/api/owner/password", { ...body, code: enrolled.backupCodes[0] }, currentCookie))).status, 200);
  assert.equal(await ownerMfa.readOwnerMfaChallenge(challenge), null);
  assert.equal(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET")), null);
});

test("owner factor disable requires password and factor; explicit recovery retains the account", async () => {
  const { owner, ownerAuth, currentCookie, principal } = await ownerFixture();
  const ownerMfa = require("../src/lib/auth/owner-mfa.ts");
  const manage = require("../src/app/api/owner/2fa/route.ts");
  const setup = await ownerMfa.startOwnerMfa(owner.id);
  const enrolled = await ownerMfa.confirmOwnerMfa(owner.id, totp.totpCode(setup.secret), principal.sessionId);
  assert.equal((await manage.POST(request("/api/owner/2fa", { action: "disable", password }, currentCookie))).status, 400);
  assert.equal((await manage.POST(request("/api/owner/2fa", { action: "disable", password, code: enrolled.backupCodes[0] }, currentCookie))).status, 200);
  assert.ok(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET")));
  const again = await ownerMfa.startOwnerMfa(owner.id);
  await ownerMfa.confirmOwnerMfa(owner.id, totp.totpCode(again.secret), principal.sessionId);
  await ownerMfa.disableOwnerMfa(owner.id); // same transaction used by the explicit server recovery command
  const recovered = await db.ownerAccount.findUnique({ where: { id: owner.id } });
  assert.equal(recovered.passwordHash, owner.passwordHash);
  assert.equal(recovered.totpEnabledAt, null);
  assert.equal(await db.ownerBackupCode.count({ where: { ownerId: owner.id } }), 0);
  assert.equal(await ownerAuth.ownerFromRequest(request("/api/owner/session", undefined, currentCookie, "GET")), null);
});
