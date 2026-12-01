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

if [[ "${2:-}" == "--reset-mfa" ]]; then
  echo "سيُلغى عامل التحقق والرموز الاحتياطية وتُبطل كل جلسات المالك. يبقى الحساب وكلمة المرور كما هما."
  EXPECTED_PHRASE="أعيد ضبط تحقق المالك"
elif [[ -z "${2:-}" ]]; then
  echo "⚠ سيُحذف حساب المالك الحالي وتُبطَل كل جلساته، ويُعاد فتح الإسناد من scripts/owner-setup.sh"
  EXPECTED_PHRASE="أعيد فتح الإسناد"
else
  echo "الخيار المدعوم: --confirm [--reset-mfa]" >&2
  exit 1
fi
read -rp "للمتابعة اكتب العبارة كاملة: «${EXPECTED_PHRASE}» : " PHRASE
if [[ "$PHRASE" != "$EXPECTED_PHRASE" ]]; then
  echo "✗ العبارة غير مطابقة — أُلغيت الاستعادة" >&2
  exit 1
fi

bun scripts/owner-recovery.ts "${2:-}"
