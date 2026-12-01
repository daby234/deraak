import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);

/** Run component event handlers with React-shaped state/effects and fake I/O.
 * API authorization remains tested separately against the actual route/service.
 */
function harness(file, name, props) {
  const slots = [];
  const effects = [];
  const cleanups = new Map();
  let cursor = 0;
  let tree;
  const calls = [];
  const responses = [];
  const redirects = [];
  const listeners = new Map();
  const clipboard = [];
  const unchanged = (old, deps) => old && deps && old.length === deps.length && old.every((v, i) => Object.is(v, deps[i]));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback(callback, deps) {
      const index = cursor++;
      if (!slots[index] || !unchanged(slots[index].deps, deps)) slots[index] = { callback, deps };
      return slots[index].callback;
    },
    useEffect(effect, deps) {
      const index = cursor++;
      if (!slots[index] || !unchanged(slots[index].deps, deps)) {
        slots[index] = { deps };
        effects.push(() => { cleanups.get(index)?.(); cleanups.set(index, effect()); });
      }
    },
  };
  const source = readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const localRequire = id => id === "react" ? hooks :
    id === "@/components/shield-logo" ? { CyberShieldLogo: () => null } : require(id);
  const testModule = { exports: {} };
  const fakeWindow = {
    location: { origin: "https://app.test", assign: url => redirects.push(url) },
    addEventListener: (event, listener) => listeners.set(event, listener),
    removeEventListener: event => listeners.delete(event),
  };
  const fetch = async (url, options) => {
    calls.push({ url, options });
    assert.ok(responses.length, "Every UI request must have an explicit fixture");
    const response = responses.shift();
    return { ok: (response.status ?? 200) < 400, status: response.status ?? 200, json: async () => response.body };
  };
  new Function("require", "module", "exports", "window", "navigator", "fetch", outputText)(
    localRequire, testModule, testModule.exports, fakeWindow,
    { clipboard: { writeText: async text => clipboard.push(text) } }, fetch,
  );
  const Component = testModule.exports[name];
  const render = () => {
    cursor = 0;
    tree = Component(props);
    if (tree && typeof tree.type === "function") tree = tree.type(tree.props);
    while (effects.length) effects.shift()();
    return tree;
  };
  const all = predicate => {
    const matches = [];
    const visit = node => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== "object" || !node.props) return;
      if (predicate(node)) matches.push(node);
      visit(node.props.children);
    };
    visit(tree);
    return matches;
  };
  return {
    calls, responses, redirects, listeners, clipboard, render, all,
    async flush() { await new Promise(resolve => setTimeout(resolve, 5)); render(); },
    input(predicate, value) {
      const field = all(node => node.type === "input" && predicate(node.props))[0];
      assert.ok(field, "Expected input");
      field.props.onChange({ target: { value } });
      render();
    },
    async submit() {
      const form = all(node => node.type === "form")[0];
      assert.ok(form, "Expected form");
      await form.props.onSubmit({ preventDefault() {} });
      render();
    },
    click(label) {
      const button = all(node => node.type === "button" && node.props.children === label)[0];
      assert.ok(button, "Expected button " + label);
      button.props.onClick();
      render();
    },
    unmount() { for (const cleanup of cleanups.values()) cleanup?.(); },
  };
}

test("owner login waits for the second factor before navigation and clears the password", async () => {
  const ui = harness("src/components/owner/owner-modal.tsx", "OwnerModal", { open: true, onClose() {} });
  ui.render(); ui.render();
  ui.input(props => props.type === "password", "Synthetic-owner-password-123");
  ui.responses.push({ body: { needs2fa: true, challengeToken: "synthetic-challenge" } });
  await ui.submit();
  assert.equal(ui.redirects.length, 0);
  assert.equal(ui.all(node => node.type === "input" && node.props.type === "password").length, 0);
  ui.input(props => props.autoComplete === "one-time-code", "123456");
  ui.responses.push({ body: { ok: true } });
  await ui.submit();
  assert.deepEqual(ui.redirects, ["https://app.test/owner"]);
  assert.equal(ui.calls[1].url, "/api/owner/2fa/verify");
  assert.deepEqual(JSON.parse(ui.calls[1].options.body), { challengeToken: "synthetic-challenge", code: "123456" });
  assert.ok(!ui.calls[1].options.body.includes("Synthetic-owner-password"));
  ui.unmount();
});

