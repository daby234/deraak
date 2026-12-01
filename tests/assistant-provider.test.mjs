import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "./helpers/load-ts.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const load = createTsLoader(root);
const { openAssistantStream, getAssistantConfig, ASSISTANT_MODEL } = load("src/lib/ai/assistant-provider.ts");
const env = { GROQ_API_KEY: "fixture-only-not-a-real-key" };
const messages = [
  { role: "user", content: "اشرح الكسر ببساطة" },
  { role: "assistant", content: "الكسر جزء من كل." },
  { role: "user", content: "طيب اشرح نصف ربع" },
];
const enc = new TextEncoder();
const packet = (delta, finish = null) => "data: " + JSON.stringify({
  model: ASSISTANT_MODEL, choices: [{ delta, finish_reason: finish }],
}) + "\n\n";
const complete = text => packet({ role: "assistant" }) + packet({ reasoning: "PRIVATE-REASONING" }) +
  packet({ content: text }) + packet({}, "stop") + "data: [DONE]\n\n";
function response(wire, split = false) {
  const bytes = enc.encode(wire);
  return new Response(new ReadableStream({
    start(controller) {
      if (split) for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      else controller.enqueue(bytes);
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}
const collect = async connection => {
  const events = [];
  for await (const event of connection.events) events.push(event);
  return events;
};

test("actual conversation and fixed model go only to Groq; key stays outside the prompt", async () => {
  let request;
  const connection = await openAssistantStream(messages, { env, fetchImpl: async (url, options) => {
    request = { url, options };
    return response(complete("نصف الربع يساوي الثمن: ١/٨."));
  } });
  const events = await collect(connection);
  assert.equal(request.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.Authorization, "Bearer " + env.GROQ_API_KEY);
  const body = JSON.parse(request.options.body);
  assert.equal(body.model, ASSISTANT_MODEL);
  assert.equal(body.stream, true);
  assert.equal(body.include_reasoning, false);
  assert.equal(body.reasoning_effort, "low");
  assert.equal(body.max_completion_tokens, 2048);
  assert.equal("reasoning_format" in body, false);
  assert.deepEqual(body.messages.slice(1), messages);
  assert.match(body.messages[0].content, /no web search/i);
  assert.ok(!request.options.body.includes(env.GROQ_API_KEY));
  assert.deepEqual(events, [{ type: "delta", text: "نصف الربع يساوي الثمن: ١/٨." }, { type: "done", finishReason: "stop" }]);
  assert.ok(!JSON.stringify(events).includes("PRIVATE-REASONING"));
});

test("split UTF-8, CRLF, comments, usage and empty chunks preserve Arabic content", async () => {
  const wire = ": ping\r\n\r\n" + packet({ content: "مرحبًا 🌿" }).replaceAll("\n", "\r\n") +
    packet({}, "stop") + 'data: {"choices":[],"usage":{"total_tokens":20}}\n\n' + "data: [DONE]\n\n";
  const events = await collect(await openAssistantStream(messages, { env, fetchImpl: async () => response(wire, true) }));
  assert.deepEqual(events, [{ type: "delta", text: "مرحبًا 🌿" }, { type: "done", finishReason: "stop" }]);
});

test("missing key, invalid model and malformed keys fail before any network request", async () => {
  let calls = 0;
  for (const config of [{}, { ...env, GROQ_MODEL: "unreviewed-model" }, { GROQ_API_KEY: "bad\nheader" }]) {
    assert.equal(getAssistantConfig(config).configured, false);
    await assert.rejects(openAssistantStream(messages, { env: config, fetchImpl: async () => { calls++; throw Error("unexpected"); } }), { code: "not_configured", status: 503 });
  }
  assert.equal(calls, 0);
  assert.equal(JSON.stringify(getAssistantConfig(env)).includes(env.GROQ_API_KEY), false);
});

test("provider auth failures and raw provider bodies never leak to public errors", async () => {
  for (const status of [400, 401, 403, 500, 503]) {
    await assert.rejects(openAssistantStream(messages, {
      env, fetchImpl: async () => new Response('{"error":"fixture-secret private prompt"}', { status }),
    }), error => {
      assert.equal(error.status, 503);
      assert.ok(!error.message.includes("fixture-secret"));
      assert.ok(!error.message.includes("private prompt"));
      return true;
    });
  }
});

test("quota errors honor bounded Retry-After without invisible retries", async () => {
  let calls = 0;
  await assert.rejects(openAssistantStream(messages, { env, fetchImpl: async () => {
    calls++;
    return new Response("private provider detail", { status: 429, headers: { "retry-after": "999999999" } });
  } }), { code: "provider_rate_limit", status: 429, retryAfterSec: 3600 });
  assert.equal(calls, 1);
});

test("non-SSE and malformed packets are errors, never fabricated model answers", async () => {
  await assert.rejects(openAssistantStream(messages, { env, fetchImpl: async () => new Response("not a stream") }), { code: "incomplete_stream" });
  for (const wire of [
    "data: not-json\n\n",
    'data: {"error":{"message":"private upstream details"}}\n\n',
    'data: {"model":"different-model","choices":[]}\n\n',
    packet({ tool_calls: [{ id: "danger" }] }),
    packet({ content: 123 }),
    packet({ content: " " }) + packet({}, "stop") + "data: [DONE]\n\n",
  ]) {
    const connection = await openAssistantStream(messages, { env, fetchImpl: async () => response(wire) });
    await assert.rejects(collect(connection), error => {
      assert.ok(["incomplete_stream", "provider_unavailable"].includes(error.code));
      assert.ok(!error.message.includes("private upstream"));
      return true;
    });
  }
});

test("early EOF, missing finish and in-stream errors retain honest partial outcome", async () => {
  for (const suffix of ["", "data: [DONE]\n\n", 'data: {"error":{"message":"hidden"}}\n\n']) {
    const seen = [];
    const connection = await openAssistantStream(messages, { env, fetchImpl: async () => response(packet({ content: "جزء من الإجابة" }) + suffix) });
    await assert.rejects(async () => { for await (const event of connection.events) seen.push(event); });
    assert.deepEqual(seen, [{ type: "delta", text: "جزء من الإجابة" }]);
  }
});

test("output exhaustion is explicitly length, not complete quality acceptance", async () => {
  const events = await collect(await openAssistantStream(messages, {
    env, fetchImpl: async () => response(packet({ content: "إجابة غير مكتملة" }) + packet({}, "length") + "data: [DONE]\n\n"),
  }));
  assert.equal(events.at(-1).finishReason, "length");
});

test("body and answer caps cancel oversized upstream responses", async () => {
  for (const wire of [packet({ content: "x".repeat(16_001) }), ":".repeat(513 * 1024)]) {
    const connection = await openAssistantStream(messages, { env, fetchImpl: async () => response(wire) });
    await assert.rejects(collect(connection), error => ["response_too_large", "incomplete_stream"].includes(error.code));
  }
});

test("connection timeout does not depend on transport cooperation", async () => {
  let signal;
  await assert.rejects(openAssistantStream(messages, {
    env, connectTimeoutMs: 20, timeoutMs: 100,
    fetchImpl: async (_url, options) => { signal = options.signal; return await new Promise(() => {}); },
  }), { code: "provider_timeout", status: 504 });
  assert.equal(signal.aborted, true);
});

test("silent and reasoning-only streams hit a deadline even if transport ignores abort", async () => {
  for (const initial of ["", packet({ reasoning: "still thinking" })]) {
    let cancelled = false;
    const connection = await openAssistantStream(messages, {
      env, idleTimeoutMs: 20, timeoutMs: 100,
      fetchImpl: async () => new Response(new ReadableStream({
        start(c) { if (initial) c.enqueue(enc.encode(initial)); },
        cancel() { cancelled = true; },
      }), { headers: { "content-type": "text/event-stream" } }),
    });
    await assert.rejects(collect(connection), { code: "provider_timeout" });
    assert.equal(cancelled, true);
  }
});

test("caller abort and explicit stop cancel the provider stream", async () => {
  for (const mode of ["signal", "cancel"]) {
    const controller = new AbortController();
    let cancelled = false;
    const connection = await openAssistantStream(messages, {
      env, signal: controller.signal,
      fetchImpl: async () => new Response(new ReadableStream({
        cancel() { cancelled = true; },
      }), { headers: { "content-type": "text/event-stream" } }),
    });
    const result = collect(connection);
    if (mode === "signal") controller.abort();
    else connection.cancel();
    await assert.rejects(result, { code: "cancelled" });
    assert.equal(cancelled, true);
  }
});

test("a large coalesced network chunk is parsed as separate bounded frames", async () => {
  const content = "data: " + JSON.stringify({ choices: [{ delta: {} }] }) + "\n\n";
  const wire = content.repeat(2000) + complete("نهاية صحيحة");
  assert.ok(enc.encode(wire).byteLength > 64 * 1024);
  const events = await collect(await openAssistantStream(messages, { env, fetchImpl: async () => response(wire) }));
  assert.equal(events.at(-1).type, "done");
});
