#!/usr/bin/env bash
# غلاف توافق لأوامر التشغيل القديمة. npm start يستخدم Node مباشرة.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/scripts/start-server.mjs" "$@"