test("invalid owner second factors keep the challenge and show an error without opening the portal", async () => {
  const ui = harness("src/components/owner/owner-modal.tsx", "OwnerModal", { open: true, onClose() {} });
  ui.render(); ui.render();
  ui.input(props => props.type === "password", "Synthetic-owner-password-123");
  ui.responses.push({ body: { needs2fa: true, challengeToken: "synthetic-challenge" } });
  await ui.submit();
  ui.input(props => props.autoComplete === "one-time-code", "000000");
  ui.responses.push({ status: 401, body: { error: "رمز غير صحيح" } });
  await ui.submit();
  assert.equal(ui.redirects.length, 0);
  assert.equal(ui.all(node => node.props.role === "alert")[0].props.children, "رمز غير صحيح");
  ui.click("العودة إلى كلمة المرور");
  const input = ui.all(node => node.type === "input")[0];
  assert.equal(input.props.type, "password");
  assert.equal(input.props.value, "");
  ui.unmount();
});

test("an unenrolled owner keeps the existing password-only login", async () => {
  const ui = harness("src/components/owner/owner-modal.tsx", "OwnerModal", { open: true, onClose() {} });
  ui.render(); ui.render();
  ui.input(props => props.type === "password", "Synthetic-owner-password-123");
  ui.responses.push({ body: { ok: true } });
  await ui.submit();
  assert.deepEqual(ui.redirects, ["https://app.test/owner"]);
  assert.equal(ui.calls.length, 1);
  ui.unmount();
});

test("owner MFA enrollment is explicit, retains backup codes until acknowledgement and supports protected disable", async () => {
  const states = [], pending = [], busy = [];
  const ui = harness("src/components/owner/owner-mfa.tsx", "OwnerMfa", {
    onStatusChange: value => states.push(value),
    onPendingBackupChange: value => pending.push(value),
    onBusyChange: value => busy.push(value),
  });
  ui.responses.push({ body: { enabled: false, backupCodesRemaining: 0 } });
  ui.render();
  await ui.flush();
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].options.method, undefined);
  assert.deepEqual(states, [false]);
  ui.input(props => props.type === "password", "Synthetic-owner-password-123");
  ui.responses.push({ body: { secret: "SYNTHETICKEY", otpauth: "otpauth://totp/Synthetic?secret=SYNTHETICKEY" } });
  await ui.submit();
  assert.deepEqual(states, [false], "Setup must not claim activation");
  assert.equal(JSON.parse(ui.calls[1].options.body).action, "setup");
  ui.input(props => props.autoComplete === "one-time-code", "123456");
  ui.responses.push({ body: { enabled: true, backupCodes: ["CODE-1111", "CODE-2222"] } });
  await ui.submit();
  assert.deepEqual(states, [false, true]);
  assert.deepEqual(pending, [true]);
  assert.equal(ui.all(node => node.type === "code").length, 2);
  assert.ok(ui.listeners.has("beforeunload"));
  ui.click("حفظتُ الرموز — متابعة");
  assert.deepEqual(pending, [true, false]);
  assert.equal(ui.all(node => node.type === "code").length, 0);
  assert.ok(!ui.listeners.has("beforeunload"));
  ui.click("إدارة إيقاف التحقق");
  ui.input(props => props.type === "password", "Synthetic-owner-password-123");
  ui.input(props => props.autoComplete === "one-time-code", "CODE-1111");
  ui.responses.push({ body: { enabled: false } });
  await ui.submit();
  assert.deepEqual(states, [false, true, false]);
  assert.deepEqual(JSON.parse(ui.calls[3].options.body), { action: "disable", password: "Synthetic-owner-password-123", code: "CODE-1111" });
  assert.deepEqual(busy, [true, false, true, false, true, false]);
  ui.unmount();
});
