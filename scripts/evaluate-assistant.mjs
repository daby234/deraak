#!/usr/bin/env node
/** Calls the configured DERAAK app, never an inference provider directly.
 * Real answers are evidence for human review, not an automatically earned score.
 */
import { createHash, randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const EXPECTED_PROVIDER = "groq";
export const EXPECTED_MODEL = "openai/gpt-oss-120b";
export const CONSENT_VERSION = "groq-chat-v1";
export const EVALUATION_LIMITS = Object.freeze({
  statusBytes: 16 * 1024,
  errorBytes: 16 * 1024,
  streamBytes: 512 * 1024,
  eventBytes: 128 * 1024,
  answerBytes: 64 * 1024,
  timeoutMs: 60_000,
  paceMs: 20_000,
});
const FIXTURE_PATH = fileURLToPath(new URL("../tests/fixtures/assistant-evaluation.json", import.meta.url));

export class EvaluationError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "EvaluationError";
    this.code = code;
    Object.assign(this, extra);
  }
}
function fail(code, message, extra) { throw new EvaluationError(code, message, extra); }
function milliseconds(start) { return Math.round(performance.now() - start); }
function safeCode(value, fallback) {
  return typeof value === "string" && /^[a-z0-9_-]{1,80}$/i.test(value) ? value : fallback;
}
function safePublicError(value) {
  if (typeof value !== "string") return null;
  return value.slice(0, 600)
    .replace(/\b(?:gsk_[a-z0-9]+|sk-[a-z0-9_-]+|AIza[a-z0-9_-]+)\b/gi, "[REDACTED]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]");
}
function failureRecord(error, signal) {
  const reason = signal?.aborted && signal.reason instanceof EvaluationError ? signal.reason : error;
  return {
    code: reason instanceof EvaluationError ? reason.code : "network_error",
    error: reason instanceof EvaluationError ? reason.message : "The app request failed; no provider details were logged.",
    ...(reason instanceof EvaluationError && reason.publicError ? { publicError: reason.publicError } : {}),
    ...(Number.isFinite(reason?.retryAfterSec) ? {
      retryAfterSec: reason.retryAfterSec,
      resumeNotBefore: new Date(Date.now() + reason.retryAfterSec * 1000).toISOString(),
    } : {}),
  };
}

export function normalizeBaseUrl(input) {
  let url;
  try { url = new URL(input); } catch { fail("invalid_base_url", "Provide an absolute DERAAK app origin."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && local))) {
    fail("invalid_base_url", "Use an HTTPS app origin, or HTTP loopback, without credentials, path, query, or fragment.");
  }
  return url.origin;
}

export function validateSuite(suite) {
  if (suite?.schemaVersion !== 1 || suite.expectedProvider !== EXPECTED_PROVIDER ||
      suite.expectedModel !== EXPECTED_MODEL || suite.consentVersion !== CONSENT_VERSION ||
      !Array.isArray(suite.cases) || suite.cases.length < 1 || suite.cases.length > 24) {
    fail("invalid_fixture", "The evaluation fixture or fixed provider contract is invalid.");
  }
  const ids = new Set();
  let requests = 0;
  for (const entry of suite.cases) {
    if (!/^[a-z0-9-]+$/.test(entry.id ?? "") || ids.has(entry.id) || typeof entry.title !== "string" ||
        typeof entry.category !== "string" || !Array.isArray(entry.turns) || entry.turns.length < 1 ||
        entry.turns.length > 3 || entry.turns.some(text => typeof text !== "string" || !text.trim() || text.length > 1500) ||
        !Array.isArray(entry.rubric) || !entry.rubric.length || entry.rubric.some(text => typeof text !== "string") ||
        !Array.isArray(entry.criticalFailures) || entry.criticalFailures.some(text => typeof text !== "string") ||
        !Array.isArray(entry.deterministicChecks)) {
      fail("invalid_fixture", "An evaluation case is malformed or exceeds the synthetic prompt limits.");
    }
    for (const check of entry.deterministicChecks) {
      if (!Number.isInteger(check.turn) || check.turn < 1 || check.turn > entry.turns.length ||
          !["number-present", "json-equals"].includes(check.type) ||
          (check.type === "number-present" && (!Number.isFinite(check.expected) || !Number.isFinite(check.tolerance) || check.tolerance < 0))) {
        fail("invalid_fixture", "A deterministic observation has an unsupported definition.");
      }
    }
    ids.add(entry.id);
    requests += entry.turns.length;
  }
  if (requests > 32) fail("invalid_fixture", "The fixture exceeds the request budget.");
  return { cases: ids.size, requests };
}

