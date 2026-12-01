import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import ts from "typescript";

const require = createRequire(import.meta.url);
function loadTs(file, overrides = {}, expose = "", globals = {}) {
  const source = readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    reportDiagnostics: true,
  });
  assert.equal(diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const testModule = { exports: {} };
  const localRequire = id => {
    if (id in overrides) return overrides[id];
    if (id === "./ssrf-guard") return guard;
    return require(id);
  };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText + expose)(localRequire, testModule, testModule.exports, ...Object.values(globals));
  return testModule.exports;
}
const guard = loadTs("src/lib/security/ssrf-guard.ts");
const { createGuardedHttpClient, OutboundRequestError } = loadTs("src/lib/security/guarded-http.ts");
const { readBoundedBody, readBoundedJson, readBoundedFormData, RequestBodyError } = loadTs("src/lib/security/request-body.ts");
const publicAnswer = async () => [{ address: "93.184.216.34", family: 4 }];

function fakeTransport(routes) {
  const calls = [];
  const request = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    const call = { url: url.toString(), options, req, response: null, addresses: null, bytesEmitted: 0 };
    calls.push(call);
    req.end = () => queueMicrotask(() => {
      if (req.destroyed) return;
      options.lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true }, (error, addresses) => {
        assert.ifError(error);
        call.addresses = addresses;
      });
      const entry = routes[url.toString()] ?? {};
      if (entry.noHeaders) return;
      const response = new PassThrough();
      response.statusCode = entry.status ?? 200;
      response.headers = entry.headers ?? { "content-type": "text/html" };
      response.complete = false;
      call.response = response;
      callback(response);
      if (response.destroyed || entry.stall) return;
      for (const chunk of entry.chunks ?? [Buffer.from("<html>fixture</html>")]) {
        if (response.destroyed) break;
        call.bytesEmitted += chunk.length;
        response.write(chunk);
      }
      if (!response.destroyed) {
        response.complete = true;
        response.end();
      }
    });
    return req;
  };
  return { request, calls };
}

test("public-unicast classifier rejects private, mapped, reserved and transition targets", () => {
  for (const ip of ["127.0.0.1", "10.2.3.4", "169.254.169.254", "100.64.0.1", "192.0.2.1", "::1",
    "0:0:0:0:0:0:0:1", "fc00::1", "fe80::1", "fec0::1", "::ffff:127.0.0.1", "::ffff:7f00:1",
    "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "3fff::1", "ff02::1", "::8.8.8.8", "fe80::1%eth0", "invalid"]) {
    assert.equal(guard.isPrivateIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(guard.isPrivateIp(ip), false, ip);
  }
});

test("guard rejects forbidden syntax and mixed public/private DNS without opening sockets", async () => {
  for (const url of ["file:///etc/passwd", "https://user:pass@example.test", "http://example.test:8080",
    "http://localhost.", "http://metadata.internal", "http://2130706433", "http://0x7f000001"]) {
    const result = await guard.guardOutboundUrl(url, { resolve: publicAnswer });
    assert.equal(result.ok, false, url);
  }
  const result = await guard.guardOutboundUrl("https://mixed.test", {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }],
  });
  assert.equal(result.ok, false);
});

test("redirect to private destination is blocked before the second request", async () => {
  for (const destination of ["http://127.0.0.1/admin", "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:127.0.0.1]/", "http://inside.test/", "http://other.test:8080/", "file:///etc/passwd"]) {
    const network = fakeTransport({ "https://public.test/": { status: 302, headers: { location: destination } } });
    const get = createGuardedHttpClient({
      request: network.request,
      resolve: async host => [{ address: host === "inside.test" ? "10.0.0.1" : "93.184.216.34", family: 4 }],
    });
    await assert.rejects(get("https://public.test/"), error => error instanceof OutboundRequestError && error.code === "blocked");
    assert.equal(network.calls.length, 1, destination);
    assert.equal(network.calls[0].req.destroyed, true);
    assert.equal(network.calls[0].response.destroyed, true);
  }
});

