#!/usr/bin/env bash
# غلاف توافق للمسار القديم؛ نفس التشغيل الأمامي المستقل بلا قتل عمليات أخرى.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/scripts/start-server.mjs" "$@"