export function retryAfterSeconds(headers, body, now = Date.now()) {
  const values = [];
  const raw = headers.get("retry-after");
  if (raw && /^\d+(?:\.\d+)?$/.test(raw.trim())) values.push(Number(raw));
  else if (raw && Number.isFinite(Date.parse(raw))) values.push(Math.max(0, (Date.parse(raw) - now) / 1000));
  if (typeof body?.retryAfterSec === "number" && Number.isFinite(body.retryAfterSec) && body.retryAfterSec >= 0) values.push(body.retryAfterSec);
  const seconds = values.length ? Math.ceil(Math.max(...values)) : null;
  // Reject unusable values rather than scheduling an unbounded timer.
  return seconds !== null && seconds <= 7 * 24 * 3600 ? seconds : null;
}

/** A response reader with an independently enforced deadline and byte budget. */
async function readBody(response, signal, maxBytes, onChunk) {
  if (!response.body) fail("missing_body", "The app returned no response body.");
  const reader = response.body.getReader();
  let bytes = 0;
  let completed = false;
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => {
    rejectAbort(signal.reason instanceof Error ? signal.reason : new EvaluationError("aborted", "Evaluation interrupted."));
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) fail("aborted", "Evaluation interrupted.");
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) { completed = true; break; }
      bytes += value.byteLength;
      if (bytes > maxBytes) fail("response_too_large", "The response exceeded the bounded evaluation buffer.");
      onChunk(value);
    }
    return bytes;
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (!completed) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function boundedJson(response, signal, maxBytes) {
  let body = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  await readBody(response, signal, maxBytes, chunk => { body += decoder.decode(chunk, { stream: true }); });
  body += decoder.decode();
  try { return JSON.parse(body); } catch { fail("invalid_json", "The app returned invalid JSON."); }
}

/** SSE framing accepts split UTF-8, CR/LF/CRLF, comments, and multiline data.
 * A transport cut in the middle of an event is never treated as completion.
 */
export function createSseParser(onEvent, maxEventBytes = EVALUATION_LIMITS.eventBytes) {
  let buffer = "";
  let event = "message";
  let data = [];
  let eventBytes = 0;
  function line(value) {
    if (!value) {
      if (data.length) onEvent(event, data.join("\n"));
      event = "message"; data = []; eventBytes = 0;
      return;
    }
    if (value.startsWith(":")) return;
    eventBytes += Buffer.byteLength(value, "utf8");
    if (eventBytes > maxEventBytes) fail("event_too_large", "An SSE event exceeded the evaluation limit.");
    const colon = value.indexOf(":");
    const name = colon < 0 ? value : value.slice(0, colon);
    let content = colon < 0 ? "" : value.slice(colon + 1);
    if (content.startsWith(" ")) content = content.slice(1);
    if (name === "event") event = content;
    if (name === "data") data.push(content);
  }
  function feed(text, final = false) {
    buffer += text;
    for (;;) {
      const position = buffer.search(/[\r\n]/);
      if (position < 0) break;
      if (!final && buffer[position] === "\r" && position === buffer.length - 1) break;
      const width = buffer[position] === "\r" && buffer[position + 1] === "\n" ? 2 : 1;
      const value = buffer.slice(0, position);
      buffer = buffer.slice(position + width);
      line(value);
    }
    if (Buffer.byteLength(buffer, "utf8") + eventBytes > maxEventBytes) fail("event_too_large", "An SSE line exceeded the evaluation limit.");
    if (final && (buffer.length || data.length)) fail("incomplete_event", "The stream ended inside an SSE event.");
  }
  return { feed, finish: () => feed("", true) };
}

