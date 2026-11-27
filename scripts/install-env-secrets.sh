#!/usr/bin/env bash
# تثبيت أسرار التشغيل الإلزامية في .env — v3.4.0
# يولّد قيمًا عشوائية 32 بايت ويزرعها إن كانت المفاتيح غائبة حصراً؛
# لا تُطبع أي قيمة إطلاقاً — أسماء المفاتيح وحدها تظهر.
# ملاحظة: BLACKMAIL_LEGACY_SALT لا يُولَّد عشوائياً — إن كانت لديك نسخة من
# الملح القديم (ما قبل فقد بيئة التشغيل) ضع قيمته يدوياً ليعمل جسر الاستعادة.
set -euo pipefail
cd "$(dirname "$0")/.."

touch .env
gen() { bun -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'; }

add_if_absent() {
  local k="$1" v="$2"
  if grep -qE "^${k}=" .env; then
    echo "= ${k} موجود مسبقاً — لم يُمس"
  else
    printf '%s=%s\n' "$k" "$v" >> .env
    echo "✓ ${k} زُرع (القيمة مخفية)"
  fi
}

add_if_absent "BLACKMAIL_SALT" "$(gen)"
add_if_absent "ADMIN_KEY" "$(gen)"
add_if_absent "ABUSE_ADMIN_KEY" "$(gen)"
add_if_absent "AUTHORITY_KEY" "$(gen)"

grep -q "^# BLACKMAIL_LEGACY_SALT" .env || printf '# BLACKMAIL_LEGACY_SALT=<ضع هنا الملح القديم إن كان محفوظاً لديك — يعيد مطابقة صفوف v2 القديمة عبر جسر v3.4.0>\n' >> .env

echo "== مفاتيح .env النهائية (أسماء حصراً) =="
grep -oE "^[A-Z_]+" .env
