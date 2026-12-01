import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));

// Execute the actual route functions with a deterministic transactional persistence
// boundary. No network, real victim records, credentials, or production DB are used.
function loadTs(relative, mocks = {}, cache = new Map()) {
  const filename = path.resolve(root, relative);
  if (cache.has(filename)) return cache.get(filename);
  const code = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  cache.set(filename, compiledModule.exports);
  const localRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith("@/")) {
      const base = `src/${name.slice(2)}`;
      return loadTs(existsSync(path.resolve(root, `${base}.ts`)) ? `${base}.ts` : `${base}/index.ts`, mocks, cache);
    }
    return require(name);
  };
  new Function("require", "module", "exports", code)(localRequire, compiledModule, compiledModule.exports);
  cache.set(filename, compiledModule.exports);
  return compiledModule.exports;
}

const key = "12".repeat(32);
const strangerKey = "ab".repeat(32);
const hashes = (value) => [`current:${value}`, `legacy:${value}`];

function fixtureDatabase(files = []) {
  const state = { files: structuredClone(files), custody: [] };
  let inTransaction = false;
  let failAudit = false;
  const selected = (record, select) => select ? Object.fromEntries(Object.keys(select).filter((field) => select[field]).map((field) => [field, record[field]])) : { ...record };
  const matches = (row, where) => (!where.id || row.id === where.id) && (!where.vaultKeyHash || (typeof where.vaultKeyHash === "string" ? row.vaultKeyHash === where.vaultKeyHash : where.vaultKeyHash.in.includes(row.vaultKeyHash)));
  const db = {
    evidenceFile: {
      async findFirst({ where, select }) { const row = state.files.find((item) => matches(item, where)); return row ? selected(row, select) : null; },
      async findMany({ where, select }) { return state.files.filter((row) => matches(row, where)).map((row) => selected(row, select)); },
      async count({ where }) { assert.equal(inTransaction, true, "quota must be read in the insertion transaction"); return state.files.filter((row) => matches(row, where)).length; },
      async create({ data, select }) {
        assert.equal(inTransaction, true, "intake must be transactional");
        const row = { ...data, id: `evidence-${state.files.length + 1}`, uploadedAt: new Date("2026-12-01T00:00:00Z") };
        state.files.push(row);
        return selected(row, select);
      },
      async deleteMany({ where }) {
        assert.equal(inTransaction, true, "deletion must be transactional");
        const before = state.files.length;
        state.files = state.files.filter((row) => !matches(row, where));
        return { count: before - state.files.length };
      },
    },
    evidenceCustodyEvent: {
      async create({ data }) {
        if (failAudit) throw new Error("fixture-audit-failure");
        state.custody.push({ ...data });
        return data;
      },
    },
    blackmailReport: { async findFirst() { return null; } },
    async $transaction(work) {
      const before = structuredClone(state);
      inTransaction = true;
      try { return await work(db); }
      catch (error) { Object.assign(state, before); throw error; }
      finally { inTransaction = false; }
    },
  };
  return { db, state, failAudit: () => { failAudit = true; } };
}

function mocks(db, overrides = {}) {
  return {
    "@/lib/db": { db },
    "@/lib/blackmail/rate-limit": { checkVaultRate: async () => ({ allowed: true }), checkTrackRate: async () => ({ allowed: true }) },
    "@/lib/blackmail/crypto": {
      lookupHashes: hashes,
      sha256Hex: (value) => hashes(value)[0],
      vaultKeyFrom: (request) => /^[a-f0-9]{64}$/i.test(request.headers.get("x-vault-key") ?? "") ? request.headers.get("x-vault-key") : null,
    },
    "@/lib/auth/ip": { getIP: () => "fixture" },
    "@/lib/auth/session": { currentUser: async () => null },
    ...overrides,
  };
}

function ownFile() {
  return { id: "owned", vaultKeyHash: hashes(key)[1], fileName: "fixture.txt", mimeType: "text/plain", data: new Uint8Array([65]), encVersion: 0 };
}
function deleteRequest(vaultKey = key) {
  return new Request("https://fixture.test/api/blackmail/evidence/owned", { method: "DELETE", headers: { "x-vault-key": vaultKey } });
}
const params = { params: Promise.resolve({ id: "owned" }) };