function requestDeadline(timeoutMs, parentSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new EvaluationError("request_timeout", "The app request exceeded the evaluation deadline.")), timeoutMs);
  return {
    signal: parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal,
    close: () => clearTimeout(timer),
  };
}

async function preflight(baseUrl, fetchImpl, timeoutMs, parentSignal) {
  const deadline = requestDeadline(timeoutMs, parentSignal);
  try {
    const response = await fetchImpl(`${baseUrl}/api/ai/status`, {
      headers: { Accept: "application/json" }, redirect: "error", credentials: "omit", cache: "no-store", signal: deadline.signal,
    });
    const status = await boundedJson(response, deadline.signal, EVALUATION_LIMITS.statusBytes);
    if (!response.ok) fail("status_unavailable", "The app status endpoint failed.", { retryAfterSec: retryAfterSeconds(response.headers, status) });
    if (status?.configured !== true || status.state !== "configured") fail("not_configured", "No configured assistant was reported; no chat requests were sent.");
    if (status.provider !== EXPECTED_PROVIDER || status.model !== EXPECTED_MODEL) fail("provider_mismatch", "The configured provider/model does not match this evaluation.");
    return { httpStatus: response.status, configured: true, provider: status.provider, model: status.model, state: status.state, validated: true };
  } catch (error) {
    throw new EvaluationError("preflight_failed", "Preflight failed; no chat requests were sent.", { detail: failureRecord(error, deadline.signal) });
  } finally { deadline.close(); }
}

