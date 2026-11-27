#!/usr/bin/env node
// Run via npm run local. This launcher deliberately does not expose a public port.
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupLocal } from './setup-local.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npmCli = process.env.npm_execpath;
if (!npmCli) { console.error('Run npm run local instead.'); process.exit(1); }
try {
  const { config, created } = setupLocal(root);
  console.log(created ? '[deraak] Created new local configuration.' : '[deraak] Preserving existing local configuration and database.');
  // Explicit local values take precedence over inherited environment variables.
  const env = { ...process.env, ...config };
  // Dependencies include build tools even if launched from a production shell.
  delete env.NODE_ENV;
  const commands = [
    ...(process.argv.includes('--skip-install') ? [] : [['ci', '--legacy-peer-deps', '--include=dev']]),
    ['run', 'db:generate'], ['run', 'db:push'], ['run', 'build'], ['start'],
  ];
  for (const args of commands) {
    if (args[0] === 'start') console.log('[deraak] Local URL: http://localhost:3000');
    const result = spawnSync(process.execPath, [npmCli, ...args], { cwd: root, env, stdio: 'inherit' });
    if (result.error || result.status !== 0) {
      console.error(`[deraak] Step failed: npm ${args.join(' ')}. Configuration and database preserved.`);
      process.exit(result.status || 1);
    }
  }
} catch (error) {
  console.error(`[deraak] ${error.message}`);
  process.exit(1);
}
