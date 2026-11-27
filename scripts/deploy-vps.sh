#!/usr/bin/env bash
set -euo pipefail
cat >&2 <<'MSG'
The legacy Bun-based VPS installer is retired: it overwrote .env and used an
obsolete Node version. It is unsafe for a service storing confidential reports.
See docs/DEPLOY-INDEPENDENT-AR.md for the staged independent deployment checklist.
For local testing only, run npm run local with Node.js 22.14+.
No data or deployment configuration was modified by this script.
MSG
exit 1