test("relative redirects are checked and sockets use only the approved DNS answers", async () => {
  let resolutions = 0;
  const network = fakeTransport({
    "https://public.test/": { status: 302, headers: { location: "/final" } },
    "https://public.test/final": { chunks: [Buffer.from("done")] },
  });
  const get = createGuardedHttpClient({
    request: network.request,
    resolve: async () => { resolutions++; return [{ address: "93.184.216.34", family: 4 }]; },
  });
  const result = await get("https://public.test/");
  assert.equal(Buffer.from(result.body).toString(), "done");
  assert.deepEqual(result.chain, ["https://public.test/", "https://public.test/final"]);
  assert.equal(resolutions, 2);
  for (const call of network.calls) {
    assert.deepEqual(call.addresses, [{ address: "93.184.216.34", family: 4 }]);
    assert.equal(call.options.agent, false);
    assert.equal(call.options.headers["Accept-Encoding"], "identity");
    assert.equal(call.req.destroyed, true);
  }
});

test("DNS rebinding cannot trigger a second uncontrolled resolution", async () => {
  let resolutions = 0;
  const network = fakeTransport({});
  const get = createGuardedHttpClient({
    request: network.request,
    resolve: async () => [{ address: ++resolutions === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }],
  });
  await get("https://public.test/");
  assert.equal(resolutions, 1);
  assert.deepEqual(network.calls[0].addresses, [{ address: "93.184.216.34", family: 4 }]);
  const pinned = await guard.guardOutboundUrl("https://public.test/", { resolve: publicAnswer });
  guard.pinnedLookup(pinned)("different.test", {}, error => assert.ok(error));
});

test("redirect loops, budgets and late private hops never return an incomplete success", async () => {
  for (const routes of [
    { "https://public.test/": { status: 302, headers: { location: "/" } } },
    { "https://public.test/": { status: 302, headers: { location: "/two" } },
      "https://public.test/two": { status: 302, headers: { location: "/three" } } },
    { "https://public.test/": { status: 302, headers: { location: "/two" } },
      "https://public.test/two": { status: 302, headers: { location: "http://10.0.0.1/" } } },
  ]) {
    const network = fakeTransport(routes);
    const get = createGuardedHttpClient({ request: network.request, resolve: publicAnswer });
    await assert.rejects(get("https://public.test/", { maxRedirects: 1 }));
    assert.ok(network.calls.length <= 2);
    assert.ok(network.calls.every(call => call.req.destroyed));
  }
});

test("body bound is enforced while streaming with missing or false Content-Length", async () => {
  for (const length of [undefined, "2", "100"]) {
    const headers = { "content-type": "text/html" };
    if (length) headers["content-length"] = length;
    const network = fakeTransport({ "https://public.test/": { headers, chunks: Array.from({ length: 8 }, () => Buffer.alloc(4)) } });
    const get = createGuardedHttpClient({ request: network.request, resolve: publicAnswer });
    await assert.rejects(get("https://public.test/", { maxBytes: 8 }), error => error.code === "too-large");
    assert.ok(network.calls[0].bytesEmitted <= 12);
    assert.equal(network.calls[0].response.destroyed, true);
  }
});

test("non-HTML, error responses and redirects are closed without reading their bodies", async () => {
  for (const entry of [
    { status: 500, headers: { "content-type": "text/html" } },
    { status: 200, headers: { "content-type": "application/pdf" } },
  ]) {
    const network = fakeTransport({ "https://public.test/": entry });
    const get = createGuardedHttpClient({ request: network.request, resolve: publicAnswer });
    const result = await get("https://public.test/", { bodyTypes: ["text/html"] });
    assert.equal(result.body.length, 0);
    assert.equal(network.calls[0].bytesEmitted, 0);
    assert.equal(network.calls[0].response.destroyed, true);
  }
  const network = fakeTransport({ "https://public.test/": { headers: { "content-type": "text/html", "content-encoding": "gzip" } } });
  await assert.rejects(createGuardedHttpClient({ request: network.request, resolve: publicAnswer })("https://public.test/"), error => error.code === "encoding");
});

test("deadline destroys an active response and request", async () => {
  for (const entry of [{ stall: true }, { noHeaders: true }]) {
    const network = fakeTransport({ "https://public.test/": entry });
    const get = createGuardedHttpClient({ request: network.request, resolve: publicAnswer });
    await assert.rejects(get("https://public.test/", { timeoutMs: 15 }), error => error.name === "TimeoutError");
    assert.equal(network.calls[0].req.destroyed, true);
    if (network.calls[0].response) assert.equal(network.calls[0].response.destroyed, true);
  }
});

