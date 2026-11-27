#!/usr/bin/env node
// Fresh local-only configuration. Never replace production keys or attach to an
// existing database with missing keys. No secrets are printed or bundled.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const LOCAL_DB = 'file:../db/local-runtime.db';
const LOCAL_SETTINGS = {
  DATABASE_URL: LOCAL_DB,
  HOSTNAME: '127.0.0.1',
  PORT: '3000',
  APP_PUBLIC_ORIGIN: 'http://localhost:3000',
  RATE_LIMIT_BACKEND: 'db',
  TRUSTED_PROXY_COUNT: '0',
  TRUSTED_PROXIES: '',
  APP_PUBLIC_ORIGINS: '',
  DEPLOY_ENV_FILE: 'db/local-runtime-deploy.env',
};
const SECRET_NAMES = [
  'BLACKMAIL_SALT', 'IDENTIFIER_HASH_SECRET', 'DELETION_PIN_SECRET',
  'VERIFICATION_CODE_SECRET', 'EVIDENCE_ENCRYPTION_KEY',
  'IP_HASH_SECRET', 'IP_ENCRYPTION_KEY',
];

export function setupLocal(projectRoot = root) {
  const envPath = join(projectRoot, '.env');
  const database = join(projectRoot, 'db', 'local-runtime.db');
  if (existsSync(envPath)) {
    const config = parseEnv(readFileSync(envPath, 'utf8'));
    for (const [name, value] of Object.entries(LOCAL_SETTINGS)) {
      if (config[name] !== value) throw new Error(`Existing .env is not the local configuration (${name}). No files changed.`);
    }
    for (const name of SECRET_NAMES) {
      if (!/^[0-9a-f]{64}$/i.test(config[name] ?? '')) throw new Error(`Existing local .env has missing or invalid ${name}. Restore the original keys; no files changed.`);
    }
    if (!/^[1-9][0-9]*$/.test(config.EVIDENCE_ENCRYPTION_KEY_VERSION ?? '')) {
      throw new Error('Missing evidence key version. Restore the original configuration; no files changed.');
    }
    if (existsSync(join(projectRoot, 'db', 'local-runtime-deploy.env'))) {
      throw new Error('Unexpected extra local deployment environment file. Review configuration before launching.');
    }
    return { created: false, config, database };
  }
  if ([database, `${database}-wal`, `${database}-shm`, `${database}-journal`, join(projectRoot, 'db', 'local-runtime-deploy.env')].some(existsSync)) {
    throw new Error('Local runtime data already exists but .env is missing. Restore its original keys; no files changed.');
  }
  mkdirSync(dirname(database), { recursive: true });
  const config = {
    ...LOCAL_SETTINGS,
    ...Object.fromEntries(SECRET_NAMES.map(name => [name, randomBytes(32).toString('hex')])),
    EVIDENCE_ENCRYPTION_KEY_VERSION: '1',
  };
  const contents = '# Local-only Deraak configuration. Keep this file private and back it up with the database.\n' +
    Object.entries(config).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
  writeFileSync(envPath, contents, { flag: 'wx', mode: 0o600 });
  return { created: true, config, database };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { created } = setupLocal();
    console.log(created ? '[deraak] Local configuration created. Original database untouched.' : '[deraak] Existing local keys and configuration preserved.');
  } catch (error) {
    console.error(`[deraak] ${error.message}`);
    process.exitCode = 1;
  }
}
