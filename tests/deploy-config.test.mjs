import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  applyDeployEnvFile,
  readDeployEnvFile,
  resolveDeployEnvFile,
  resolveProjectFile,
  resolveProjectRoot,
} from "../src/lib/auth/deploy-config.ts";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "deraak-deploy-config-"));
  mkdirSync(join(root, "db"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("source and Next standalone resolve the same project root", (t) => {
  const root = fixture(t);
  assert.equal(resolveProjectRoot({}, root), root);
  assert.equal(resolveProjectRoot({}, join(root, ".next", "standalone")), root);
  assert.equal(resolveProjectRoot({ DERAAK_PROJECT_ROOT: root }, "/unrelated/cwd"), root);
});

test("relative and absolute deployment and log paths use the configured project root", (t) => {
  const root = fixture(t);
  const env = { DERAAK_PROJECT_ROOT: root };
  assert.equal(resolveDeployEnvFile(env), join(root, "db", "deploy.env"));
  assert.equal(resolveProjectFile("visit-log.jsonl", env), join(root, "visit-log.jsonl"));
  env.DEPLOY_ENV_FILE = "config/runtime.env";
  assert.equal(resolveDeployEnvFile(env), join(root, "config", "runtime.env"));
  env.DEPLOY_ENV_FILE = join(root, "outside.env");
  assert.equal(resolveDeployEnvFile(env), env.DEPLOY_ENV_FILE);
});

test("deployment file changes are observed after the module was imported", (t) => {
  const root = fixture(t);
  const a = join(root, "a.env");
  const b = join(root, "b.env");
  writeFileSync(a, "TEST_MARKER=first\n");
  writeFileSync(b, "TEST_MARKER=second\n");
  const env = { DERAAK_PROJECT_ROOT: root, DEPLOY_ENV_FILE: "a.env" };
  assert.equal(readDeployEnvFile(undefined, env).TEST_MARKER, "first");
  env.DEPLOY_ENV_FILE = "b.env";
  assert.equal(readDeployEnvFile(undefined, env).TEST_MARKER, "second");
  writeFileSync(b, "TEST_MARKER=updated\n");
  assert.equal(readDeployEnvFile(undefined, env).TEST_MARKER, "updated");
});

test("CRLF and inline comments preserve hashes inside quoted values", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "db", "deploy.env"), [
    "PLAIN=first # outside comment",
    'DOUBLE="second # inside" # outside comment',
    "SINGLE='third # inside' # outside comment",
    "export EXPORTED=fourth",
    "INVALID-NAME=ignored",
    "1INVALID=ignored",
    "",
  ].join("\r\n"));
  assert.deepEqual(readDeployEnvFile(undefined, { DERAAK_PROJECT_ROOT: root }), {
    PLAIN: "first",
    DOUBLE: "second # inside",
    SINGLE: "third # inside",
    EXPORTED: "fourth",
  });
});

test("environment content is data and never executes shell commands", (t) => {
  const root = fixture(t);
  const sentinel = join(root, "must-not-exist");
  const literal = `$(touch ${sentinel})`;
  writeFileSync(join(root, "db", "deploy.env"), `COMMAND="${literal}"\n`);
  assert.equal(readDeployEnvFile(undefined, { DERAAK_PROJECT_ROOT: root }).COMMAND, literal);
  assert.equal(existsSync(sentinel), false);
});

test("process values take priority and applying a file never rewrites it", (t) => {
  const root = fixture(t);
  const file = join(root, "db", "deploy.env");
  const original = "EXISTING=file-value\nEMPTY=filled\nNEW=added\n";
  writeFileSync(file, original);
  const env = { DERAAK_PROJECT_ROOT: root, EXISTING: "process-value", EMPTY: "" };
  assert.equal(applyDeployEnvFile(env), 2);
  assert.equal(env.EXISTING, "process-value");
  assert.equal(env.EMPTY, "filled");
  assert.equal(env.NEW, "added");
  assert.equal(readFileSync(file, "utf8"), original);
});

test("explicit file overrides and a missing optional file behave predictably", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "explicit.env"), "TEST_MARKER=explicit\n");
  const env = { DERAAK_PROJECT_ROOT: root, DEPLOY_ENV_FILE: "missing.env" };
  assert.deepEqual(readDeployEnvFile(undefined, env), {});
  assert.equal(readDeployEnvFile("explicit.env", env).TEST_MARKER, "explicit");
});

test("the default runtime path follows current process environment values", (t) => {
  const root = fixture(t);
  const oldRoot = process.env.DERAAK_PROJECT_ROOT;
  const oldFile = process.env.DEPLOY_ENV_FILE;
  t.after(() => {
    if (oldRoot === undefined) delete process.env.DERAAK_PROJECT_ROOT;
    else process.env.DERAAK_PROJECT_ROOT = oldRoot;
    if (oldFile === undefined) delete process.env.DEPLOY_ENV_FILE;
    else process.env.DEPLOY_ENV_FILE = oldFile;
  });
  process.env.DERAAK_PROJECT_ROOT = root;
  process.env.DEPLOY_ENV_FILE = "db/deploy.env";
  writeFileSync(join(root, "db", "deploy.env"), "TEST_MARKER=runtime\n");
  assert.equal(resolveDeployEnvFile(), resolve(root, "db/deploy.env"));
  assert.equal(readDeployEnvFile().TEST_MARKER, "runtime");
  process.env.DEPLOY_ENV_FILE = "missing.env";
  assert.deepEqual(readDeployEnvFile(), {});
});