test("cancellation during DNS prevents a late lookup from opening any connection", async () => {
  let resolveDns;
  const network = fakeTransport({});
  const controller = new AbortController();
  const get = createGuardedHttpClient({ request: network.request, resolve: () => new Promise(resolve => { resolveDns = resolve; }) });
  const pending = get("https://public.test/", { signal: controller.signal });
  controller.abort(new DOMException("cancelled", "AbortError"));
  await assert.rejects(pending, error => error.name === "AbortError");
  resolveDns(await publicAnswer());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(network.calls.length, 0);
});

function requestStream(chunks, headers = {}, stall = false) {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      if (!stall) controller.close();
    },
    cancel() { cancelled = true; },
  });
  const request = new Request("https://app.test/upload", { method: "POST", body, headers, duplex: "half" });
  return { request, cancelled: () => cancelled };
}

test("incoming body bound works without Content-Length and ignores understated lengths", async () => {
  for (const headers of [{}, { "content-length": "1" }]) {
    const fixture = requestStream([Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)], headers, true);
    await assert.rejects(readBoundedBody(fixture.request, 10), error => error instanceof RequestBodyError && error.status === 413);
    assert.equal(fixture.cancelled(), true);
  }
});

test("incoming oversized advertised bodies are rejected without parsing; stalled bodies cancel", async () => {
  const large = requestStream([], { "content-length": "1000" }, true);
  await assert.rejects(readBoundedBody(large.request, 10), error => error.status === 413);
  assert.equal(large.cancelled(), true);
  const stalled = requestStream([], {}, true);
  await assert.rejects(readBoundedBody(stalled.request, 10, { timeoutMs: 15 }), error => error.status === 408);
  assert.equal(stalled.cancelled(), true);
});

test("bounded JSON and multipart parsing accept valid requests and reject malformed payloads", async () => {
  const request = new Request("https://app.test", { method: "POST", body: JSON.stringify({ url: "https://public.test/" }) });
  assert.deepEqual(await readBoundedJson(request, 1024), { url: "https://public.test/" });
  await assert.rejects(readBoundedJson(new Request("https://app.test", { method: "POST", body: "{" }), 1024), error => error.status === 400);
  const form = new FormData();
  form.set("category", "صور");
  form.set("file", new Blob(["small fixture"], { type: "text/plain" }), "fixture.txt");
  const multipart = new Request("https://app.test", { method: "POST", body: form });
  const parsed = await readBoundedFormData(multipart, 4096);
  assert.equal(parsed.get("category"), "صور");
  assert.equal(await parsed.get("file").text(), "small fixture");
  await assert.rejects(readBoundedFormData(new Request("https://app.test", { method: "POST", body: "invalid" }), 4096), error => error.status === 400);
});
test("TLS certificate inspection pins DNS, preserves SNI, reports invalid certificates and closes on abort", async () => {
  const sockets = [];
  let stall = false;
  const tls = {
    connect(options, connected) {
      const socket = new EventEmitter();
      socket.options = options;
      socket.authorized = false;
      socket.destroyed = false;
      socket.destroy = () => { socket.destroyed = true; };
      socket.getPeerCertificate = () => ({
        valid_to: new Date(Date.now() + 86_400_000).toISOString(), issuer: { O: "fixture" }, subject: { CN: "public.test" },
      });
      sockets.push(socket);
      if (!stall) queueMicrotask(connected);
      return socket;
    },
  };
  const scanner = loadTs("src/lib/security/url-scanner.ts", {
    "node:tls": tls,
    "@/lib/scanner": { extractHost: url => new URL(url).hostname, BRANDS: [] },
    "./feeds": {},
    "./guarded-http": { guardedGet: async () => { throw new Error("unused"); } },
  }, "\nmodule.exports.__inspect = inspectCertificate;");
  const target = await guard.guardOutboundUrl("https://public.test/", { resolve: publicAnswer });
  const result = await scanner.__inspect(target);
  assert.equal(result.authorized, false);
  assert.equal(sockets[0].options.servername, "public.test");
  sockets[0].options.lookup("public.test", { all: true }, (error, addresses) => {
    assert.ifError(error);
    assert.deepEqual(addresses, [{ address: "93.184.216.34", family: 4 }]);
  });
  assert.equal(sockets[0].destroyed, true);
  stall = true;
  const controller = new AbortController();
  const pending = scanner.__inspect(target, controller.signal);
  controller.abort();
  assert.equal((await pending).ok, false);
  assert.equal(sockets[1].destroyed, true);
});

