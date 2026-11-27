#!/usr/bin/env bash
# rebuild-source-zip-343.sh — حزمة الكود المصدري v3.4.3
# سياسة القائمة البيضاء نفسها منذ v3.4.1: بلا .env ولا db/* ولا سجلات ولا .git
# (تاريخ git يحمل لقطات قاعدة سابقة) — بيانات الضحايا أولوية قصوى.
set -euo pipefail
cd /home/z/my-project

ZIP=download/deraak-source-v3.4.3.zip
LIST=tool-results/source-ziplist-v343.txt
mkdir -p tool-results download

: > "$LIST"
for d in src prisma public scripts docs tests examples mini-services; do
  find "$d" -type f ! -name "*.zip" ! -name "*.log" ! -name "*.tsbuildinfo" -print
done | sort -u >> "$LIST"
for f in README.md Caddyfile bun.lock components.json eslint.config.mjs \
         next.config.ts package.json postcss.config.mjs tailwind.config.ts \
         tsconfig.json next-env.d.ts .gitignore; do
  [[ -f "$f" ]] && printf '%s\n' "$f" >> "$LIST"
done
sort -u "$LIST" -o "$LIST"

if grep -qE '(^|/)\.env($|\.)|^db/|\.db($|-journal)|visit-log|(^|/)\.git/|(^|/)\.next/|^node_modules/|\.tsbuildinfo$|\.log$' "$LIST"; then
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
echo "ملفات v3.4.3 داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE 'file-validate|ssrf|file-scan|ai/status|ai/metrics|ai-lab|owner-ai-monitor|lab/|ai-monitor|lab-control|v343|add_lab_ethical|DEPLOY-3.4.3')"
