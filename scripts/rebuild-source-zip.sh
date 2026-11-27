#!/usr/bin/env bash
# بناء حزمة الكود المصدري v3.4.0 — نطاق v3.3.9 (322 ملفاً) + ملفات v3.4.0 الجديدة
# بمحتوى اليوم: بلا .env ولا أسرار إطلاقاً.
set -euo pipefail
cd /home/z/my-project

ZIP=download/deraak-source-v3.4.0.zip
BASE_LIST_SRC=download/deraak-source-v3.3.9.zip
LIST=tool-results/source-ziplist-v340.txt
mkdir -p tool-results

# قائمة الملفات من حزمة v3.3.9 القائمة (نطاق التسليم المرجعي حصراً)
unzip -Z1 "$BASE_LIST_SRC" > "$LIST"

# الملفات الموجودة فعلاً فقط
: > "${LIST}.actual"
while IFS= read -r f; do
  [[ -f "$f" ]] && printf '%s\n' "$f"
done < "$LIST" > "${LIST}.actual"

# ملفات v3.4.0 الجديدة
for f in \
  src/app/api/owner/overview/route.ts \
  src/app/api/owner/sessions/route.ts \
  src/app/api/owner/audit/route.ts \
  src/components/owner/owner-overview.tsx \
  src/components/owner/owner-sessions.tsx \
  src/components/owner/owner-audit.tsx \
  scripts/v340-tests.ts \
  scripts/v340-rate-probe.ts \
  scripts/v340-idle-test.ts \
  scripts/run-scratch-server.sh \
  scripts/with-env.sh \
  scripts/install-env-secrets.sh \
  scripts/inspect-blackmail-crypto.ts \
  scripts/inspect-owner-state.ts \
  scripts/rebuild-source-zip.sh \
; do
  [[ -f "$f" ]] && printf '%s\n' "$f" >> "${LIST}.actual"
done
sort -u "${LIST}.actual" -o "${LIST}.actual"

rm -f "$ZIP"
zip -q "$ZIP" -@ < "${LIST}.actual"

# النسخ المخدومة عبر الخادم
for dst in public .next/standalone/public; do
  [[ -d "$dst" ]] && cp -f "$ZIP" "$dst/" && echo "حُدّثت نسخة -> $dst/"
done

echo "الحجم: $(du -h "$ZIP" | cut -f1)"
echo "عدد الملفات: $(unzip -Z1 "$ZIP" | grep -vc '/$')"
echo "ملفات v3.4.0 داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE 'owner/(overview|sessions|audit)/route.ts|owner-(overview|sessions|audit)')"
echo "إصلاحات الأمان داخل الحزمة: session=$(unzip -p "$ZIP" src/lib/auth/session.ts | grep -c 'allowMissingOrigin') rate=$(unzip -p "$ZIP" src/lib/auth/rate-limit.ts | grep -c 'limitKeyedSharedStrict') crypto-bridge=$(unzip -p "$ZIP" src/lib/blackmail/crypto.ts | grep -c 'جسر استعادة')"
echo "ملفات .env داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE '\.env$') (المطلوب 0)"
