#!/usr/bin/env node
// Run the existing Next.js standalone server in this process: no shell, child
// process or log pipeline can hide an exit code or intercept shutdown signals.
// Supported runtime: Node 22.14+ (development and verification use Node 24).
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const standaloneDir = join(projectRoot, ".next", "standalone");
const serverFile = join(standaloneDir, "server.js");

if (!existsSync(serverFile)) {
  console.error('[deraak] Standalone build is missing. Run "npm run build" before "npm start".');
  process.exit(1);
}

// Parse data only, including CRLF and quoted values. Existing deployment
// variables take precedence; shell substitutions and commands are never run.
try {
  const values = parseEnv(readFileSync(join(projectRoot, ".env"), "utf8"));
  for (const [name, value] of Object.entries(values)) {
    if (process.env[name] === undefined) process.env[name] = value;
  }
} catch (error) {
  if (error.code !== "ENOENT") {
    console.error("[deraak] Could not read project .env; check its format and file permissions.");
    process.exit(1);
  }
}

// Apply defaults only after reading the project's environment file.
process.env.NODE_ENV = "production";
process.env.PORT ||= "3000";
process.env.HOSTNAME ||= "0.0.0.0";
process.env.DATABASE_URL ||= `file:${join(projectRoot, "db", "custom.db")}`;
process.env.DERAAK_PROJECT_ROOT = projectRoot;

// Prisma CLI resolves relative SQLite paths against prisma/schema.prisma.
// Preserve that same database after standalone changes the working directory.
if (process.env.DATABASE_URL.startsWith("file:")) {
  const location = process.env.DATABASE_URL.slice("file:".length);
  const queryAt = location.indexOf("?");
  const databasePath = queryAt === -1 ? location : location.slice(0, queryAt);
  const options = queryAt === -1 ? "" : location.slice(queryAt);
  if (databasePath && databasePath !== ":memory:" && !isAbsolute(databasePath) && !win32.isAbsolute(databasePath)) {
    process.env.DATABASE_URL = `file:${resolve(projectRoot, "prisma", databasePath)}${options}`;
  }
}

process.chdir(standaloneDir);
await import(pathToFileURL(serverFile).href);
