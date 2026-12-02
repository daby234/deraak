#!/usr/bin/env node
// Railway runtime only. The persistent volume contains both the SQLite database
// and its original keys. Refuse to boot on an absent volume or with lost keys.
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { runPrivateDataStartup } from './private-data-startup.mjs';
import { ensureReporterIpRollback } from './reporter-ip-migration-backup.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const keys = ['BLACKMAIL_SALT', 'IDENTIFIER_HASH_SECRET', 'DELETION_PIN_SECRET',
  'VERIFICATION_CODE_SECRET', 'EVIDENCE_ENCRYPTION_KEY', 'IP_HASH_SECRET', 'IP_ENCRYPTION_KEY'];
const versionKey = 'EVIDENCE_ENCRYPTION_KEY_VERSION';
export function persistentConfig(env, expectedMount = '/data') {
  const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
  if (mount !== expectedMount || !existsSync(mount) || !lstatSync(mount).isDirectory()) {
    throw new Error('Persistent Railway volume is missing or has an unexpected mount path.');
  }
  const db = join(mount, 'deraak.db');
  const secretsPath = join(mount, 'deraak-secrets.env');
  if (env.DATABASE_URL !== `file:${db}`) throw new Error('Unexpected DATABASE_URL; refusing to start on a different database.');
  let config;
  let created = false;
  if (existsSync(secretsPath)) {
    const st = lstatSync(secretsPath);
    if (!st.isFile() || (process.platform !== 'win32' && (st.mode & 0o077))) {
      throw new Error('Persistent secrets file is not a private regular file.');
    }
    config = parseEnv(readFileSync(secretsPath, 'utf8'));
    if (Object.keys(config).some(k => ![...keys, versionKey].includes(k))) {
      throw new Error('Unexpected entry in persistent secrets file.');
    }
  } else {
    if ([db, `${db}-wal`, `${db}-shm`, `${db}-journal`].some(existsSync)) {
      throw new Error('Database exists without persistent secrets. Restore the original keys; refusing to generate replacements.');
    }
    if ([...keys, versionKey].some(k => env[k] !== undefined && env[k] !== '')) {
      throw new Error('External encryption settings exist without the persistent secrets file. Review the configuration.');
    }
    config = { ...Object.fromEntries(keys.map(k => [k, randomBytes(32).toString('hex')])), [versionKey]: '1' };
    writeFileSync(secretsPath, Object.entries(config).map(([k,v]) => `${k}=${v}`).join('\n')+'\n', { flag:'wx', mode:0o600 });
    created = true;
  }
  for (const k of keys) {
    if (!/^[0-9a-f]{64}$/i.test(config[k] ?? '')) throw new Error(`Invalid persistent ${k}; restore original keys.`);
  }
  if (!/^[1-9][0-9]*$/.test(config[versionKey] ?? '')) throw new Error('Invalid persistent evidence key version.');
  for (const k of [...keys, versionKey]) {
    if (env[k] && env[k] !== config[k]) throw new Error(`Conflicting external ${k}; refusing to change keys.`);
  }
  return { created, config, secretsPath };
}

export async function startRailway({
  env = process.env, projectRoot = root, expectedMount = '/data', migrate = spawnSync,
  maintain = runPrivateDataStartup, backupBeforeMigrate = ensureReporterIpRollback, startServer = () => import('./start-server.mjs'),
} = {}) {
  if (!existsSync(join(projectRoot,'.next','standalone','server.js'))) throw new Error('Standalone build is missing.');
  const { created, config, secretsPath } = persistentConfig(env, expectedMount);
  Object.assign(env, config, { NODE_ENV: 'production', HOSTNAME: '0.0.0.0', DEPLOY_ENV_FILE: secretsPath });
  // The only domain allowed automatically is the one assigned by Railway.
  if (!env.APP_PUBLIC_ORIGIN && env.RAILWAY_PUBLIC_DOMAIN) {
    const domain = env.RAILWAY_PUBLIC_DOMAIN;
    if (!/^[a-z0-9.-]+$/i.test(domain)) throw new Error('Invalid Railway public domain.');
    env.APP_PUBLIC_ORIGIN = `https://${domain}`;
  }
  if (env.RATE_LIMIT_BACKEND !== 'db') throw new Error('Shared DB rate limiter is required.');
  console.log(created ? '[deraak] Created private persistent keys for new database.' : '[deraak] Preserving original persistent keys.');
  // Fail closed: preserve and validate a consistent SQLite snapshot BEFORE prisma migrate deploy.
  await backupBeforeMigrate({ mount: expectedMount, databasePath: join(expectedMount, 'deraak.db') });
  const migration = migrate(process.execPath, [join(projectRoot,'node_modules','prisma','build','index.js'),'migrate','deploy'], { cwd:projectRoot, env, stdio:'inherit' });
  if (migration.error || migration.status !== 0) throw new Error('Database migration failed; server will not start.');
  // No application/database background work starts until maintenance completes.
  await maintain({ env, expectedMount });
  await startServer();
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await startRailway(); } catch (err) { console.error(`[deraak] ${err.message}`); process.exitCode=1; }
}
