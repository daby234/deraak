#!/usr/bin/env node
// Keep the standalone build usable on Linux, macOS, and Windows without shell cp.
import { access, cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standalone = path.join(root, '.next', 'standalone');

try {
  await access(path.join(standalone, 'server.js'));
  await mkdir(path.join(standalone, '.next'), { recursive: true });
  await cp(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'), {
    recursive: true,
    force: true,
  });
  await cp(path.join(root, 'public'), path.join(standalone, 'public'), {
    recursive: true,
    force: true,
  });
  console.log('Standalone assets copied successfully.');
} catch (error) {
  console.error('Could not prepare the standalone assets. Run the Next.js build first.');
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
