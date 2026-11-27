import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupLocal, LOCAL_DB } from '../scripts/setup-local.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'deraak-local-'));
  mkdirSync(join(root,'db'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test('fresh local configuration uses separate DB and private loopback', t => {
  const root = fixture(t);
  const original = join(root,'db','custom.db');
  writeFileSync(original, 'unchanged');
  const result = setupLocal(root);
  assert.equal(result.created, true);
  assert.equal(result.config.DATABASE_URL, LOCAL_DB);
  assert.equal(result.config.HOSTNAME, '127.0.0.1');
  assert.equal(result.config.TRUSTED_PROXY_COUNT, '0');
  assert.equal(result.config.RATE_LIMIT_BACKEND, 'db');
  assert.equal(result.config.APP_PUBLIC_ORIGIN, 'http://localhost:3000');
  assert.match(result.config.EVIDENCE_ENCRYPTION_KEY, /^[0-9a-f]{64}$/);
  assert.notEqual(result.config.EVIDENCE_ENCRYPTION_KEY, result.config.DELETION_PIN_SECRET);
  assert.equal(readFileSync(original,'utf8'), 'unchanged');
  if (process.platform !== 'win32') assert.equal(statSync(join(root,'.env')).mode & 0o777, 0o600);
});
test('relaunch preserves local keys and database bytes', t => {
  const root = fixture(t);
  const first = setupLocal(root);
  writeFileSync(first.database,'existing data');
  const before = readFileSync(join(root,'.env'));
  const second = setupLocal(root);
  assert.equal(second.created,false);
  assert.deepEqual(second.config, first.config);
  assert.deepEqual(readFileSync(join(root,'.env')), before);
  assert.equal(readFileSync(first.database,'utf8'),'existing data');
});
test('missing keys for existing DB fail without generating replacements', t => {
  const root = fixture(t);
  writeFileSync(join(root,'db','local-runtime.db'),'existing data');
  assert.throws(() => setupLocal(root), /Restore its original keys/);
  assert.equal(existsSync(join(root,'.env')), false);
});
test('production config is not overwritten', t => {
  const root = fixture(t);
  const env = 'DATABASE_URL=file:../db/custom.db\nHOSTNAME=0.0.0.0\n';
  writeFileSync(join(root,'.env'),env);
  assert.throws(() => setupLocal(root), /not the local configuration/);
  assert.equal(readFileSync(join(root,'.env'),'utf8'),env);
});
test('invalid key is not silently replaced', t => {
  const root = fixture(t);
  setupLocal(root);
  const envPath = join(root,'.env');
  const invalid = readFileSync(envPath,'utf8').replace(/EVIDENCE_ENCRYPTION_KEY=[^\n]+/, 'EVIDENCE_ENCRYPTION_KEY=invalid');
  writeFileSync(envPath, invalid);
  assert.throws(() => setupLocal(root), /EVIDENCE_ENCRYPTION_KEY/);
  assert.equal(readFileSync(envPath,'utf8'),invalid);
});
test('orphaned SQLite journal prevents reinitialization', t => {
  const root = fixture(t);
  writeFileSync(join(root,'db','local-runtime.db-wal'),'orphan');
  assert.throws(() => setupLocal(root), /Restore its original keys/);
  assert.equal(existsSync(join(root,'.env')), false);
});