test("unauthorized deletion neither removes the evidence nor forges its custody", async () => {
  const fixture = fixtureDatabase([ownFile()]);
  const route = loadTs("src/app/api/blackmail/evidence/[id]/route.ts", mocks(fixture.db));
  const response = await route.DELETE(deleteRequest(strangerKey), params);
  assert.equal(response.status, 404);
  assert.equal(fixture.state.files.length, 1);
  assert.equal(fixture.state.custody.length, 0);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("authorized legacy-key delete commits exactly one custody event", async () => {
  const fixture = fixtureDatabase([ownFile()]);
  const route = loadTs("src/app/api/blackmail/evidence/[id]/route.ts", mocks(fixture.db));
  assert.equal((await route.DELETE(deleteRequest(), params)).status, 200);
  assert.equal(fixture.state.files.length, 0);
  assert.deepEqual(fixture.state.custody, [{ evidenceId: "owned", vaultKeyHash: hashes(key)[1], action: "delete" }]);
  assert.equal((await route.DELETE(deleteRequest(), params)).status, 404);
  assert.equal(fixture.state.custody.length, 1);
});

test("failed custody write rolls back deletion instead of losing unrecorded evidence", async (t) => {
  t.mock.method(console, "error", () => {});
  const fixture = fixtureDatabase([ownFile()]);
  fixture.failAudit();
  const route = loadTs("src/app/api/blackmail/evidence/[id]/route.ts", mocks(fixture.db));
  assert.equal((await route.DELETE(deleteRequest(), params)).status, 500);
  assert.equal(fixture.state.files.length, 1);
  assert.equal(fixture.state.custody.length, 0);
});

function linkUpload(extra = {}, headers = {}) {
  const form = new FormData();
  form.set("category", "رابط");
  form.set("linkUrl", "https://example.com/evidence");
  for (const [name, value] of Object.entries(extra)) form.set(name, value);
  return new Request("https://fixture.test/api/blackmail/evidence", { method: "POST", headers: { "x-vault-key": key, ...headers }, body: form });
}

test("link intake is audited atomically and legacy-key files count toward the quota", async () => {
  const fixture = fixtureDatabase();
  const route = loadTs("src/app/api/blackmail/evidence/route.ts", mocks(fixture.db));
  const response = await route.POST(linkUpload());
  assert.equal(response.status, 201);
  assert.equal(fixture.state.custody[0].action, "intake");
  const limit = loadTs("src/lib/blackmail/constants.ts").VAULT_MAX_FILES_PER_KEY;
  fixture.state.files = Array.from({ length: limit }, (_, i) => ({ ...ownFile(), id: `legacy-${i}` }));
  assert.equal((await route.POST(linkUpload())).status, 400);
  assert.equal(fixture.state.files.length, limit);
  assert.equal(fixture.state.custody.length, 1);
});

test("failed intake audit rolls back the new link", async (t) => {
  t.mock.method(console, "error", () => {});
  const fixture = fixtureDatabase();
  fixture.failAudit();
  const route = loadTs("src/app/api/blackmail/evidence/route.ts", mocks(fixture.db));
  assert.equal((await route.POST(linkUpload())).status, 500);
  assert.equal(fixture.state.files.length, 0);
});

test("report references require report ownership or its tracking capability", async () => {
  const fixture = fixtureDatabase();
  fixture.db.blackmailReport.findFirst = async () => ({ ownerId: "someone-else", accessHash: hashes("ABCD-EFGH")[0] });
  const route = loadTs("src/app/api/blackmail/evidence/route.ts", mocks(fixture.db));
  assert.equal((await route.POST(linkUpload({ reportRef: "AB-ABCDEF" }))).status, 403);
  assert.equal(fixture.state.files.length, 0);
  assert.equal((await route.POST(linkUpload({ reportRef: "AB-ABCDEF" }, { "x-report-code": "ABCD-EFGH" }))).status, 201);
  assert.equal(fixture.state.files[0].reportRef, "AB-ABCDEF");
});

test("oversized multipart is rejected before parsing or database insertion", async () => {
  const fixture = fixtureDatabase();
  const route = loadTs("src/app/api/blackmail/evidence/route.ts", mocks(fixture.db));
  const response = await route.POST(new Request("https://fixture.test/api/blackmail/evidence", {
    method: "POST", headers: { "x-vault-key": key, "content-type": "multipart/form-data; boundary=fixture", "content-length": "99999999" }, body: "fixture",
  }));
  assert.equal(response.status, 413);
  assert.equal(fixture.state.files.length, 0);
});

test("tracking accepts secrets in POST body and retires secret-bearing GET", async () => {
  let reads = 0;
  const db = {
    blackmailReport: { async findFirst({ where }) {
      reads += 1;
      if (where.reference !== "AB-ABCDEF" || !where.accessHash.in.includes(hashes("ABCD-EFGH")[0])) return null;
      return { reference: "AB-ABCDEF", status: "received", category: "fixture", platform: "fixture", createdAt: new Date(), riskJson: null, timelineJson: "[]", messagesJson: "[]" };
    } },
    assistanceRequest: { findFirst: async () => null },
  };
  const route = loadTs("src/app/api/blackmail/track/route.ts", mocks(db));
  const old = await route.GET(new Request("https://fixture.test/api/blackmail/track?ref=AB-ABCDEF&code=ABCD-EFGH"));
  assert.equal(old.status, 405);
  assert.equal(reads, 0);
  const response = await route.POST(new Request("https://fixture.test/api/blackmail/track", {
    method: "POST", body: JSON.stringify({ ref: "AB-ABCDEF", code: "ABCD-EFGH" }), headers: { "Content-Type": "application/json" },
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).reference, "AB-ABCDEF");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const invalid = await route.POST(new Request("https://fixture.test/api/blackmail/track", { method: "POST", body: "invalid-json" }));
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get("cache-control"), "private, no-store");
});

test("tracking and attachment linking refuse verification when the shared budget is unavailable", async () => {
  const fixture = fixtureDatabase();
  const rate = { checkVaultRate: async () => ({ allowed: true }), checkTrackRate: async () => ({ allowed: false, unavailable: true, retryAfterSec: 30 }) };
  const dependencies = mocks(fixture.db, { "@/lib/blackmail/rate-limit": rate });
  const track = loadTs("src/app/api/blackmail/track/route.ts", dependencies);
  const response = await track.POST(new Request("https://fixture.test/api/blackmail/track", { method: "POST", body: JSON.stringify({ ref: "AB-ABCDEF", code: "ABCD-EFGH" }) }));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "30");
  const evidence = loadTs("src/app/api/blackmail/evidence/route.ts", dependencies);
  assert.equal((await evidence.POST(linkUpload({ reportRef: "AB-ABCDEF" }, { "x-report-code": "ABCD-EFGH" }))).status, 503);
  assert.equal(fixture.state.files.length, 0);
});
