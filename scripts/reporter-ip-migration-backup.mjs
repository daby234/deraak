import { backup, DatabaseSync } from "node:sqlite";
import {
  chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync,
  openSync, renameSync, statfsSync, unlinkSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

/**
 * Offline migration rollback point on Railway's persistent volume. This is
 * NOT an off-volume disaster recovery backup: an external copy is still needed.
 * The SQLite online-backup API includes committed WAL transactions while the
 * previous app deployment continues accepting submissions.
 */
export async function ensureReporterIpRollback({
  mount = "/data",
  databasePath = join(mount, "deraak.db"),
} = {}) {
  if (!existsSync(databasePath)) return { status: "new-database", path: null };

  const mountStat = lstatSync(mount);
  const dbStat = lstatSync(databasePath);
  if (!mountStat.isDirectory() || !dbStat.isFile() || mountStat.dev !== dbStat.dev) {
    throw new Error("Migration rollback requires a regular database on the persistent volume.");
  }

  const source = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const table = source.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'BlackmailReport'"
    ).get();
    if (!table) throw new Error("Cannot identify existing BlackmailReport; refusing migration.");
    const columns = source.prepare('PRAGMA table_info("BlackmailReport")').all();
    if (columns.some(column => column.name === "reporterIpEncrypted")) {
      return { status: "already-migrated", path: null };
    }
    if (source.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") {
      throw new Error("Source database failed SQLite integrity check.");
    }

    const directory = join(mount, "migration-rollback");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const dirStat = lstatSync(directory);
    if (!dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0 || dirStat.dev !== mountStat.dev) {
      throw new Error("Migration rollback directory is not private or on the original volume.");
    }
    const destination = join(directory, "before-reporter-ip-v1.sqlite");
    const validateSnapshot = path => {
      const st = lstatSync(path);
      if (!st.isFile() || (st.mode & 0o077) !== 0 || st.dev !== mountStat.dev) {
        throw new Error("Existing rollback snapshot has unsafe permissions or location.");
      }
      const database = new DatabaseSync(path, { readOnly: true });
      try {
        if (database.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") {
          throw new Error("Migration rollback snapshot failed integrity check.");
        }
        if (!database.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'BlackmailReport'"
        ).get()) throw new Error("Migration rollback snapshot lacks BlackmailReport.");
      } finally {
        database.close();
      }
    };
    if (existsSync(destination)) {
      validateSnapshot(destination);
      return { status: "existing-verified", path: destination };
    }

    const free = statfsSync(mount, { bigint: true });
    const available = free.bavail * free.bsize;
    if (available < BigInt(dbStat.size) * 3n + 16n * 1024n * 1024n) {
      throw new Error("Insufficient persistent-volume space for safe migration rollback.");
    }
    const temporary = join(directory, ".before-reporter-ip-" + randomBytes(8).toString("hex") + ".partial");
    try {
      await backup(source, temporary);
      chmodSync(temporary, 0o600);
      validateSnapshot(temporary);
      const fileFd = openSync(temporary, "r");
      try { fsyncSync(fileFd); } finally { closeSync(fileFd); }
      renameSync(temporary, destination);
      const dirFd = openSync(directory, "r");
      try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
      return { status: "created-verified", path: destination };
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  } finally {
    source.close();
  }
}
