#!/usr/bin/env node
/** Run the reviewed candidate with a disposable database and server-only key.
 * Successful transport collects evidence; it never approves answer quality.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, appendFile, chmod, mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const isolationOnly = args.length === 1 && args[0] === "--isolation-check";
const origin = "http://127.0.0.1:3347";
const model = "openai/gpt-oss-120b";
const output = join(root, "artifacts/assistant-live-evaluation");
const children = new Set();
const controller = new AbortController();

function start(argv, env, stdio = "ignore") {
  const child = spawn(process.execPath, argv, { cwd: root, env, stdio });
  children.add(child);
  child.once("exit", () => children.delete(child));
  child.once("error", () => children.delete(child));
  return child;
}

async function finished(child, message) {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolveExit, reject) => {
    child.once("error", () => reject(new Error(message)));
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(message));
      else resolveExit(code ?? 1);
    });
  });
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolveExit => child.once("exit", resolveExit));
  child.kill("SIGTERM");
  let timer;
  const grace = new Promise(resolveGrace => { timer = setTimeout(resolveGrace, 4_000); });
  await Promise.race([exited, grace]);
  clearTimeout(timer);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

function interrupted() {
  controller.abort();
  for (const child of children) child.kill("SIGTERM");
}

async function authorizeReportUpload(key) {
  const reportPath = join(output, "report.json");
  let size;
  try { size = (await stat(reportPath)).size; }
  catch (error) { if (error.code === "ENOENT") return; throw error; }
  let valid = size > 0 && size <= 4 * 1024 * 1024;
  if (valid) {
    const raw = await readFile(reportPath, "utf8");
    valid = !raw.includes(key);
    try {
      const report = JSON.parse(raw);
      valid = valid && report.schemaVersion === 1 && report.source === "app-http" && report.provider === "groq" && report.model === model;
    } catch { valid = false; }
  }
  if (!valid) {
    await unlink(reportPath);
    await unlink(join(output, "run-context.json")).catch(() => {});
    throw new Error("The evaluation artifact failed its privacy or format check; it will not be uploaded.");
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, "report_ready=true\n", "utf8");
}

async function main() {
  if (args.length && !isolationOnly) throw new Error("Only --isolation-check is accepted. Credentials are never accepted as arguments.");
  const key = isolationOnly ? "" : process.env.GROQ_API_KEY?.trim();
  if (!isolationOnly && !key) throw new Error("Configure the GROQ_API_KEY Actions secret before collecting live evidence. No model requests were made.");
  await access(join(root, ".next/standalone/server.js"));
  const temporary = await mkdtemp(join(tmpdir(), "deraak-assistant-evaluation-"));
  await chmod(temporary, 0o700);
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  try {
    const database = join(temporary, "synthetic.db");
    await writeFile(database, "", { flag: "wx", mode: 0o600 });
    // Intentionally do not inherit production variables, other provider keys,
    // GitHub tokens, production encryption keys, or the caller's database URL.
    const appEnv = {
      PATH: process.env.PATH ?? "",
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      HOSTNAME: "127.0.0.1",
      PORT: "3347",
      APP_PUBLIC_ORIGIN: origin,
      DATABASE_URL: `file:${database}`,
      RATE_LIMIT_BACKEND: "db",
      TRUSTED_PROXY_COUNT: "1",
      VISIT_LOG_FILE: join(temporary, "visits.log"),
      PRIVATE_FIELDS_MAINTENANCE: "off",
      EVIDENCE_ENCRYPTION_KEY_VERSION: "1",
      GROQ_MODEL: model,
    };
    for (const name of ["BLACKMAIL_SALT", "IDENTIFIER_HASH_SECRET", "DELETION_PIN_SECRET", "VERIFICATION_CODE_SECRET", "EVIDENCE_ENCRYPTION_KEY", "IP_HASH_SECRET", "IP_ENCRYPTION_KEY"]) {
      appEnv[name] = randomBytes(32).toString("hex");
    }
    const migration = start(["node_modules/prisma/build/index.js", "migrate", "deploy"], appEnv);
    if (await finished(migration, "The isolated database could not be initialized.")) throw new Error("The isolated database could not be initialized.");
    if (controller.signal.aborted) throw new Error("Evaluation interrupted before model requests.");
    const server = start([".next/standalone/server.js"], { ...appEnv, GROQ_API_KEY: key ?? "" });
    let bootError = false;
    server.on("error", () => { bootError = true; });
    const readyDeadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < readyDeadline && !controller.signal.aborted && server.exitCode === null && !bootError) {
      try { ready = (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1_000) })).ok; } catch { /* Startup is bounded; server logs are not exported. */ }
      if (ready) break;
      await delay(200, undefined, { signal: controller.signal });
    }
    if (!ready) throw new Error("The isolated candidate did not become ready; no model requests were made.");
    if (isolationOnly) {
      const status = await fetch(`${origin}/api/ai/status`, { signal: AbortSignal.timeout(3_000) }).then(response => response.json());
      if (status.provider !== "groq" || status.model !== model || status.configured !== false) throw new Error("The credential-free isolation check failed.");
      console.log(JSON.stringify({ mode: "isolation-only-no-model-requests", database: "fresh-synthetic", health: "ready", provider: status.provider, configured: status.configured }));
      return;
    }
    await mkdir(output, { recursive: true, mode: 0o700 });
    const candidate = process.env.ASSISTANT_CANDIDATE_SHA;
    const runId = process.env.GITHUB_RUN_ID;
    const attempt = process.env.GITHUB_RUN_ATTEMPT;
    await writeFile(join(output, "run-context.json"), `${JSON.stringify({
      mode: "live-provider-via-isolated-local-app",
      sourceCommit: /^[a-f0-9]{40}$/.test(candidate ?? "") ? candidate : null,
      workflowRunId: /^\d+$/.test(runId ?? "") ? runId : null,
      workflowRunAttempt: /^\d+$/.test(attempt ?? "") ? attempt : null,
      startedAt: new Date().toISOString(),
      model,
      database: "fresh disposable synthetic SQLite; no production data or encryption keys",
      acceptance: "Answer quality requires separate human review, including every critical failure rubric.",
    }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    const evaluation = start([
      "scripts/evaluate-assistant.mjs", "--base-url", origin,
      "--output", join(output, "report.json"),
    ], { PATH: appEnv.PATH, NODE_ENV: "production" }, ["ignore", "inherit", "inherit"]);
    process.exitCode = await finished(evaluation, "Live evaluation interrupted; review any checkpoint before retrying.");
    console.log("Transport results were collected for manual review; this does not approve answer quality or deploy the candidate.");
  } finally {
    try {
      await Promise.all([...children].map(stop));
      if (!isolationOnly) await authorizeReportUpload(key);
    } finally {
      await rm(temporary, { recursive: true, force: true });
      process.removeListener("SIGINT", interrupted);
      process.removeListener("SIGTERM", interrupted);
    }
  }
}

main().catch(error => {
  // Only our fixed messages are printed; unexpected errors never dump objects,
  // environment variables, child output, paths, or provider response bodies.
  const message = error instanceof Error && /^(Only |Configure |The isolated |The evaluation artifact |Evaluation interrupted|The credential-free|Live evaluation interrupted)/.test(error.message)
    ? error.message
    : "Evaluation setup could not finish. No credentials or server logs were exported.";
  console.error(message);
  process.exitCode = 1;
});
