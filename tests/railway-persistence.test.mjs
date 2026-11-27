import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { persistentConfig } from '../scripts/start-railway.mjs';
function fixture(t) {
  const mount = mkdtempSync(join(tmpdir(),'deraak-railway-'));
  t.after(()=>rmSync(mount,{recursive:true,force:true}));
  return { mount, env:{RAILWAY_VOLUME_MOUNT_PATH:mount,DATABASE_URL:`file:${join(mount,'deraak.db')}`} };
}
test('first boot writes independent private persistent secrets',t=>{
  const {mount,env}=fixture(t); const r=persistentConfig(env,mount);
  assert.equal(r.created,true); assert.equal(new Set(Object.values(r.config)).size,8);
  assert.match(r.config.EVIDENCE_ENCRYPTION_KEY,/^[a-f0-9]{64}$/);
  if(process.platform!=='win32') assert.equal(statSync(r.secretsPath).mode&0o777,0o600);
  assert.equal(existsSync(join(mount,'deraak.db')),false);
});
test('restart retains existing database and exact keys',t=>{
  const {mount,env}=fixture(t); const first=persistentConfig(env,mount);
  const contents=readFileSync(first.secretsPath);writeFileSync(join(mount,'deraak.db'),'data');
  const second=persistentConfig(env,mount);assert.equal(second.created,false);assert.deepEqual(second.config,first.config);
  assert.deepEqual(readFileSync(first.secretsPath),contents);assert.equal(readFileSync(join(mount,'deraak.db'),'utf8'),'data');
});
test('lost keys never regenerate against an existing database',t=>{
  const {mount,env}=fixture(t);writeFileSync(join(mount,'deraak.db'),'existing');
  assert.throws(()=>persistentConfig(env,mount),/without persistent secrets/);assert.equal(existsSync(join(mount,'deraak-secrets.env')),false);
});
test('orphaned journal also prevents fresh keys',t=>{
  const {mount,env}=fixture(t);writeFileSync(join(mount,'deraak.db-wal'),'existing');assert.throws(()=>persistentConfig(env,mount),/without persistent secrets/);
});
test('missing volume and wrong database fail closed',t=>{
  const {mount,env}=fixture(t);assert.throws(()=>persistentConfig({...env,RAILWAY_VOLUME_MOUNT_PATH:undefined},mount),/volume/);
  assert.throws(()=>persistentConfig({...env,DATABASE_URL:'file:/tmp/other.db'},mount),/DATABASE_URL/);
});
test('external key conflicts do not replace persistent keys',t=>{
  const {mount,env}=fixture(t);const r=persistentConfig(env,mount);const before=readFileSync(r.secretsPath);
  assert.throws(()=>persistentConfig({...env,BLACKMAIL_SALT:'f'.repeat(64)},mount),/Conflicting external/);assert.deepEqual(readFileSync(r.secretsPath),before);
});
test('corrupted keys fail rather than being regenerated',t=>{
  const {mount,env}=fixture(t);const r=persistentConfig(env,mount);writeFileSync(r.secretsPath,'BLACKMAIL_SALT=invalid\n');assert.throws(()=>persistentConfig(env,mount),/Invalid persistent/);assert.equal(readFileSync(r.secretsPath,'utf8'),'BLACKMAIL_SALT=invalid\n');
});
