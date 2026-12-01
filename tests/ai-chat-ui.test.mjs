import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const actual = createTsLoader(root);
const { ChatSession } = actual("src/lib/ai/chat-session.ts");
const { ChatMarkdown, safeChatUrl } = actual("src/components/ai/chat-markdown.tsx");
const meta = { provider: "groq", model: "synthetic-model", requestId: "synthetic-request", contextTrimmed: false };
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const streamReply = () => new Response(frame("meta", meta) + frame("delta", { text: "**شرح** واضح باللغة العربية." }) + frame("done", { finishReason: "stop", requestId: meta.requestId }), { headers: { "Content-Type": "text/event-stream" } });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** Run the actual component handlers against the actual in-memory chat store. */
function harness(t, { configured = true, active = true, reply = streamReply } = {}) {
  const slots = [], effects = [], cleanups = [], calls = [], navigations = [], notices = [];
  let cursor = 0, tree, session;
  const originalFrame = globalThis.requestAnimationFrame, originalCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url === "/api/ai/status") return Response.json({ ...meta, configured, state: configured ? "configured" : "unavailable" });
    return reply(url, options);
  };
  const useState = initial => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
    return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
  };
  const useRef = initial => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = { current: initial };
    return slots[index];
  };
  const useEffect = (effect, dependencies) => {
    const index = cursor++;
    const previous = slots[index];
    if (!previous || previous.some((value, i) => !Object.is(value, dependencies[i]))) {
      slots[index] = dependencies;
      effects.push(() => { cleanups[index]?.(); cleanups[index] = effect(); });
    }
  };
  const load = createTsLoader(root, {
    react: { useState, useRef, useEffect, useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot() },
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/textarea": { Textarea: "textarea" },
    "@/components/shell/shell-context": { useShell: () => ({ navigate: value => navigations.push(value) }) },
    "@/lib/ai/chat-session": { ChatSession: class { constructor() { session = new ChatSession(fetchImpl); return session; } } },
    sonner: { toast: { success: text => notices.push(text), error: text => notices.push(text) } },
  });
  const { AiAssistant } = load("src/components/ai/ai-assistant.tsx");
  const render = () => { cursor = 0; tree = AiAssistant({ active }); while (effects.length) effects.shift()(); };
  const all = predicate => {
    const result = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      if (predicate(node)) result.push(node);
      visit(node.props.children);
    }
    visit(tree); return result;
  };
  function text(node) {
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(text).join("");
    return node?.props ? text(node.props.children) : "";
  }
  const button = label => all(node => node.type === "button" && (node.props["aria-label"] === label || text(node.props.children) === label))[0];
  const textarea = () => all(node => node.type === "textarea")[0];
  const consent = () => all(node => node.type === "input" && node.props.id === "chat-groq-consent")[0];
  t.after(() => {
    cleanups.forEach(cleanup => cleanup?.());
    globalThis.requestAnimationFrame = originalFrame;
    globalThis.cancelAnimationFrame = originalCancel;
  });
  return {
    calls, navigations, notices, all, button, textarea, consent, render,
    get session() { return session; },
    text: () => text(tree),
    async mount() { render(); await tick(); render(); },
    async settle() { await tick(); render(); },
    setActive(value) { active = value; render(); },
    draft(value) { textarea().props.onChange({ target: { value } }); render(); },
    agree(value = true) { consent().props.onChange({ target: { checked: value } }); render(); },
    click(label) { const target = button(label); assert.ok(target, label); target.props.onClick(); render(); },
  };
}

