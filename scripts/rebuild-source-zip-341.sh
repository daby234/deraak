#!/usr/bin/env bash
# rebuild-source-zip-341.sh — حزمة الكود المصدري v3.4.1
# سياسة صارمة: قائمة بيضاء (أدلة مصدر + ملفات جذر معروفة) — لا اعتماد على
# git ls-files إطلاقاً (قاعدة البيانات و.env وسجل الزيارات متتبعة في git
# في هذا المستودع، وبيانات ضحايا الابتزاز أولوية حماية قصوى).
# المستبعدات جوهرية: .env، db/* (الحية + النسخ الاحتياطية)، السجلات،
# بناءات .next، node_modules، .git (التاريخ يحمل db!)، أدوات المنصة.
set -euo pipefail
cd /home/z/my-project

ZIP=download/deraak-source-v3.4.1.zip
LIST=tool-results/source-ziplist-v341.txt
mkdir -p tool-results download

# 1) توثيق نشر v3.4.1 داخل الحزمة — تقرير التسليم كوثيقة مشروع
cp -f download/DERAAK-v3.4.1-team-management-report.md docs/DEPLOY-3.4.1.md

# 2) بناء القائمة البيضاء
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

# 3) حرس أخير: أي نمط حساس تسلل إلى القائمة → فشل فوري قبل الأرشفة
if grep -qE '(^|/)\.env($|\.)|^db/|\.db($|-journal)|visit-log|(^|/)\.git/|(^|/)\.next/|^node_modules/|\.tsbuildinfo$|\.log$' "$LIST"; then
  echo "❌ نمط حساس في القائمة — إيقاف قبل الأرشفة:"; grep -E '(^|/)\.env($|\.)|^db/|\.db($|-journal)|visit-log|\.tsbuildinfo$|\.log$' "$LIST" | head; exit 1
fi

# 4) الأرشفة
rm -f "$ZIP"
zip -q "$ZIP" -@ < "$LIST"

# 5) نسخة قابلة للتنزيل عبر المنصة (النمط المتبع منذ v3.3.6)
for dst in public .next/standalone/public; do
  [[ -d "$dst" ]] && cp -f "$ZIP" "$dst/"
done

# 6) التحقق
echo "== الحجم: $(du -h "$ZIP" | cut -f1) | الملفات: $(unzip -Z1 "$ZIP" | grep -vc '/$') =="
echo "ملفات حساسة داخل الحزمة (المطلوب 0 لكل سطر):"
for pat in '\.env$' '\.db$' 'visit-log' '\.log$' '\.zip$'; do
  echo "  $pat -> $(unzip -Z1 "$ZIP" | grep -cE "$pat")"
done
echo "ملفات v3.4.1 داخل الحزمة: $(unzip -Z1 "$ZIP" | grep -cE 'owner/team/|api/team/invite|team-invite/page|owner/team-admin|auth/team\.ts|instrumentation\.ts|add_team_management')  (المطلوب ≥ 15)"
echo "إبقاء إصلاح CSRF القائم: $(unzip -p "$ZIP" src/lib/auth/session.ts | grep -c allowMissingOrigin)"
