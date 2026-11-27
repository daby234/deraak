#!/usr/bin/env bash
# خادم اختبار معزول (scratch) لدرعك — v3.4.0: قاعدة مؤقتة مستقلة عن الإنتاج
# الاستخدام: bash scripts/run-scratch-server.sh [idle-hours]
#   idle-hours افتراضي 0.002 (~7 ثوانٍ) لاختبار مهلة الخمول
# الإيقاف: kill $(cat db/scratch-server.pid)
set -euo pipefail
cd /home/z/my-project

PORT=3100
SCRATCH_DB="file:/home/z/my-project/db/scratch-v340.db"

# قاعدة نظيفة بالمخطط الكامل (migrations الرسمية — بلا أي بيانات إنتاج)
rm -f db/scratch-v340.db
DATABASE_URL="$SCRATCH_DB" bunx prisma migrate deploy >/dev/null
echo "✓ قاعدة scratch جاهزة بالمخطط الكامل"

# أسرار البيئة من .env (قراءة KEY=VALUE حصراً — نفس أسلوب start-server.sh)
while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ -n "${!k:-}" ]] && continue
  export "$k=$v"
done < <(grep -v '^[[:space:]]*#' .env | grep -v '^[[:space:]]*$')
# v3.4.6 — احتياط ملف النشر الخادمي الدائم (لأسرار التشفير والأصول) — بلا تجاوز
[[ -f db/deploy.env ]] && while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ -n "${!k:-}" ]] && continue
  export "$k=$v"
done < <(grep -v '^[[:space:]]*#' db/deploy.env | grep -v '^[[:space:]]*$')

export NODE_ENV=production
export PORT
export HOSTNAME=127.0.0.1
export TRUSTED_PROXY_COUNT=1
export APP_PUBLIC_ORIGINS="http://127.0.0.1:${PORT},http://localhost:${PORT}"
export DATABASE_URL="$SCRATCH_DB"
export RATE_LIMIT_BACKEND=db
export OWNER_SESSION_TTL_HOURS=12
export OWNER_SESSION_IDLE_HOURS="${1:-0.002}"

nohup bun .next/standalone/server.js > db/scratch-server.log 2>&1 &
echo $! > db/scratch-server.pid
sleep 6
curl -fsS "http://127.0.0.1:${PORT}/api/version" >/dev/null
echo "✓ خادم scratch جاهز على :${PORT} (idle=${OWNER_SESSION_IDLE_HOURS}h) — الإيقاف: kill \$(cat db/scratch-server.pid)"