test("Markdown renders Arabic structure and code while dropping HTML, images and unsafe navigation", () => {
  const html = renderToStaticMarkup(createElement(ChatMarkdown, { content: [
    "## شرح عربي", "", "- نقطة أولى", "- **نقطة مهمة**", "", "```js", "const value = '<script>unsafe</script>';", "```", "",
    "[موقع موثوق](https://example.com/path?q=1)", "[سكريبت](javascript:alert%281%29)", "[مسار داخلي](/api/auth/logout)", "[بيانات](data:text/html,hello)",
    "![بكسل تتبع](https://tracking.invalid/pixel)", "<img src=\"https://tracking.invalid/raw\" onerror=\"alert(1)\">", "<script>alert('unsafe')</script>",
  ].join("\n") }));
  assert.match(html, /<h3[^>]*>شرح عربي<\/h3>/);
  assert.match(html, /<ul/); assert.match(html, /<strong>نقطة مهمة<\/strong>/);
  assert.match(html, /<pre dir="ltr"/);
  assert.match(html, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.match(html, /href="https:\/\/example.com\/path\?q=1"/);
  assert.match(html, /rel="noopener noreferrer nofollow"/);
  assert.doesNotMatch(html, /<img|<script|onerror=|href="javascript|href="data:|href="\/api|tracking\.invalid/);
  for (const value of ["javascript:alert(1)", "//example.com", "/api/auth/logout", "https://user:pass@example.com", "https://example.com/\nattack", "file:///tmp/file", "data:text/html,bad"]) assert.equal(safeChatUrl(value), "");
  assert.equal(safeChatUrl("https://example.com/بحث"), "https://example.com/%D8%A8%D8%AD%D8%AB");
});

test("suggestions fill the draft but fresh provider consent blocks every send path", async t => {
  const ui = harness(t); await ui.mount();
  assert.equal(ui.consent().props.checked, false);
  ui.click("اشرح لي فكرة");
  assert.match(ui.textarea().props.value, /الذكاء الاصطناعي/);
  assert.equal(ui.button("إرسال الرسالة").props.disabled, true);
  ui.click("إرسال الرسالة"); await ui.settle();
  assert.equal(ui.calls.filter(call => call.url.endsWith("/chat")).length, 0);
  assert.match(ui.text(), /رسائلي وسياق المحادثة الأخير إلى Groq/);
  assert.doesNotMatch(ui.text(), /Qwen|محرك قواعد محلي|مفتاح API/);
  ui.click("تجهيز بلاغ دون إرسال إلى نموذج خارجي");
  assert.deepEqual(ui.navigations, ["help"]);
  ui.agree(); ui.click("إرسال الرسالة"); await ui.settle();
  assert.equal(ui.calls.filter(call => call.url.endsWith("/chat")).length, 1);
  assert.equal(ui.session.getSnapshot().turns[0].state, "complete");
  assert.match(ui.text(), /اكتمل الرد عبر Groq/);
});

test("unconfigured service shows its real state, retains the typed question and never fabricates a reply", async t => {
  const ui = harness(t, { configured: false }); await ui.mount();
  ui.draft("اشرح شيئاً جديداً"); ui.agree();
  assert.match(ui.text(), /المساعد غير متاح حالياً/);
  assert.equal(ui.button("إرسال الرسالة").props.disabled, true);
  ui.click("إرسال الرسالة"); await ui.settle();
  assert.equal(ui.textarea().props.value, "اشرح شيئاً جديداً");
  assert.equal(ui.session.getSnapshot().turns.length, 0);
  assert.equal(ui.calls.length, 1);
});

test("composer respects IME and Shift+Enter, and stop/reset stay usable during streaming", async t => {
  let bodyController, canceled = false;
  const ui = harness(t, { reply: () => new Response(new ReadableStream({ start(controller) { bodyController = controller; }, cancel() { canceled = true; } }), { headers: { "Content-Type": "text/event-stream" } }) });
  await ui.mount(); ui.agree(); ui.draft("سؤال تعليمي");
  let prevented = 0;
  const key = (isComposing, shiftKey = false) => ui.textarea().props.onKeyDown({ key: "Enter", shiftKey, nativeEvent: { isComposing }, preventDefault() { prevented++; } });
  key(true); key(false, true);
  assert.equal(prevented, 0); assert.equal(ui.calls.length, 1);
  key(false); ui.render(); await ui.settle();
  assert.equal(prevented, 1); assert.ok(ui.button("إيقاف الرد"));
  assert.equal(ui.textarea().props.disabled, undefined);
  ui.draft("أكتب السؤال التالي أثناء الرد");
  bodyController.enqueue(new TextEncoder().encode(frame("meta", meta) + frame("delta", { text: "جزء جارٍ" }))); await ui.settle();
  ui.click("إيقاف الرد"); await ui.settle();
  assert.equal(canceled, true);
  assert.equal(ui.session.getSnapshot().turns[0].state, "stopped");
  assert.equal(ui.textarea().props.value, "أكتب السؤال التالي أثناء الرد");
  assert.match(ui.text(), /غير مكتمل/);
  ui.click("محادثة جديدة");
  assert.equal(ui.session.getSnapshot().turns.length, 0);
  assert.equal(ui.textarea().props.value, "");
  assert.equal(ui.notices.length, 1);
});

test("retry is an explicit action on the failed turn and does not add a duplicate question", async t => {
  let requests = 0;
  const ui = harness(t, { reply: () => ++requests === 1 ? Response.json({ error: "انقطاع تجريبي", code: "upstream-failed" }, { status: 503 }) : streamReply() });
  await ui.mount(); ui.agree(); ui.draft("السؤال نفسه"); ui.click("إرسال الرسالة"); await ui.settle();
  assert.match(ui.text(), /انقطاع تجريبي/);
  const retry = ui.all(node => node.type?.name === "RetryAnswer")[0];
  assert.ok(retry); assert.equal(retry.props.disabled, false);
  retry.props.onRetry(); await ui.settle();
  assert.equal(requests, 2);
  assert.equal(ui.session.getSnapshot().turns.length, 1);
  assert.equal(ui.session.getSnapshot().turns[0].state, "complete");
});

test("length-limited output is never labeled or announced as a complete answer", async t => {
  const ui = harness(t, { reply: () => new Response(frame("meta", meta) + frame("delta", { text: "شرح يحتاج متابعة" }) + frame("done", { finishReason: "length", requestId: meta.requestId }), { headers: { "Content-Type": "text/event-stream" } }) });
  await ui.mount(); ui.agree(); ui.draft("اشرح بالتفصيل"); ui.click("إرسال الرسالة"); await ui.settle();
  assert.equal(ui.session.getSnapshot().turns[0].state, "truncated");
  assert.match(ui.text(), /توقف الرد عند حد الطول/);
  assert.doesNotMatch(ui.text(), /اكتمل الرد عبر Groq|اكتمل رد المساعد/);
});

test("hidden assistant does not fetch until opened and ordinary renders do not poll status", async t => {
  const ui = harness(t, { active: false }); await ui.mount();
  assert.equal(ui.calls.length, 0);
  ui.setActive(true); await ui.settle();
  assert.equal(ui.calls.length, 1);
  ui.draft("تعديل"); ui.agree(); ui.render(); await ui.settle();
  assert.equal(ui.calls.length, 1);
});
