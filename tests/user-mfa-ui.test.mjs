import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../src/components/settings/settings-view.tsx", import.meta.url), "utf8");
const parsed = ts.createSourceFile("settings-view.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "TwoFaPanel");
assert.ok(panel, "Test the actual settings component, without changing its public exports");
const { outputText } = ts.transpileModule(panel.getText(parsed) + "\nmodule.exports = TwoFaPanel;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

/** Execute the real panel's handlers with synthetic state and network responses. */
function harness({ hasPassword }) {
  const slots = [], pendingEffects = [], cleanups = [], requests = [], responses = [], redirects = [], errors = [];
  let cursor = 0, tree;
  const useState = initial => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
  };
  const useEffect = (effect, dependencies) => {
    const index = cursor++;
    const before = slots[index];
    if (!before || before.length !== dependencies.length || before.some((value, i) => !Object.is(value, dependencies[i]))) {
      slots[index] = dependencies;
      pendingEffects.push(() => { cleanups[index]?.(); cleanups[index] = effect(); });
    }
  };
  const testModule = { exports: {} };
  const fetch = async (url, options) => {
    requests.push({ url, options });
    assert.ok(responses.length, "Each UI request requires a fixture");
    const response = responses.shift();
    return { ok: (response.status ?? 200) < 400, status: response.status ?? 200, json: async () => response.body };
  };
  new Function("require", "module", "exports", "useState", "useEffect", "useAuth", "useShell", "Button", "toast", "fetch", "window", outputText)(
    require, testModule, testModule.exports, useState, useEffect,
    () => ({ user: { hasPassword }, refresh: async () => {} }), () => ({ navigate() {} }), "button",
    { error: message => errors.push(message), success() {} }, fetch,
    { setTimeout, clearTimeout, location: { origin: "https://app.test", assign: url => redirects.push(url) } },
  );
  const render = () => {
    cursor = 0; tree = testModule.exports();
    while (pendingEffects.length) pendingEffects.shift()();
  };
  const all = predicate => {
    const matches = [];
    const visit = node => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      if (predicate(node)) matches.push(node);
      visit(node.props.children);
    };
    visit(tree); return matches;
  };
  const button = label => all(node => node.type === "button" && node.props.children === label)[0];
  return {
    requests, responses, redirects, errors, all, button, render,
    async status(body) {
      responses.push({ body }); render();
      await new Promise(resolve => setTimeout(resolve, 5)); render();
    },
    input(predicate, value) {
      const input = all(node => node.type === "input" && predicate(node.props))[0];
      assert.ok(input, "Expected input"); input.props.onChange({ target: { value } }); render();
    },
    async click(label) {
      const target = button(label); assert.ok(target, "Expected button " + label);
      await target.props.onClick(); render();
    },
    unmount() { cleanups.forEach(cleanup => cleanup?.()); },
  };
}

const disabledStatus = { totpEnabled: false, role: "user", primaryAuthFresh: false, googleReauthAvailable: true };
const setupReply = { secret: "SYNTHETICSECRET", otpauth: "otpauth://totp/Synthetic", setupToken: "synthetic-bound-setup-token" };

test("password MFA enrollment requires the current password and binds confirmation to its returned setup token", async (t) => {
  const ui = harness({ hasPassword: true }); t.after(() => ui.unmount());
  await ui.status(disabledStatus);
  assert.equal(ui.button("تفعيل التحقق بخطوتين").props.disabled, true);
  await ui.click("تفعيل التحقق بخطوتين");
  assert.equal(ui.requests.length, 1, "A session without password proof must not start setup");
  ui.input(props => props.type === "password", "Synthetic-current-password");
  ui.responses.push({ body: setupReply });
  await ui.click("تفعيل التحقق بخطوتين");
  assert.deepEqual(JSON.parse(ui.requests[1].options.body), { password: "Synthetic-current-password" });
  assert.equal(ui.all(node => node.type === "input" && node.props.type === "password").length, 0);
  ui.input(props => props.autoComplete === "one-time-code", "123456");
  ui.responses.push({ body: { backupCodes: ["SYNTH-001", "SYNTH-002"] } });
  ui.responses.push({ body: { ...disabledStatus, totpEnabled: true } });
  await ui.click("تأكيد وتفعيل");
  assert.equal(ui.requests[2].url, "/api/auth/2fa/confirm");
  assert.deepEqual(JSON.parse(ui.requests[2].options.body), { code: "123456", setupToken: setupReply.setupToken });
  assert.equal(ui.all(node => node.type === "span" && node.props.children === "SYNTH-001").length, 1);
  await ui.click("حفظتُ الرموز");
  assert.equal(ui.all(node => node.type === "span" && node.props.children === "SYNTH-001").length, 0);
  assert.equal(ui.all(node => node.type === "input" && node.props.type === "password")[0].props.value, "");
});

test("Google-only accounts without fresh proof must use a same-origin security reauthentication", async (t) => {
  const ui = harness({ hasPassword: false }); t.after(() => ui.unmount());
  await ui.status(disabledStatus);
  assert.equal(ui.button("تفعيل التحقق بخطوتين").props.disabled, true);
  await ui.click("تفعيل التحقق بخطوتين");
  assert.equal(ui.requests.length, 1);
  await ui.click("تأكيد الهوية عبر Google");
  assert.deepEqual(ui.redirects, ["https://app.test/api/auth/google/start?intent=security"]);
  assert.equal(ui.all(node => node.type === "input" && node.props.type === "password").length, 0);
});

test("unavailable Google reauthentication cannot offer an active setup or redirect button", async (t) => {
  const ui = harness({ hasPassword: false }); t.after(() => ui.unmount());
  await ui.status({ ...disabledStatus, googleReauthAvailable: false });
  assert.equal(ui.button("تأكيد الهوية عبر Google").props.disabled, true);
  assert.equal(ui.button("تفعيل التحقق بخطوتين").props.disabled, true);
  await ui.click("تأكيد الهوية عبر Google");
  assert.equal(ui.redirects.length, 0);
});

test("fresh Google setup submits no password and a server-expired proof returns to reauthentication", async (t) => {
  const ui = harness({ hasPassword: false }); t.after(() => ui.unmount());
  await ui.status({ ...disabledStatus, primaryAuthFresh: true });
  assert.equal(ui.button("تفعيل التحقق بخطوتين").props.disabled, false);
  ui.responses.push({ status: 401, body: { error: "Synthetic proof expired", code: "primary-auth-required" } });
  await ui.click("تفعيل التحقق بخطوتين");
  assert.deepEqual(JSON.parse(ui.requests[1].options.body), {});
  assert.equal(ui.button("تفعيل التحقق بخطوتين").props.disabled, true);
  assert.ok(ui.button("تأكيد الهوية عبر Google"));
  assert.ok(ui.errors.includes("Synthetic proof expired"));
});

test("an incomplete setup response cannot create an unbound confirmation", async (t) => {
  const ui = harness({ hasPassword: true }); t.after(() => ui.unmount());
  await ui.status(disabledStatus);
  ui.input(props => props.type === "password", "Synthetic-current-password");
  ui.responses.push({ body: { secret: setupReply.secret, otpauth: setupReply.otpauth } });
  await ui.click("تفعيل التحقق بخطوتين");
  assert.equal(ui.button("تأكيد وتفعيل"), undefined);
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.all(node => node.type === "input" && node.props.type === "password")[0].props.value, "");
  assert.match(ui.errors.at(-1), /غير مكتملة/);
});