test("content-scanner results do not count skipped or unsuccessful content as safety evidence", async () => {
  let response;
  const scanner = loadTs("src/lib/security/url-scanner.ts", {
    "@/lib/scanner": { extractHost: url => new URL(url).hostname, BRANDS: [] },
    "./feeds": {},
    "./guarded-http": { guardedGet: async () => {
      if (response instanceof Error) throw response;
      return response;
    } },
  }, "\nmodule.exports.__content = testContentScan;");
  for (const [status, type] of [[500, "text/html"], [200, "application/pdf"], [200, "text/html-bogus"]]) {
    response = { url: "https://public.test/", status, headers: new Headers({ "content-type": type }), body: Buffer.alloc(0) };
    assert.equal((await scanner.__content("https://public.test/", "public.test")).status, "skipped");
  }
  response = new OutboundRequestError("too-large", "bounded");
  assert.equal((await scanner.__content("https://public.test/", "public.test")).status, "skipped");
  response = { url: "https://public.test/", status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from("<html><p>fixture</p></html>") };
  assert.equal((await scanner.__content("https://public.test/", "public.test")).status, "pass");
});

test("cancelling one scanner does not poison a shared feed refresh for another scanner", async () => {
  const calls = [];
  let complete;
  const feeds = loadTs("src/lib/security/feeds.ts", {}, "", {
    fetch: (url, options) => {
      calls.push({ url, options });
      return new Promise(resolve => { complete = resolve; });
    },
  });
  const controller = new AbortController();
  const first = guard.withAbort(feeds.getPhishingDomains(), controller.signal);
  const second = feeds.getPhishingDomains();
  assert.equal(calls.length, 1);
  controller.abort();
  await assert.rejects(first, error => error.name === "AbortError");
  assert.equal(calls[0].options.signal.aborted, false);
  complete({ ok: true, text: async () => Array.from({ length: 1001 }, (_, i) => "fixture" + i + ".test").join("\n") });
  assert.equal((await second).set.size, 1001);
});

test("request-specific intelligence lookups abort with the scan and do not start fallback calls", async () => {
  for (const method of ["getDomainRdapInfo", "otxLookup", "gsbLookup", "urlhausLookup"]) {
    const calls = [];
    const feeds = loadTs("src/lib/security/feeds.ts", {}, "", {
      process: { env: { GSB_API_KEY: "fixture-key", URLHAUS_API_KEY: "fixture-key" } },
      fetch: (url, options) => {
        calls.push({ url, options });
        return new Promise((_, reject) => {
          if (options.signal.aborted) reject(options.signal.reason);
          else options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
        });
      },
    });
    const controller = new AbortController();
    const pending = method === "otxLookup"
      ? feeds[method]("https://public.test/", "public.test", controller.signal)
      : feeds[method](method === "getDomainRdapInfo" ? "public.test" : "https://public.test/", controller.signal);
    controller.abort(new DOMException("cancelled", "AbortError"));
    await assert.rejects(pending, error => error.name === "AbortError");
    assert.equal(calls.length, method === "otxLookup" ? 2 : 1);
    assert.ok(calls.every(call => call.options.signal.aborted));
  }
});

test("scanner rate limits use shared hashed buckets and fail closed without launching work", async () => {
  const calls = [];
  let unavailable = false;
  const rate = loadTs("src/lib/security/rate-limit.ts", {
    "@/lib/auth/ip": { ipHash: async () => "fixture-hmac" },
    "@/lib/auth/rate-limit": { limitKeyedSharedStrict: async (key, limit, windowMs) => {
      calls.push({ key, limit, windowMs });
      return unavailable ? { allowed: false, unavailable: true, retryAfterSec: 30 } : { allowed: true };
    } },
  });
  assert.equal((await rate.checkScanRate("93.184.216.34")).allowed, true);
  assert.deepEqual(calls, [
    { key: "scan:m1:fixture-hmac", limit: 8, windowMs: 60_000 },
    { key: "scan:h1:fixture-hmac", limit: 50, windowMs: 3_600_000 },
  ]);
  calls.length = 0;
  unavailable = true;
  assert.equal((await rate.checkScanRate("93.184.216.34")).unavailable, true);
  assert.equal(calls.length, 1);
});
