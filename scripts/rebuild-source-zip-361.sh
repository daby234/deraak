#!/usr/bin/env bash
# rebuild-source-zip-351.sh — حزمة الكود المصدري v3.6.1
# سياسة القائمة البيضاء نفسها منذ v3.4.1: بلا .env ولا db/* ولا سجلات ولا .git
# (تاريخ git يحمل لقطات قاعدة سابقة) — بيانات الضحايا أولوية قصوى.
set -euo pipefail
cd /home/z/my-project

ZIP=download/deraak-source-v3.6.1.zip
LIST=tool-results/source-ziplist-v344.txt
mkdir -p tool-results download

: > "$LIST"
for d in src prisma public scripts docs tests examples mini-services; do
  find "$d" -type f ! -name "*.zip" ! -name "*.log" ! -name "*.tsbuildinfo" -print
done | sort -u >> "$LIST"
# v3.6.1 — النسخ المرجعية المعطوبة عمداً (scripts/reference) لا تُشحن أبداً:
# مرجع خارجي حرفي بعطب نحوي قصودي — مستبعدة من tsconfig وeslint والحزمة معاً
grep -v '^scripts/reference/' "$LIST" > "$LIST.tmp" && mv "$LIST.tmp" "$LIST"
for f in .env.example README.md Caddyfile bun.lock components.json eslint.config.mjs \
         next.config.ts package.json postcss.config.mjs tailwind.config.ts \
         tsconfig.json next-env.d.ts .gitignore; do
  [[ -f "$f" ]] && printf '%s\n' "$f" >> "$LIST"
done
sort -u "$LIST" -o "$LIST"

if grep -vE '(^|/)\.env\.example$' "$LIST" | grep -qE '(^|/)\.env($|\.)|^db/|\.db($|-journal)|visit-log|(^|/)\.git/|(^|/)\.next/|^node_modules/|\.tsbuildinfo$|\.log$'; then
  echo "❌ نمط حساس في القائمة — إيقاف"; exit 1
fi

rm -f "$ZIP"
zip -q "$ZIP" -@ < "$LIST"

for dst in public .next/standalone/public; do
  [[ -d "$dst" ]] && cp -f "$ZIP" "$dst/"
done

echo "== الحجم: $(du -h "$ZIP" | cut -f1) | الملفات: $(unzip -Z1 "$ZIP" | grep -vc '/$') =="
echo "ملفات حساسة (المطلوب 0):"
for pat in '\.env$' '\.db$' 'visit-log' '\.log$' '\.zip$'; do
  echo "  $pat -> $(unzip -Z1 "$ZIP" | grep -cE "$pat")"
done
echo "ملفات v3.6.1 داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE 'cyber-agent|intel-enrich|forensics|ForensicTimeline|v350|20261124140000|20261124150000|TEST_RESULTS-3.5.0|ARCHITECTURE-3.5.0')"
echo "أصول v3.4.6 محفوظة: $(unzip -Z1 "$ZIP" | grep -cE 'evidence-crypto|checks/redact|20261124120000|SECURITY-3.4.6')"
echo "المرجع المعطوب مستبعد (المطلوب 0): $(unzip -Z1 "$ZIP" | grep -c 'scripts/reference/')"
echo "أصول v3.4.5 محفوظة داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE 'deploy-config|20261124100000|DEPLOY-3.4.5')"
echo "── فحص أسرار داخل نصوص الحزمة (المطلوب 0) ──"
TMP=$(mktemp -d); unzip -q "$ZIP" -d "$TMP"
LEAKS=$((grep -rEl --exclude="rebuild-source-zip-*.sh" --exclude="v345-transform-routes.py" --exclude="*ziplist*" 'sk-[A-Za-z0-9]{20,}|BEGIN (RSA|OPENSSH|EC) PRIVATE KEY|APP_SECRET=[a-f0-9]{32,}|AUTHORITY_KEY=[a-f0-9]{32,}|ADMIN_KEY=[a-f0-9]{32,}|BLACKMAIL_SALT=[a-f0-9]{32,}|IP_ENCRYPTION_KEY=[a-f0-9]{32,}|preview-chat-8e0f5b29' "$TMP" || true) | wc -l)
echo "  أسرار/نطاق جلسة: $LEAKS"
rm -rf "$TMP"
[[ "$LEAKS" == "0" ]] || { echo "❌ تسريب — إيقاف"; exit 1; }
