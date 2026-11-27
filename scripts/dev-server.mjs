#!/usr/bin/env node
// Adapt managed preview arguments to Next's CLI without another child process.
// Next retains its own exit handling and development-worker signal lifecycle.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextCli = require.resolve("next/dist/bin/next");
let strictPort = false;
const args = [];

for (const arg of process.argv.slice(2)) {
  if (arg === "--strictPort") {
    strictPort = true;
  } else if (arg === "--host") {
    args.push("--hostname");
  } else if (arg.startsWith("--host=")) {
    args.push(`--hostname=${arg.slice("--host=".length)}`);
  } else {
    args.push(arg);
  }
}

// next-dev allows port retries only when portSource === 'default'. An explicit
// --port (or PORT from the environment) already has strict-port behavior.
const hasPort = args.some((arg) => arg === "--port" || arg.startsWith("--port=") || arg === "-p" || /^-p\d/.test(arg));
if (strictPort && !hasPort) args.push("--port", process.env.PORT || "3000");

process.argv = [process.execPath, nextCli, "dev", ...args];
require(nextCli);
