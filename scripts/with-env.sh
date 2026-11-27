#!/usr/bin/env bash
# with-env.sh — تشغيل أمر مع بيئة .env محمّلة (للاختبارات والسكربتات التي
# تقرأ مفاتيح البيئة مثل security-tests). قراءة KEY=VALUE حصراً، بلا تجاوز
# متغيرات مضبوطة خارجياً.
# الاستخدام: bash scripts/with-env.sh <command> [args...]
set -euo pipefail
cd "$(dirname "$0")/.."

while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ -n "${!k:-}" ]] && continue
  export "$k=$v"
done < <(grep -v '^[[:space:]]*#' .env | grep -v '^[[:space:]]*$')

exec "$@"
