#!/usr/bin/env bash
# الاستعادة المتعمدة — v3.3.9: إجراء خادمي صريح يتطلب علم --confirm وعبارّة
# تأكيد مكتوبة يدوياً، حتى لا تُنفذ بإهمال أو بسكربت آلي.
# الاستدعاء: bash scripts/owner-recovery.sh --confirm
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${1:-}" != "--confirm" ]]; then
  echo "الاستعادة إجراء متعمد متجَرِّح — للتأكيد: bash scripts/owner-recovery.sh --confirm"
  exit 1
fi

echo "⚠ سيُحذف حساب المالك الحالي وتُبطَل كل جلساته، ويُعاد فتح الإسناد من scripts/owner-setup.sh"
read -rp "للمتابعة اكتب العبارة كاملة: «أعيد فتح الإسناد» : " PHRASE
if [[ "$PHRASE" != "أعيد فتح الإسناد" ]]; then
  echo "✗ العبارة غير مطابقة — أُلغيت الاستعادة" >&2
  exit 1
fi

bun scripts/owner-recovery.ts
