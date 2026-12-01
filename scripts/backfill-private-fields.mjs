/** Offline, resumable field-encryption maintenance. Default is read-only.
 * Run with the original production keys loaded; never generate replacement keys.
 * --apply --offline --backup-dir=/absolute/private/path encrypts a consistent
 * backup first, then atomically rewrites legacy fields and scrubs SQLite's
 * unused pages/journals before reporting success. No content is logged.
 */
import { PrismaClient } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync, mkdirSync, chmodSync, unlinkSync, appendFileSync, openSync, readSync, closeSync, fsyncSync, statSync, createReadStream, createWriteStream } from "node:fs";
import { resolve, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

const fields = JSON.parse(readFileSync(new URL("../src/lib/private-fields.json", import.meta.url), "utf8"));
const PREFIX = "deraak:field:v1:";
const BACKUP_MAGIC = Buffer.from("DERAAK-PRIVATE-BACKUP-1\n");

function singleConnectionUrl(databaseUrl) {
  const separator = databaseUrl.indexOf("?");
  const file = separator < 0 ? databaseUrl : databaseUrl.slice(0, separator);
  const options = new URLSearchParams(separator < 0 ? "" : databaseUrl.slice(separator + 1));
  // PRAGMAs and EXCLUSIVE locks belong to a connection, not the Prisma client.
  options.set("connection_limit", "1");
  return `${file}?${options}`;
}

function syncPath(path) {
  const descriptor = openSync(path, "r");
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

async function truncateWal(client) {
  const [state] = await client.$queryRawUnsafe("PRAGMA main.wal_checkpoint(TRUNCATE)");
  // SQLite reports a blocked checkpoint in its result, not necessarily an error.
  // -1/-1 is the documented no-op result for a rollback-journal database.
  if (!state || Number(state.busy) !== 0 || ![0, -1].includes(Number(state.log)) || Number(state.checkpointed) !== Number(state.log)) {
    throw new Error("SQLite checkpoint did not finish; all other database users must remain stopped");
  }
}

function verifyEmptyJournals(databasePath) {
  for (const suffix of ["-wal", "-journal"]) {
    try {
      if (statSync(databasePath + suffix).size !== 0) throw new Error("SQLite journal cleanup is incomplete");
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

export class PrivateDataMigrationError extends Error {
  constructor(phase, fieldsCommitted, backup, cause) {
    const outcome = fieldsCommitted
      ? "Field encryption committed, but cleanup/verification is incomplete. Keep the application stopped and rerun with the same keys."
      : "Field migration did not commit. Keep the application stopped, resolve the failure and retry.";
    super(`Private data maintenance failed during ${phase}. ${outcome}${backup ? ` Verified encrypted backup retained: ${backup}` : " No verified backup was produced."}`, { cause });
    this.name = "PrivateDataMigrationError";
    this.phase = phase;
    this.fieldsCommitted = fieldsCommitted;
    this.backup = backup;
  }
}

function keyConfig(env) {
  if (!/^[a-fA-F0-9]{64}$/.test(env.EVIDENCE_ENCRYPTION_KEY ?? "")) throw new Error("Original evidence key is required");
  const version = Number(env.EVIDENCE_ENCRYPTION_KEY_VERSION ?? 1);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error("Invalid key version");
  return { key: Buffer.from(env.EVIDENCE_ENCRYPTION_KEY, "hex"), version };
}
function derived(key, context) { return Buffer.from(hkdfSync("sha256", key, "deraak-private-fields-v1", context, 32)); }
function encode(value, context, config) {
  const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", derived(config.key, context), iv);
  cipher.setAAD(Buffer.from(PREFIX + context));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const blob = Buffer.concat([iv, ciphertext, cipher.getAuthTag()]);
  // Verify before replacing the original field.
  const decipher = createDecipheriv("aes-256-gcm", derived(config.key, context), iv);
  decipher.setAAD(Buffer.from(PREFIX + context)); decipher.setAuthTag(blob.subarray(-16));
  if (Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8") !== value) throw new Error("Field verification failed");
  return `${PREFIX}${config.version}:${blob.toString("base64url")}`;
}

async function encryptedBackup(client, directory, config) {
  if (!isAbsolute(directory)) throw new Error("Backup directory must be absolute");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if ((statSync(directory).mode & 0o077) !== 0) throw new Error("Backup directory must be private (mode 0700)");
  const basename = `deraak-before-fields-${Date.now()}-${randomBytes(6).toString("hex")}`;
  const temporary = join(directory, basename + ".sqlite");
  const destination = join(directory, basename + ".enc");
  try {
    await client.$executeRawUnsafe(`VACUUM INTO '${temporary.replaceAll("'", "''")}'`);
    chmodSync(temporary, 0o600);
    const iv = randomBytes(12); const header = Buffer.concat([BACKUP_MAGIC, Buffer.from(`${config.version}\n`), iv]);
    const cipher = createCipheriv("aes-256-gcm", derived(config.key, "offline-backup"), iv);
    cipher.setAAD(header);
    const originalHash = createHash("sha256");
    const inputHash = new Transform({ transform(chunk, _encoding, done) { originalHash.update(chunk); done(null, chunk); } });
    const output = createWriteStream(destination, { flags: "wx", mode: 0o600 });
    output.write(header);
    await pipeline(createReadStream(temporary), inputHash, cipher, output);
    appendFileSync(destination, cipher.getAuthTag());
    syncPath(destination);
    syncPath(directory);
    const fd = openSync(destination, "r"); const tag = Buffer.alloc(16);
    readSync(fd, tag, 0, 16, statSync(destination).size - 16); closeSync(fd);
    const decipher = createDecipheriv("aes-256-gcm", derived(config.key, "offline-backup"), iv);
    decipher.setAAD(header); decipher.setAuthTag(tag);
    const checkHash = createHash("sha256");
    await pipeline(createReadStream(destination, { start: header.length, end: statSync(destination).size - 17 }), decipher,
      new Writable({ write(chunk, _encoding, done) { checkHash.update(chunk); done(); } }));
    if (originalHash.digest("hex") !== checkHash.digest("hex")) throw new Error("Backup verification failed");
    return destination;
  } finally {
    try { unlinkSync(temporary); } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Could not remove the temporary plaintext backup; secure the backup directory before retrying", { cause: error });
    }
  }
}

/** Restore to a NEW file only; never overwrite a running/original database. */
export async function restoreEncryptedBackup(source, destination, env = process.env) {
  const config = keyConfig(env); const fd = openSync(source, "r"); const prefix = Buffer.alloc(128);
  const n = readSync(fd, prefix, 0, prefix.length, 0); closeSync(fd);
  if (!prefix.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) throw new Error("Unknown backup format");
  const newline = prefix.indexOf(10, BACKUP_MAGIC.length);
  if (newline < 0 || newline + 13 > n) throw new Error("Truncated backup");
  if (Number(prefix.subarray(BACKUP_MAGIC.length, newline).toString()) !== config.version) throw new Error("Restore requires the original matching key version");
  const header = prefix.subarray(0, newline + 13); const iv = header.subarray(-12);
  const tag = Buffer.alloc(16); const sourceFd = openSync(source, "r");
  readSync(sourceFd, tag, 0, 16, statSync(source).size - 16); closeSync(sourceFd);
  const decipher = createDecipheriv("aes-256-gcm", derived(config.key, "offline-backup"), iv);
  decipher.setAAD(header); decipher.setAuthTag(tag);
  const output = createWriteStream(destination, { flags: "wx", mode: 0o600 });
  let created = false; output.once("open", () => { created = true; });
  try {
    await pipeline(createReadStream(source, { start: header.length, end: statSync(source).size - 17 }), decipher, output);
  } catch (error) {
    if (created) { try { unlinkSync(destination); } catch {} }
    throw error;
  }
}

export async function backfill({ databaseUrl, apply = false, offline = false, backupDir, env = process.env }) {
  if (!databaseUrl?.startsWith("file:")) throw new Error("A specific SQLite DATABASE_URL is required");
  if (apply && (!offline || !backupDir)) throw new Error("Apply requires --offline and an absolute --backup-dir");
  const config = apply ? keyConfig(env) : null;
  const client = new PrismaClient({ datasources: { db: { url: singleConnectionUrl(databaseUrl) } } });
  const counts = {};
  let backup = null;
  let fieldsCommitted = false;
  let phase = "offline lock";
  try {
    let databasePath;
    if (apply) {
      await client.$queryRawUnsafe("PRAGMA busy_timeout=5000");
      const [mode] = await client.$queryRawUnsafe("PRAGMA main.journal_mode");
      if (!["delete", "truncate", "persist", "wal"].includes(mode?.journal_mode)) throw new Error("Maintenance requires a durable SQLite journal mode");
      const [lock] = await client.$queryRawUnsafe("PRAGMA main.locking_mode=EXCLUSIVE");
      if (lock?.locking_mode !== "exclusive") throw new Error("Could not reserve the offline database");
      // Retain the same exclusive lock through backup, rewrite and compaction.
      // Contending readers/writers cause an error; --offline alone is not proof.
      await client.$executeRawUnsafe("BEGIN EXCLUSIVE");
      await client.$executeRawUnsafe("COMMIT");
      await client.$queryRawUnsafe("PRAGMA main.synchronous=EXTRA");
      const databases = await client.$queryRawUnsafe("PRAGMA database_list");
      databasePath = databases.find(database => database.name === "main")?.file;
      if (!databasePath) throw new Error("Maintenance requires an on-disk database");
      phase = "encrypted backup";
      backup = await encryptedBackup(client, backupDir, config);
      phase = "cleanup preparation";
      const [secure] = await client.$queryRawUnsafe("PRAGMA main.secure_delete=ON");
      const [journal] = await client.$queryRawUnsafe("PRAGMA main.journal_size_limit=0");
      if (Number(secure?.secure_delete) !== 1 || Number(journal?.journal_size_limit) !== 0) throw new Error("SQLite cleanup settings were not applied");
      await truncateWal(client);
    }
    const processRows = async tx => {
      for (const [model, columns] of Object.entries(fields)) {
        if (model === "SubmissionReceipt") continue; // New-only encrypted data, no legacy rows.
        const delegate = tx[model[0].toLowerCase() + model.slice(1)];
        let cursor;
        counts[model] = 0;
        while (true) {
          const rows = await delegate.findMany({ take: 200, orderBy: { id: "asc" }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), select: { id: true, ...Object.fromEntries(columns.map(c => [c, true])) } });
          if (!rows.length) break;
          for (const row of rows) {
            const changes = {};
            for (const column of columns) {
              if (typeof row[column] === "string" && !row[column].startsWith(PREFIX)) {
                counts[model]++;
                if (apply) changes[column] = encode(row[column], `${model}.${column}`, config);
              }
            }
            if (Object.keys(changes).length) await delegate.update({ where: { id: row.id }, data: changes });
          }
          cursor = rows.at(-1).id;
        }
      }
    };
    if (apply) {
      phase = "field rewrite";
      await client.$transaction(processRows, { maxWait: 10_000, timeout: 120_000 });
      fieldsCommitted = true;
      phase = "SQLite compaction";
      await truncateWal(client);
      // secure_delete only covers this rewrite. VACUUM also removes plaintext
      // already left on the freelist by historical updates/deletions.
      await client.$executeRawUnsafe("VACUUM");
      await truncateWal(client);
      phase = "final verification";
      const integrity = await client.$queryRawUnsafe("PRAGMA main.integrity_check");
      if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw new Error("SQLite integrity verification failed");
      verifyEmptyJournals(databasePath);
    } else await processRows(client);
    return { applied: apply, sanitized: apply, fields: counts, backup };
  } catch (cause) {
    if (apply) throw new PrivateDataMigrationError(phase, fieldsCommitted, backup, cause);
    throw cause;
  } finally { await client.$disconnect(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077);
  const args = process.argv.slice(2);
  const value = prefix => args.find(a => a.startsWith(prefix))?.slice(prefix.length);
  try {
    if (value("--restore=") && value("--to=")) {
      await restoreEncryptedBackup(value("--restore="), value("--to="));
      console.log("Backup restored to the new file. Original database was not changed.");
    } else {
      console.log(JSON.stringify(await backfill({ databaseUrl: process.env.DATABASE_URL, apply: args.includes("--apply"), offline: args.includes("--offline"), backupDir: value("--backup-dir=") }), null, 2));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message.replace(/\n.*/s, "") : "Private field maintenance failed");
    process.exitCode = 1;
  }
}