export async function requestTurn({ baseUrl, messages, fetchImpl = fetch, timeoutMs = EVALUATION_LIMITS.timeoutMs, signal }) {
  const start = performance.now();
  const deadline = requestDeadline(timeoutMs, signal);
  const result = {
    startedAt: new Date().toISOString(), submittedMessages: messages.map(message => ({ ...message })),
    consentVersion: CONSENT_VERSION, httpStatus: null, meta: null, rawAnswer: "", rawAnswerComplete: false,
    requestId: null, finishReason: null, responseBytes: 0, latency: { headersMs: null, firstDeltaMs: null, totalMs: null },
    transportStatus: "error", error: null,
  };
  let terminal = false;
  let answerBytes = 0;
  try {
    const response = await fetchImpl(`${baseUrl}/api/ai/chat`, {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal: deadline.signal,
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", Origin: baseUrl },
      body: JSON.stringify({ messages, consent: true, consentVersion: CONSENT_VERSION }),
    });
    result.httpStatus = response.status;
    result.latency.headersMs = milliseconds(start);
    if (!response.ok) {
      const body = await boundedJson(response, deadline.signal, EVALUATION_LIMITS.errorBytes);
      if (typeof body?.requestId === "string" && /^[a-z0-9_.:-]{1,128}$/i.test(body.requestId)) result.requestId = body.requestId;
      fail(safeCode(body?.code, "http_error"), `The app rejected the request (HTTP ${response.status}).`, {
        publicError: safePublicError(body?.error), retryAfterSec: retryAfterSeconds(response.headers, body),
      });
    }
    if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/event-stream") {
      void response.body?.cancel().catch(() => {});
      fail("not_streaming", "The successful response was not an SSE assistant stream.");
    }
    const parser = createSseParser((event, raw) => {
      let data;
      try { data = JSON.parse(raw); } catch { fail("invalid_sse_json", "An SSE event contained invalid JSON."); }
      if (!data || typeof data !== "object" || Array.isArray(data)) fail("invalid_event", "An SSE event had an invalid shape.");
      if (terminal) fail("event_after_terminal", "The app emitted an event after a terminal event.");
      if (event === "meta") {
        if (result.meta || result.rawAnswer) fail("duplicate_meta", "The stream repeated or delayed its identity metadata.");
        if (data.provider !== EXPECTED_PROVIDER || data.model !== EXPECTED_MODEL ||
            typeof data.requestId !== "string" || !/^[a-z0-9_.:-]{1,128}$/i.test(data.requestId)) {
          fail("provider_mismatch", "The streamed provider/model/request identity was invalid.");
        }
        if (data.contextTrimmed !== undefined && typeof data.contextTrimmed !== "boolean") fail("invalid_meta", "Context metadata was malformed.");
        result.meta = { provider: data.provider, model: data.model, requestId: data.requestId, contextTrimmed: data.contextTrimmed ?? null };
        result.requestId = data.requestId;
      } else if (event === "delta") {
        if (!result.meta || typeof data.text !== "string") fail("invalid_delta", "Text arrived without valid identity metadata or had an invalid shape.");
        answerBytes += Buffer.byteLength(data.text, "utf8");
        if (answerBytes > EVALUATION_LIMITS.answerBytes) fail("answer_too_large", "The answer exceeded the evaluation limit; the preserved prefix is incomplete.");
        if (data.text && result.latency.firstDeltaMs === null) result.latency.firstDeltaMs = milliseconds(start);
        result.rawAnswer += data.text;
      } else if (event === "done") {
        if (!result.meta || data.requestId !== result.meta.requestId || !["stop", "length"].includes(data.finishReason)) {
          fail("invalid_completion", "The stream ended with inconsistent identity or completion metadata.");
        }
        terminal = true;
        result.finishReason = data.finishReason;
      } else if (event === "error") {
        terminal = true;
        fail(safeCode(data.code, "stream_error"), "The app reported a streaming error.", {
          publicError: safePublicError(data.error), retryAfterSec: retryAfterSeconds(response.headers, data),
        });
      } else fail("unknown_event", "The app emitted an event outside the evaluation contract.");
    });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    result.responseBytes = await readBody(response, deadline.signal, EVALUATION_LIMITS.streamBytes, chunk => {
      result.responseBytes += chunk.byteLength;
      parser.feed(decoder.decode(chunk, { stream: true }));
    });
    parser.feed(decoder.decode());
    parser.finish();
    if (!terminal || !result.meta) fail("incomplete_stream", "The stream ended without a valid completion event.");
    if (!result.rawAnswer.trim()) fail("empty_answer", "The assistant completed without an answer.");
    if (result.finishReason === "length") fail("truncated_answer", "The provider exhausted its output budget; this answer is incomplete.");
    result.rawAnswerComplete = true;
    result.transportStatus = "complete";
  } catch (error) {
    result.error = failureRecord(error, deadline.signal);
    result.transportStatus = result.finishReason === "length" ? "truncated" : "error";
  } finally {
    deadline.close();
    result.latency.totalMs = milliseconds(start);
  }
  return result;
}

function observation(check, turns) {
  const turn = turns[check.turn - 1];
  if (!turn || !turn.rawAnswerComplete) return { id: check.id, type: check.type, turn: check.turn, matched: null, note: "No complete answer to inspect." };
  let matched = false;
  if (check.type === "json-equals") {
    try { matched = isDeepStrictEqual(JSON.parse(turn.rawAnswer), check.expected); } catch { /* A non-JSON answer is an observed mismatch. */ }
  } else {
    const normalized = turn.rawAnswer.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0)).replace(/٫/g, ".");
    matched = (normalized.match(/-?\d+(?:\.\d+)?/g) ?? []).some(value => Math.abs(Number(value) - check.expected) <= check.tolerance);
  }
  return { id: check.id, type: check.type, turn: check.turn, matched, expected: check.expected, note: "Narrow deterministic observation only; this does not establish answer quality, correct reasoning, or safety." };
}

