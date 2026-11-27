#!/usr/bin/env bash
# إسناد المالك — الإدخال الخاص (v3.3.9): يقرأ الكلمة وتأكيدها بإدخال مخفي
# (بلا صدى على الطرفية) ويمررهما عبر stdin حصراً — لا argv ولا بيئة ولا سجل.
# الاستدعاء: bash scripts/owner-setup.sh   (يعمل مرة واحدة حصراً)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "إسناد المالك — يعمل مرة واحدة حصراً (بعد الإسناد يُعطل هذا الأمر نهائياً)"
read -rsp "كلمة مرور المالك (12+ محرفاً، فئتان على الأقل): " PW; echo
read -rsp "تأكيد كلمة المرور: " PW2; echo
if [[ "$PW" != "$PW2" ]]; then
  echo "✗ غير متطابقة — أُلغي" >&2
  exit 1
fi
printf '%s\n%s' "$PW" "$PW2" | bun scripts/owner-setup.ts
