import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const load = createTsLoader(root);
const { consumeChatStream, requestChat, readChatJson, ChatClientError } = load("src/lib/ai/chat-client.ts");
const { ChatSession, buildChatContext } = load("src/lib/ai/chat-session.ts");
const { CHAT_CONSENT_VERSION, CHAT_LIMITS } = load("src/lib/ai/chat-contract.ts");
const encoder = new TextEncoder();
const meta = { provider: "groq", model: "synthetic-model", requestId: "synthetic-request", contextTrimmed: false };
const frame = (event, data, newline = "\n") => `event: ${event}${newline}data: ${JSON.stringify(data)}${newline}${newline}`;
const success = (text = "شرح عربي واضح.", extra = {}) => frame("meta", { ...meta, ...extra }) + frame("delta", { text }) + frame("done", { finishReason: "stop", requestId: meta.requestId });
const status = configured => Response.json({ provider: "groq", model: meta.model, configured, state: configured ? "configured" : "unavailable" });

function stream(text, chunkSize = Infinity) {
  const bytes = encoder.encode(text);
  return new Response(new ReadableStream({ start(controller) {
    for (let start = 0; start < bytes.length; start += chunkSize) controller.enqueue(bytes.slice(start, start + chunkSize));
    controller.close();
  } }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

function controlled() {
  let controller, canceled = false;
  const response = new Response(new ReadableStream({ start(value) { controller = value; }, cancel() { canceled = true; } }), { headers: { "Content-Type": "text/event-stream" } });
  return { response, push: text => controller.enqueue(encoder.encode(text)), close: () => controller.close(), get canceled() { return canceled; } };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test("SSE incrementally decodes split Arabic bytes, CRLF, keepalives, metadata, and completion", async () => {
  let content = "", receivedMeta;
  const wire = ": keepalive\r\n\r\n" + frame("meta", { ...meta, redacted: true }, "\r\n") + frame("delta", { text: "أهلاً " }, "\r\n") + frame("delta", { text: "بالعالم 🌍" }) + frame("done", { finishReason: "length", requestId: meta.requestId });
  const result = await consumeChatStream(stream(wire, 1), { onMeta(value) { receivedMeta = value; }, onDelta(text) { content += text; } });
  assert.equal(content, "أهلاً بالعالم 🌍");
  assert.equal(receivedMeta.redacted, true);
  assert.deepEqual(result, { finishReason: "length", requestId: meta.requestId });
});

test("a partial response without terminal done is an interruption, never a completed answer", async () => {
  let content = "";
  await assert.rejects(consumeChatStream(stream(frame("meta", meta) + frame("delta", { text: "جزء أول" })), { onMeta() {}, onDelta(text) { content += text; } }), error => error.code === "interrupted");
  assert.equal(content, "جزء أول");
});

test("many legitimate events may arrive in one coalesced network chunk", async () => {
  let answer = "";
  const wire = frame("meta", meta) + frame("delta", { text: "أب" }).repeat(4000) + frame("done", { finishReason: "stop", requestId: meta.requestId });
  await consumeChatStream(stream(wire), { onMeta() {}, onDelta(text) { answer += text; } });
  assert.equal(answer, "أب".repeat(4000));
});

test("SSE rejects invalid ordering, wrong completion identity, blank and oversized replies", async () => {
  for (const wire of [
    frame("delta", { text: "نص" }),
    frame("meta", meta) + frame("delta", { text: "نص" }) + frame("done", { finishReason: "stop", requestId: "wrong" }),
    success("  \n  "),
    success("أ".repeat(CHAT_LIMITS.maxAssistantChars + 1)),
    "event: meta\ndata: {invalid}\n\n",
    frame("meta", meta) + frame("meta", meta),
  ]) await assert.rejects(consumeChatStream(stream(wire), { onMeta() {}, onDelta() {} }), error => error.code === "invalid-stream");
});

test("provider errors keep safe message, support reference and retry delay, including after partial text", async () => {
  const failure = { error: "الخدمة مشغولة", code: "rate-limit", requestId: "support-fixture", retryAfterSec: 7 };
  let content = "";
  await assert.rejects(consumeChatStream(stream(frame("meta", meta) + frame("delta", { text: "جزء" }) + frame("error", failure)), { onMeta() {}, onDelta(text) { content += text; } }), error => error instanceof ChatClientError && error.message === failure.error && error.retryAfterSec === 7 && error.requestId === failure.requestId);
  assert.equal(content, "جزء");
  await assert.rejects(consumeChatStream(stream(frame("error", failure)), { onMeta() {}, onDelta() {} }), error => error.code === "rate-limit");
});

test("aborting a stalled stream cancels its reader promptly", async () => {
  const source = controlled(); const controller = new AbortController();
  const pending = consumeChatStream(source.response, { onMeta() {}, onDelta() {} }, controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(source.canceled, true);
});

test("cumulative SSE bytes and comment frames are bounded even with a small valid answer", async () => {
  for (const text of [(`: ${"x".repeat(8190)}\n\n`).repeat(65), ":\n\n".repeat(8193)]) {
    const source = controlled(); source.push(text + success());
    await assert.rejects(consumeChatStream(source.response, { onMeta() {}, onDelta() {} }), error => error.code === "invalid-stream");
    assert.equal(source.canceled, true);
  }
});

test("JSON bounds count actual response bytes and cancel without trusting Content-Length", async () => {
  const source = controlled();
  source.response.headers.set("Content-Length", "10");
  source.push(JSON.stringify({ ...meta, padding: "أ".repeat(8500) }));
  await assert.rejects(readChatJson(source.response), error => error.code === "invalid-stream");
  assert.equal(source.canceled, true);
  assert.deepEqual(await readChatJson(Response.json({ state: "configured" })), { state: "configured" });
});

test("requests require fresh consent and send only the versioned stream contract", async () => {
  const calls = [], messages = [{ role: "user", content: "اشرح الجاذبية" }];
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return stream(success()); };
  const callbacks = { onMeta() {}, onDelta() {}, signal: new AbortController().signal, fetchImpl };
  await assert.rejects(requestChat(messages, { ...callbacks, consent: false }), error => error.code === "consent-required");
  assert.equal(calls.length, 0);
  await requestChat(messages, { ...callbacks, consent: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ai/chat");
  assert.equal(calls[0].options.cache, "no-store");
  assert.deepEqual(JSON.parse(calls[0].options.body), { messages, consent: true, consentVersion: CHAT_CONSENT_VERSION });
});

test("idle timeout releases a stalled stream and proxy HTML never becomes a model reply", async () => {
  const source = controlled();
  const options = { consent: true, signal: new AbortController().signal, onMeta() {}, onDelta() {}, idleTimeoutMs: 12, totalTimeoutMs: 1000 };
  await assert.rejects(requestChat([{ role: "user", content: "سؤال" }], { ...options, fetchImpl: async () => source.response }), error => error.code === "timeout");
  assert.equal(source.canceled, true);
  await assert.rejects(requestChat([{ role: "user", content: "سؤال" }], { ...options, fetchImpl: async () => new Response("<h1>private upstream detail</h1>", { status: 502 }) }), error => error.code === "request-failed" && !error.message.includes("private upstream"));
});

test("oversized error JSON stays generic and oversized status JSON cannot mark the provider ready", async () => {
  const source = controlled(); source.push(JSON.stringify({ error: "x".repeat(20_000), code: "upstream" }));
  const errorResponse = new Response(source.response.body, { status: 502 });
  await assert.rejects(requestChat([{ role: "user", content: "سؤال" }], { consent: true, signal: new AbortController().signal, onMeta() {}, onDelta() {}, fetchImpl: async () => errorResponse }), error => error.code === "request-failed" && error.message.length < 500);
  assert.equal(source.canceled, true);
  const statusSource = controlled(); statusSource.push(JSON.stringify({ ...meta, state: "configured", configured: true, padding: "x".repeat(20_000) }));
  const session = new ChatSession(async () => statusSource.response);
  await session.refreshStatus();
  assert.equal(session.getSnapshot().provider.state, "error");
  assert.equal(statusSource.canceled, true);
});

function completeTurn(id, chars = 10) {
  return { id, question: `q${id}`.padEnd(chars, "x"), answer: `a${id}`.padEnd(chars, "y"), state: "complete", requestMessages: [], contextTrimmed: false };
}

test("context removes only whole oldest exchanges and excludes stopped or failed answers", () => {
  const turns = Array.from({ length: 14 }, (_, index) => completeTurn(index));
  turns.push({ ...completeTurn(100), state: "stopped" }, { ...completeTurn(101), state: "error" });
  const result = buildChatContext(turns, "السؤال الأخير");
  assert.equal(result.trimmed, true);
  assert.equal(result.messages.length, 19);
  assert.equal(result.messages[0].content, turns[5].question);
  assert.equal(result.messages.at(-1).content, "السؤال الأخير");
  assert.ok(result.messages.every((message, index) => message.role === (index % 2 ? "assistant" : "user")));
  assert.ok(!result.messages.some(message => message.content.startsWith("q100") || message.content.startsWith("a101")));
  const large = buildChatContext(Array.from({ length: 8 }, (_, index) => completeTurn(index, 3900)), "س".repeat(4000));
  assert.ok(large.messages.reduce((sum, message) => sum + message.content.length, 0) <= CHAT_LIMITS.maxRequestChars);
  assert.equal(large.messages.at(-1).content.length, 4000);
});

test("a new session never sends without consent, and an unavailable provider retains the draft", async () => {
  const calls = [];
  const session = new ChatSession(async (url, options) => { calls.push({ url, options }); return status(false); });
  session.setDraft("سؤال محفوظ");
  await session.refreshStatus();
  await session.send();
  session.setConsent(true);
  await session.send();
  assert.equal(calls.length, 1);
  assert.equal(session.getSnapshot().draft, "سؤال محفوظ");
  assert.equal(session.getSnapshot().turns.length, 0);
  assert.equal(session.getSnapshot().provider.state, "unavailable");
  const fresh = new ChatSession();
  assert.equal(fresh.getSnapshot().consent, false);
  session.dispose(); fresh.dispose();
});

test("a real streamed turn is visible before completion and concurrent sends cannot duplicate it", async () => {
  const source = controlled(); let posts = 0;
  const session = new ChatSession(async url => url.endsWith("status") ? status(true) : (posts++, source.response));
  await session.refreshStatus(); session.setConsent(true); session.setDraft("سؤال واحد");
  const pending = session.send();
  await session.send("ضغط مزدوج");
  source.push(frame("meta", { ...meta, contextTrimmed: true, redacted: true }) + frame("delta", { text: "بداية الرد" }));
  await tick();
  assert.equal(posts, 1); assert.equal(session.getSnapshot().turns.length, 1);
  assert.equal(session.getSnapshot().turns[0].answer, "بداية الرد");
  assert.equal(session.getSnapshot().turns[0].state, "streaming");
  assert.equal(session.getSnapshot().turns[0].contextTrimmed, true);
  source.push(frame("done", { finishReason: "stop", requestId: meta.requestId }));
  await pending;
  assert.equal(session.getSnapshot().busy, false);
  assert.equal(session.getSnapshot().turns[0].state, "complete");
  assert.equal(session.getSnapshot().turns[0].meta.redacted, true);
  assert.equal(source.canceled, true);
});

test("retry repeats exactly the failed turn context, replaces partial text and preserves the next draft", async () => {
  const bodies = []; let call = 0;
  const session = new ChatSession(async (url, options) => {
    if (url.endsWith("status")) return status(true);
    bodies.push(JSON.parse(options.body)); call++;
    return call === 2 ? stream(frame("meta", meta) + frame("delta", { text: "جزء ناقص" })) : stream(success(call === 1 ? "الرد الأول" : "الرد المكتمل"));
  });
  await session.refreshStatus(); session.setConsent(true);
  await session.send("السؤال الأول"); await session.send("تابع الشرح");
  assert.equal(session.getSnapshot().turns[1].state, "error");
  session.setDraft("مسودة السؤال التالي");
  await session.retry();
  assert.deepEqual(bodies[2], bodies[1]);
  assert.equal(bodies[2].messages.length, 3);
  assert.equal(session.getSnapshot().turns.length, 2);
  assert.equal(session.getSnapshot().turns[1].answer, "الرد المكتمل");
  assert.equal(session.getSnapshot().draft, "مسودة السؤال التالي");
});

test("length-limited responses remain explicitly truncated and can supply continuation context", async () => {
  const session = new ChatSession(async url => url.endsWith("status") ? status(true) : stream(frame("meta", meta) + frame("delta", { text: "بداية شرح يحتاج إلى متابعة" }) + frame("done", { finishReason: "length", requestId: meta.requestId })));
  await session.refreshStatus(); session.setConsent(true);
  await session.send("اشرح الموضوع");
  const turn = session.getSnapshot().turns[0];
  assert.equal(turn.state, "truncated");
  assert.equal(turn.finishReason, "length");
  assert.equal(session.getSnapshot().busy, false);
  assert.deepEqual(buildChatContext([turn], "أكمل شرح الموضوع").messages, [
    { role: "user", content: "اشرح الموضوع" },
    { role: "assistant", content: "بداية شرح يحتاج إلى متابعة" },
    { role: "user", content: "أكمل شرح الموضوع" },
  ]);
});

test("stop retains an explicit partial answer; revocation also aborts and blocks further requests", async () => {
  const source = controlled(); let posts = 0;
  const session = new ChatSession(async url => url.endsWith("status") ? status(true) : (posts++, source.response));
  await session.refreshStatus(); session.setConsent(true);
  const pending = session.send("سؤال");
  source.push(frame("meta", meta) + frame("delta", { text: "نص جزئي" })); await tick();
  session.setConsent(false); await pending;
  assert.equal(source.canceled, true);
  assert.equal(session.getSnapshot().turns[0].state, "stopped");
  assert.equal(session.getSnapshot().turns[0].answer, "نص جزئي");
  assert.equal(session.getSnapshot().busy, false);
  await session.retry(); await session.send("لا ترسل");
  assert.equal(posts, 1);
});

test("reset cancels the old generation and late responses cannot overwrite a new conversation", async () => {
  let resolveOld, posts = 0;
  const session = new ChatSession(async url => {
    if (url.endsWith("status")) return status(true);
    posts++;
    if (posts === 1) return new Promise(resolve => { resolveOld = resolve; });
    return stream(success("إجابة المحادثة الجديدة"));
  });
  await session.refreshStatus(); session.setConsent(true);
  const old = session.send("المحادثة القديمة");
  session.reset();
  await session.send("المحادثة الجديدة");
  resolveOld(stream(success("لا ينبغي أن يظهر"))); await old;
  const state = session.getSnapshot();
  assert.equal(state.turns.length, 1);
  assert.equal(state.turns[0].question, "المحادثة الجديدة");
  assert.equal(state.turns[0].answer, "إجابة المحادثة الجديدة");
  assert.equal(state.busy, false);
});

test("provider retry delay is enforced and failed requests do not contaminate later context", async () => {
  const bodies = [];
  const session = new ChatSession(async (url, options) => {
    if (url.endsWith("status")) return status(true);
    bodies.push(JSON.parse(options.body));
    return bodies.length === 1 ? Response.json({ error: "انتظر", code: "rate-limit", retryAfterSec: 30 }, { status: 429 }) : stream(success());
  });
  await session.refreshStatus(); session.setConsent(true);
  await session.send("سؤال لم يكتمل"); await session.retry();
  assert.equal(bodies.length, 1);
  await session.send("سؤال جديد مستقل");
  assert.deepEqual(bodies[1].messages, [{ role: "user", content: "سؤال جديد مستقل" }]);
});