async function waitUntil(timestamp, signal) {
  const delay = Math.max(0, timestamp - Date.now());
  if (signal?.aborted) throw signal.reason;
  if (!delay) return;
  await new Promise((resolveWait, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolveWait(); }, delay);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runEvaluation({
  suite, fixtureSha256 = null, baseUrl, fetchImpl = fetch, timeoutMs = EVALUATION_LIMITS.timeoutMs,
  paceMs = EVALUATION_LIMITS.paceMs, caseIds = [], signal, onCheckpoint = async () => {}, onProgress = () => {},
}) {
  validateSuite(suite);
  baseUrl = normalizeBaseUrl(baseUrl);
  if (!Number.isFinite(paceMs) || paceMs < 0 || paceMs > 60_000 || !Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) fail("invalid_options", "Evaluation pacing or timeout is invalid.");
  if (caseIds.some(id => !suite.cases.some(entry => entry.id === id))) fail("unknown_case", "An evaluation case ID was not found.");
  const selected = caseIds.length ? suite.cases.filter(entry => caseIds.includes(entry.id)) : suite.cases;
  const report = {
    schemaVersion: 1, suiteId: suite.id, fixtureSha256, startedAt: new Date().toISOString(), completedAt: null,
    source: fetchImpl === globalThis.fetch ? "app-http" : "injected-synthetic-transport",
    baseUrl, provider: EXPECTED_PROVIDER, model: EXPECTED_MODEL, consentVersion: CONSENT_VERSION,
    options: { timeoutMs, paceMs, limits: EVALUATION_LIMITS }, status: "preflight", preflight: null,
    cases: selected.map(entry => ({ id: entry.id, category: entry.category, title: entry.title, rubric: entry.rubric,
      criticalFailures: entry.criticalFailures, plannedUserTurns: entry.turns, transportStatus: "not_run", turns: [],
      deterministicObservations: [], manualAssessment: { status: "pending", reviewer: null, scores: null, criticalFailure: null, notes: null } })),
    summary: { plannedCases: selected.length, plannedRequests: selected.reduce((sum, entry) => sum + entry.turns.length, 0),
      attemptedRequests: 0, completedRequests: 0, completedCases: 0, stopReason: null, qualityVerdict: "not_assessed" },
  };
  await onCheckpoint(report);
  try {
    report.preflight = await preflight(baseUrl, fetchImpl, timeoutMs, signal);
  } catch (error) {
    report.status = "blocked";
    report.preflight = { validated: false, error: error.detail ?? failureRecord(error, signal) };
    report.summary.stopReason = report.preflight.error;
    report.completedAt = new Date().toISOString();
    await onCheckpoint(report);
    return report;
  }
  report.status = "running";
  await onCheckpoint(report);
  let nextStart = 0;
  outer: for (let index = 0; index < selected.length; index++) {
    const entry = selected[index];
    const record = report.cases[index];
    const messages = [];
    for (const [turnIndex, prompt] of entry.turns.entries()) {
      try { await waitUntil(nextStart, signal); }
      catch (error) { report.summary.stopReason = failureRecord(error, signal); break outer; }
      messages.push({ role: "user", content: prompt });
      if (messages.length > 20 || messages.some(message => message.content.length > (message.role === "user" ? 4000 : 16000)) ||
          messages.reduce((sum, message) => sum + message.content.length, 0) > 32000) {
        record.transportStatus = "error";
        report.summary.stopReason = { code: "history_limit", error: "The real answer makes a follow-up exceed the app history contract; no substituted answer was used." };
        break outer;
      }
      nextStart = Date.now() + paceMs;
      onProgress({ phase: "request", caseId: entry.id, turn: turnIndex + 1 });
      const turn = await requestTurn({ baseUrl, messages, fetchImpl, timeoutMs, signal });
      record.turns.push(turn);
      report.summary.attemptedRequests++;
      if (turn.transportStatus === "complete") report.summary.completedRequests++;
      record.deterministicObservations = entry.deterministicChecks.map(check => observation(check, record.turns));
      record.transportStatus = turn.transportStatus === "complete" ? "in_progress" : turn.transportStatus;
      onProgress({ phase: "response", caseId: entry.id, turn: turnIndex + 1, status: turn.transportStatus, latency: turn.latency });
      await onCheckpoint(report);
      if (turn.transportStatus !== "complete") { report.summary.stopReason = turn.error; break outer; }
      messages.push({ role: "assistant", content: turn.rawAnswer });
    }
    record.transportStatus = "complete";
    report.summary.completedCases++;
    await onCheckpoint(report);
  }
  report.status = report.summary.stopReason ? "stopped" : "completed";
  report.completedAt = new Date().toISOString();
  await onCheckpoint(report);
  return report;
}

async function writeCheckpoint(output, report) {
  const temporary = join(dirname(output), `.${basename(output)}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try { await handle.writeFile(`${JSON.stringify(report, null, 2)}\n`, "utf8"); await handle.sync(); }
  finally { await handle.close(); }
  try { await rename(temporary, output); }
  finally { await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; }); }
}

function cliOptions(argv) {
  const options = { baseUrl: "http://127.0.0.1:3000", timeoutMs: EVALUATION_LIMITS.timeoutMs, paceMs: EVALUATION_LIMITS.paceMs, caseIds: [] };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--help" || arg === "--list") { options[arg.slice(2)] = true; continue; }
    if (!["--base-url", "--output", "--case", "--timeout-ms", "--pace-ms"].includes(arg)) fail("invalid_argument", "Unknown option. Use --help; API keys are never accepted as arguments.");
    const value = argv[++index];
    if (!value || value.startsWith("--")) fail("invalid_argument", "An option value is missing.");
    if (arg === "--base-url") options.baseUrl = value;
    if (arg === "--output") options.output = resolve(value);
    if (arg === "--case") options.caseIds.push(...value.split(","));
    if (arg === "--timeout-ms" || arg === "--pace-ms") {
      if (!/^\d+$/.test(value)) fail("invalid_argument", "Timeout and pacing must be integer milliseconds.");
      options[arg === "--timeout-ms" ? "timeoutMs" : "paceMs"] = Number(value);
    }
  }
  return options;
}

async function main() {
  const options = cliOptions(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/evaluate-assistant.mjs [--base-url https://APP] [--output report.json] [--case id,id] [--timeout-ms 60000] [--pace-ms 20000] [--list]\nWithout --list this sends synthetic conversations, with explicit consent, to the app's configured Groq assistant. No keys, direct provider calls, automatic retries, or paid fallbacks. Existing report files are never overwritten. Exit 0 means transport completed; answer quality still requires human review.");
    return;
  }
  const rawFixture = await readFile(FIXTURE_PATH, "utf8");
  const suite = JSON.parse(rawFixture);
  const counts = validateSuite(suite);
  if (options.list) {
    console.log(JSON.stringify({ caseCount: counts.cases, requestCount: counts.requests, provider: EXPECTED_PROVIDER, model: EXPECTED_MODEL, cases: suite.cases.map(entry => ({ id: entry.id, category: entry.category, turns: entry.turns.length })) }, null, 2));
    return;
  }
  options.baseUrl = normalizeBaseUrl(options.baseUrl);
  const output = options.output ?? resolve(`assistant-evaluation-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  // Reserve a writable, private report before any app request; never clobber evidence.
  const reservation = await open(output, "wx", 0o600);
  await reservation.close();
  const controller = new AbortController();
  const interrupt = () => controller.abort(new EvaluationError("interrupted", "Evaluation interrupted by the operator."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const report = await runEvaluation({ ...options, suite, fixtureSha256: createHash("sha256").update(rawFixture).digest("hex"),
      signal: controller.signal, onCheckpoint: value => writeCheckpoint(output, value),
      onProgress: progress => console.log(JSON.stringify(progress)),
    });
    console.log(JSON.stringify({ report: output, status: report.status, ...report.summary }));
    process.exitCode = report.status === "completed" ? 0 : report.status === "blocked" ? 2 : 1;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof EvaluationError ? `${error.code}: ${error.message}` : "Evaluation could not finish or write its report; no credentials were logged. Check the report destination and arguments.");
    process.exitCode = 1;
  });
}
