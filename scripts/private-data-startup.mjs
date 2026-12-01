/** Optional, one-time offline maintenance before the application starts.
 * Report mode only reads. Apply requires the original keys and a durable claim;
 * an interrupted/failed claim is never retried automatically.
 */
import {
  constants, closeSync, fchmodSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync,
  renameSync, statfsSync, unlinkSync, writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

export const PRIVATE_DATA_STATE_FILE = "private-fields-maintenance-v1.json";
export const PRIVATE_DATA_LIMITS = Object.freeze({
  maxFields: 10_000,
  maxFootprintBytes: 128n * 1024n * 1024n,
  reserveBytes: 64n * 1024n * 1024n,
  footprintMultiplier: 6n,
  overheadPerFieldBytes: 1024n,
});
const OPERATION = "private-fields-v1";
const PHASES = new Set(["offline lock", "encrypted backup", "cleanup preparation", "field rewrite", "SQLite compaction", "final verification"]);

function fail(message) { throw new Error(`Private field maintenance: ${message}`); }

function optionalStat(path) {
  try { return lstatSync(path); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function syncDirectory(directory) {
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** A synced temporary file is linked for an exclusive initial claim, or renamed
 * for an atomic state transition. The original running claim survives a crash.
 */
function writeState(path, state, exclusive = false) {
  const temporary = join(dirname(path), `.${PRIVATE_DATA_STATE_FILE}.${randomBytes(12).toString("hex")}.tmp`);
  const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try { fchmodSync(fd, 0o600); writeFileSync(fd, `${JSON.stringify(state)}\n`); fsyncSync(fd); }
  finally { closeSync(fd); }
  try {
    if (exclusive) linkSync(temporary, path);
    else renameSync(temporary, path);
    syncDirectory(dirname(path));
  } finally {
    try { unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

function readState(path, databasePath) {
  const st = optionalStat(path);
  if (!st) return null;
  if (!st.isFile() || st.size > 8192 || (st.mode & 0o777) !== 0o600) fail("the protected maintenance state is invalid; startup is blocked.");
  let state;
  try { state = JSON.parse(readFileSync(path, "utf8")); } catch { fail("the maintenance state is unreadable; startup is blocked."); }
  if (!state || state.operation !== OPERATION || state.databasePath !== databasePath ||
      !["running", "succeeded", "failed"].includes(state.status) || !/^[a-f0-9]{32}$/.test(state.runId ?? "") ||
      !Number.isSafeInteger(state.keyVersion) || state.keyVersion < 1 ||
      typeof state.startedAt !== "string" || !Number.isFinite(Date.parse(state.startedAt))) {
    fail("the maintenance state does not match this database; startup is blocked.");
  }
  if (state.status !== "succeeded") fail("a previous run failed or was interrupted; automatic retry and server startup are blocked. Review the protected state and encrypted backup with the original keys.");
  if (state.sanitized !== true || typeof state.completedAt !== "string" || !Number.isFinite(Date.parse(state.completedAt)) ||
      !/^deraak-before-fields-\d+-[a-f0-9]{12}\.enc$/.test(state.backup ?? "")) {
    fail("the completed maintenance state is incomplete; startup is blocked.");
  }
  return state;
}

function originalKeyVersion(env) {
  if (!/^[a-fA-F0-9]{64}$/.test(env.EVIDENCE_ENCRYPTION_KEY ?? "")) fail("the original EVIDENCE_ENCRYPTION_KEY is required; replacement keys are never generated.");
  const version = Number(env.EVIDENCE_ENCRYPTION_KEY_VERSION ?? 1);
  if (!Number.isSafeInteger(version) || version < 1) fail("the original encryption key version is invalid.");
  return version;
}

function fieldCounts(result) {
  const catalog = JSON.parse(readFileSync(new URL("../src/lib/private-fields.json", import.meta.url), "utf8"));
  const fields = {};
  for (const model of Object.keys(catalog)) {
    if (model === "SubmissionReceipt") continue;
    const count = result?.fields?.[model];
    if (!Number.isSafeInteger(count) || count < 0) fail("the read-only field report is incomplete.");
    fields[model] = count;
  }
  const total = Object.values(fields).reduce((sum, count) => sum + count, 0);
  if (!Number.isSafeInteger(total)) fail("the field count exceeds safe reporting limits.");
  return { fields, total };
}

function target(env, expectedMount) {
  const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
  if (mount !== expectedMount || resolve(mount) !== mount) fail("the expected persistent volume is required.");
  const mountStat = optionalStat(mount);
  if (!mountStat?.isDirectory()) fail("the persistent volume is not a regular directory.");
  const databasePath = join(mount, "deraak.db");
  if (env.DATABASE_URL !== `file:${databasePath}`) fail("the database must be the original file on the persistent volume.");
  const databaseStat = optionalStat(databasePath);
  if (!databaseStat?.isFile() || databaseStat.dev !== mountStat.dev) fail("the original database file is missing or outside the persistent filesystem.");
  const backupDir = join(mount, "private-backups");
  const backupStat = optionalStat(backupDir);
  if (backupStat && (!backupStat.isDirectory() || (backupStat.mode & 0o077) !== 0 || backupStat.dev !== mountStat.dev)) {
    fail("the backup directory must be private and on the same persistent filesystem.");
  }
  return { mount, databasePath, backupDir, statePath: join(mount, PRIVATE_DATA_STATE_FILE) };
}

function diskFootprint(databasePath) {
  const main = optionalStat(databasePath);
  if (!main?.isFile()) fail("the database file is missing.");
  let journalBytes = 0n;
  for (const suffix of ["-wal", "-journal", "-shm"]) {
    const file = optionalStat(databasePath + suffix);
    if (file && !file.isFile()) fail("a database journal is not a regular file.");
    if (file) journalBytes += BigInt(file.size);
  }
  return { databaseBytes: BigInt(main.size), journalBytes, footprintBytes: BigInt(main.size) + journalBytes };
}

function filesystemAvailable(directory) {
  const stats = statfsSync(directory, { bigint: true });
  if (stats.bavail < 0n || stats.bsize <= 0n) fail("filesystem availability could not be determined.");
  return stats.bavail * stats.bsize;
}

async function defaultBackfill(options) {
  const { backfill } = await import("./backfill-private-fields.mjs");
  return backfill(options);
}

function privateBackupName(path, directory) {
  if (typeof path !== "string" || dirname(path) !== directory || !/^deraak-before-fields-\d+-[a-f0-9]{12}\.enc$/.test(basename(path))) return null;
  return basename(path);
}

/** Overrides are dependency injection for isolated tests; deployment calls this
 * with its existing environment and the fixed /data volume only.
 */
export async function runPrivateDataStartup({
  env = process.env, expectedMount = "/data", backfill = defaultBackfill,
  availableBytes = filesystemAvailable,
  log = (record) => console.log(`[deraak-private-data] ${JSON.stringify(record)}`),
} = {}) {
  const mode = (env.PRIVATE_FIELDS_MAINTENANCE ?? "off").trim().toLowerCase();
  if (!["", "off", "report", "apply"].includes(mode)) fail("PRIVATE_FIELDS_MAINTENANCE must be off, report, or apply.");
  // Even removing the flag must not reopen a database after incomplete cleanup.
  // With no maintenance state, the default mode neither queries nor writes it.
  if (mode === "" || mode === "off") {
    if (env.RAILWAY_VOLUME_MOUNT_PATH === expectedMount) readState(join(expectedMount, PRIVATE_DATA_STATE_FILE), join(expectedMount, "deraak.db"));
    return { status: "off" };
  }
  const paths = target(env, expectedMount);
  const previous = readState(paths.statePath, paths.databasePath);
  const keyVersion = mode === "apply" ? originalKeyVersion(env) : null;
  if (previous && mode === "apply") {
    if (previous.keyVersion !== keyVersion) fail("the completed run used a different key version; review the original configuration.");
    log({ event: "skipped", reason: "already-succeeded" });
    return { status: "already-succeeded" };
  }
  let counted;
  try { counted = await backfill({ databaseUrl: env.DATABASE_URL, apply: false, env }); }
  catch { fail("the read-only field report failed; no maintenance run or backup was started."); }
  if (counted?.applied !== false || counted?.sanitized !== false || counted?.backup !== null) fail("report mode returned an unexpected maintenance result.");
  const counts = fieldCounts(counted);
  const footprint = diskFootprint(paths.databasePath);
  const free = BigInt(await availableBytes(paths.mount));
  if (free < 0n) fail("filesystem availability could not be determined.");
  const required = footprint.footprintBytes * PRIVATE_DATA_LIMITS.footprintMultiplier +
    BigInt(counts.total) * PRIVATE_DATA_LIMITS.overheadPerFieldBytes + PRIVATE_DATA_LIMITS.reserveBytes;
  const blocks = [];
  if (counts.total > PRIVATE_DATA_LIMITS.maxFields) blocks.push("field-count-limit");
  if (footprint.footprintBytes > PRIVATE_DATA_LIMITS.maxFootprintBytes) blocks.push("database-size-limit");
  if (free < required) blocks.push("insufficient-disk-space");
  const report = {
    event: mode === "report" ? "report" : "preflight", fields: counts.fields, totalFields: counts.total,
    databaseBytes: String(footprint.databaseBytes), journalBytes: String(footprint.journalBytes),
    footprintBytes: String(footprint.footprintBytes), availableBytes: String(free), requiredFreeBytes: String(required),
    maxFields: PRIVATE_DATA_LIMITS.maxFields, maxFootprintBytes: String(PRIVATE_DATA_LIMITS.maxFootprintBytes),
    eligible: blocks.length === 0, blocks, previousState: previous?.status ?? "none",
  };
  log(report);
  if (mode === "report") return { status: "reported", report };
  if (blocks.length) fail(`apply preflight refused (${blocks.join(", ")}); no maintenance run or backup was started.`);

  const claim = {
    operation: OPERATION, databasePath: paths.databasePath, keyVersion,
    runId: randomBytes(16).toString("hex"), status: "running", startedAt: new Date().toISOString(),
  };
  try { writeState(paths.statePath, claim, true); }
  catch { fail("could not exclusively persist the running marker; no backup was started."); }
  const originalMask = process.umask(0o077);
  let completed;
  try {
    completed = await backfill({ databaseUrl: env.DATABASE_URL, apply: true, offline: true, backupDir: paths.backupDir, env });
    const backup = privateBackupName(completed?.backup, paths.backupDir);
    const backupStat = backup ? optionalStat(completed.backup) : null;
    if (completed?.applied !== true || completed?.sanitized !== true || !backupStat?.isFile() || backupStat.size === 0 || (backupStat.mode & 0o777) !== 0o600) {
      fail("the offline operation did not return a verified private backup and sanitized database.");
    }
    const rewritten = fieldCounts(completed);
    writeState(paths.statePath, { ...claim, status: "succeeded", completedAt: new Date().toISOString(), backup, fields: rewritten.fields, sanitized: true });
    log({ event: "succeeded", fields: rewritten.fields, totalFields: rewritten.total, backupCreated: true, sanitized: true });
    return { status: "succeeded", fields: rewritten.fields };
  } catch (error) {
    const phase = PHASES.has(error?.phase) ? error.phase : completed ? "state persistence" : "maintenance";
    const backup = privateBackupName(error?.backup ?? completed?.backup, paths.backupDir);
    const fieldsCommitted = error?.fieldsCommitted === true || completed?.applied === true;
    try { writeState(paths.statePath, { ...claim, status: "failed", failedAt: new Date().toISOString(), phase, fieldsCommitted, backup }); }
    catch { /* The durable running marker still blocks automatic retries. */ }
    log({ event: "failed", phase, fieldsCommitted, backupRetained: Boolean(backup), automaticRetry: false });
    fail("the offline operation failed; server startup is blocked. No automatic retry or replacement backup will be attempted. Review the protected maintenance state with the original keys.");
  } finally { process.umask(originalMask); }
}
