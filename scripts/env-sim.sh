#!/usr/bin/env bash
# env-sim.sh — محاكاة دقيقة لحلقة قراءة .env في start-server.sh (تشخيص فقط)
# لا يطبع قيم المتغيرات — أسماء المفاتيح وفحص الشروط حصراً
ROOT="/home/z/my-project"
ENVF="$ROOT/.env"
echo "exists=$( [[ -f "$ENVF" ]] && echo yes || echo no ) lines=$(wc -l < "$ENVF")"
while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "SKIP-INVALID: [$k]"; continue; }
  echo "PARSED key=$k len=${#v} hasSlash=$( [[ "$v" == *//* ]] && echo yes || echo no )"
done < <(grep -v '^[[:space:]]*#' "$ENVF" | grep -v '^[[:space:]]*$')
