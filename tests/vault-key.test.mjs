import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { webcrypto } from "node:crypto";

let moduleSequence = 0;
async function freshModule(path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const js = stripTypeScriptTypes(source, { mode: "strip" });
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}#${moduleSequence++}`);
}

function browser(t, storage, crypto = webcrypto, sessionStorage = memoryStorage()) {
  for (const [name, value] of Object.entries({ localStorage: storage, sessionStorage, window: new EventTarget(), crypto })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
}

function memoryStorage(initial = null) {
  const values = new Map(initial === null ? [] : [["deraak_ab_vault_key_v1", initial]]);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
    entries: () => [...values.entries()],
  };
}

test("blocked storage keeps one strong key across list/upload/download and rotation", async (t) => {
  browser(t, { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
  const vault = await freshModule("../src/lib/blackmail/vault-key.ts");
  const key = vault.getVaultKey();
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(vault.getVaultKey(), key);
  assert.equal(vault.isVaultKeyPersisted(), false);
  const next = vault.regenerateVaultKey();
  assert.notEqual(next, key);
  assert.equal(vault.getVaultKey(), next);
});

test("failed write retains exactly the generated key, not a replacement", async (t) => {
  let generated = 0;
  browser(t, { getItem: () => null, setItem() { throw new Error("quota"); } }, {
    getRandomValues(bytes) { generated += 1; return bytes.fill(generated); },
  });
  const vault = await freshModule("../src/lib/blackmail/vault-key.ts");
  assert.equal(vault.getVaultKey(), "01".repeat(32));
  assert.equal(vault.getVaultKey(), "01".repeat(32));
  assert.equal(generated, 1);
});

test("existing keys retain exact case and import/export survives a new page session", async (t) => {
  const key = "Ab".repeat(32);
  browser(t, memoryStorage(key));
  const vault = await freshModule("../src/lib/blackmail/vault-key.ts");
  assert.equal(vault.getVaultKey(), key);
  assert.equal(vault.isVaultKeyPersisted(), true);
  const backup = vault.exportVaultKey();
  assert.equal(vault.parseVaultBackup(backup), key);
  vault.regenerateVaultKey();
  vault.importVaultKey(backup);
  const reloaded = await freshModule("../src/lib/blackmail/vault-key.ts");
  assert.equal(reloaded.getVaultKey(), key);
  assert.throws(() => vault.importVaultKey('{"version":2,"key":"bad"}'));
  assert.equal(vault.getVaultKey(), key);
});

test("missing secure randomness refuses creation instead of falling back", async (t) => {
  browser(t, memoryStorage(), undefined);
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  const vault = await freshModule("../src/lib/blackmail/vault-key.ts");
  assert.throws(() => vault.getVaultKey(), /HTTPS/);
});

test("key switches notify all views; storage removal retains session access", async (t) => {
  browser(t, memoryStorage());
  const vault = await freshModule("../src/lib/blackmail/vault-key.ts");
  let notifications = 0;
  const unsubscribe = vault.subscribeVaultKey(() => { notifications += 1; });
  const imported = "cd".repeat(32);
  vault.importVaultKey(imported);
  assert.equal(notifications, 1);
  const event = new Event("storage");
  Object.assign(event, { key: "deraak_ab_vault_key_v1", newValue: null });
  window.dispatchEvent(event);
  assert.equal(vault.getVaultKey(), imported);
  assert.equal(vault.isVaultKeyPersisted(), false);
  assert.equal(notifications, 2);
  unsubscribe();
  vault.regenerateVaultKey();
  assert.equal(notifications, 2);
});

test("report retry key is stable only for the same intended payload", async (t) => {
  browser(t, memoryStorage());
  const { submissionAttempt } = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { category: "threat", description: "fixture" };
  const first = await submissionAttempt(payload, null, "report-form");
  assert.match(first.idempotencyKey, /^[a-f0-9]{64}$/);
  assert.equal(await submissionAttempt({ ...payload }, first, "report-form"), first);
  assert.notEqual((await submissionAttempt({ ...payload, description: "changed" }, first, "report-form")).idempotencyKey, first.idempotencyKey);
});

test("a reload restores the same retry capability without persisting the narrative", async (t) => {
  const session = memoryStorage();
  browser(t, memoryStorage(), webcrypto, session);
  const firstPage = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { category: "threat", description: "private fixture narrative", contactValue: "fixture@example.test" };
  const first = await firstPage.submissionAttempt(payload, null, "assistant");
  const entries = session.entries();
  assert.equal(entries.length, 1);
  const record = JSON.parse(entries[0][1]);
  assert.deepEqual(Object.keys(record).sort(), ["createdAt", "fingerprint", "idempotencyKey"]);
  assert.match(record.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(entries[0][1].includes(payload.description), false);
  assert.equal(entries[0][1].includes(payload.contactValue), false);
  const reloaded = await freshModule("../src/lib/blackmail/submission-key.ts");
  const retry = await reloaded.submissionAttempt({ ...payload }, null, "assistant");
  assert.deepEqual(retry, first);
});

test("request scopes and explicit new requests cannot reuse another receipt", async (t) => {
  const session = memoryStorage();
  browser(t, memoryStorage(), webcrypto, session);
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { description: "fixture" };
  const scopes = ["report-form", "assistant", "assistance"];
  const original = await Promise.all(scopes.map((scope) => helper.submissionAttempt(payload, null, scope)));
  assert.equal(new Set(original.map((attempt) => attempt.idempotencyKey)).size, 3);
  helper.clearSubmissionAttempt("assistance");
  assert.equal(session.entries().length, 2);
  const next = await helper.submissionAttempt(payload, null, "assistance");
  assert.notEqual(next.idempotencyKey, original[2].idempotencyKey);
  const reloaded = await freshModule("../src/lib/blackmail/submission-key.ts");
  assert.equal((await reloaded.submissionAttempt(payload, null, "assistant")).idempotencyKey, original[1].idempotencyKey);
});

test("an expired retry keeps its key for the server tombstone, including after reload or clock changes", async (t) => {
  const session = memoryStorage();
  browser(t, memoryStorage(), webcrypto, session);
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const payload = { description: "fixture" };
  const first = await helper.submissionAttempt(payload, null, "report-form");
  now += helper.SUBMISSION_RETRY_WINDOW_MS - 1;
  assert.equal((await helper.submissionAttempt(payload, null, "report-form")).idempotencyKey, first.idempotencyKey);
  now += 1;
  const expired = await helper.submissionAttempt(payload, first, "report-form");
  assert.equal(expired.idempotencyKey, first.idempotencyKey, "24h must not turn a lost-response retry into a new report");
  now += 7 * helper.SUBMISSION_RETRY_WINDOW_MS;
  const reloaded = await freshModule("../src/lib/blackmail/submission-key.ts");
  assert.equal((await reloaded.submissionAttempt(payload, null, "report-form")).idempotencyKey, first.idempotencyKey);
  now = first.createdAt - 1;
  const clockChanged = await freshModule("../src/lib/blackmail/submission-key.ts");
  assert.equal((await clockChanged.submissionAttempt(payload, null, "report-form")).idempotencyKey, first.idempotencyKey);
  clockChanged.clearSubmissionAttempt("report-form");
  assert.notEqual((await clockChanged.submissionAttempt(payload, null, "report-form")).idempotencyKey, first.idempotencyKey, "explicit new intent permits a new key");
});

test("malformed retry storage is rejected without retaining any narrative", async (t) => {
  const session = memoryStorage();
  browser(t, memoryStorage(), webcrypto, session);
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { description: "fixture" };
  const first = await helper.submissionAttempt(payload, null, "report-form");
  const key = session.entries()[0][0];
  for (const invalid of ["{broken", JSON.stringify({ ...first, createdAt: "invalid" }), JSON.stringify({ ...first, idempotencyKey: "bad" })]) {
    session.setItem(key, invalid);
    const reloaded = await freshModule("../src/lib/blackmail/submission-key.ts");
    assert.notEqual((await reloaded.submissionAttempt(payload, null, "report-form")).idempotencyKey, first.idempotencyKey);
  }
});

test("explicit new intent survives failed storage removal and preserves saved tracking codes", async (t) => {
  const backing = memoryStorage();
  let writesBlocked = false;
  const session = {
    getItem: backing.getItem,
    setItem(key, value) { if (writesBlocked) throw new Error("blocked"); backing.setItem(key, value); },
    removeItem() { throw new Error("blocked"); },
  };
  browser(t, memoryStorage(), webcrypto, session);
  backing.setItem("deraak:track-prefill", "saved synthetic tracking codes");
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { description: "fixture" };
  const first = await helper.submissionAttempt(payload, null, "assistance");
  writesBlocked = true;
  helper.clearSubmissionAttempt("assistance");
  const next = await helper.submissionAttempt(payload, null, "assistance");
  assert.notEqual(next.idempotencyKey, first.idempotencyKey);
  assert.equal((await helper.submissionAttempt(payload, null, "assistance")).idempotencyKey, next.idempotencyKey);
  assert.equal(backing.getItem("deraak:track-prefill"), "saved synthetic tracking codes");
});

test("blocked session storage keeps concurrent page retries stable", async (t) => {
  const blocked = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  browser(t, memoryStorage(), webcrypto, blocked);
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  const payload = { description: "fixture" };
  const [first, concurrent] = await Promise.all([
    helper.submissionAttempt(payload, null, "assistance"),
    helper.submissionAttempt(payload, null, "assistance"),
  ]);
  assert.equal(first.idempotencyKey, concurrent.idempotencyKey);
  assert.equal((await helper.submissionAttempt(payload, null, "assistance")).idempotencyKey, first.idempotencyKey);
  helper.clearSubmissionAttempt("assistance");
  assert.notEqual((await helper.submissionAttempt(payload, null, "assistance")).idempotencyKey, first.idempotencyKey);
});

test("reset cancels an unfinished digest and absent secure crypto fails closed", async (t) => {
  let release;
  browser(t, memoryStorage(), {
    getRandomValues: (bytes) => webcrypto.getRandomValues(bytes),
    subtle: { digest: (...args) => new Promise((resolve) => { release = async () => resolve(await webcrypto.subtle.digest(...args)); }) },
  });
  const helper = await freshModule("../src/lib/blackmail/submission-key.ts");
  const pending = helper.submissionAttempt({ description: "fixture" }, null, "assistant");
  const rejection = assert.rejects(pending, /أُلغيت/);
  helper.clearSubmissionAttempt("assistant");
  await release();
  await rejection;
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  await assert.rejects(helper.submissionAttempt({}, null, "assistant"), /HTTPS/);
});
