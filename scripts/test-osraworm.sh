#!/bin/bash
# اختبار شامل لمحرك التحقق من الحسابات الرسمية «أوسرة وورم» في درعك
BASE="http://localhost:3000"
PASS=0; FAIL=0

check() {
  local name="$1" cond="$2"
  if [ "$cond" = "1" ]; then PASS=$((PASS+1)); echo "  ✅ $name"
  else FAIL=$((FAIL+1)); echo "  ❌ $name"; fi
}

echo "══════ 1) رسالة بحساب رسمي موثق ══════"
R=$(curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d '{"message":"تابعنا على https://www.instagram.com/netflix لمعرفة الجديد"}')
echo "$R" | python3 -c "
import json,sys; d=json.load(sys.stdin)
a=d['details'][0]
print('   platform:',a['platform'],'| username:',a['username'],'| verified:',a['isVerified'],'| status:',a['status'])
print('   summary:',d['summary']['verdict'],d['summary']['score'],'|',d['summary']['note'][:50])
"
check "netflix → رسمي موثق official" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if d['details'][0]['isVerified'] and d['details'][0]['status']=='official' and d['summary']['verdict']=='safe' else 0)")"

echo "══════ 2) رسالة بحساب منتحل ══════"
R=$(curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d '{"message":"راسلنا من https://instagram.com/netflix.gifts.win لتستلم جائزتك"}')
echo "$R" | python3 -c "
import json,sys; d=json.load(sys.stdin)
a=d['details'][0]
print('   username:',a['username'],'| verified:',a['isVerified'],'| warning:',a['warning'])
print('   summary:',d['summary']['verdict'],d['summary']['score'])
"
check "netflix.gifts.win → غير موثق suspicious" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if not d['details'][0]['isVerified'] and d['summary']['verdict']=='suspicious' else 0)")"

echo "══════ 3) رسالة مختلطة (رسمي + منتحل + رابط عادي + منشور وليس حساب) ══════"
R=$(curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d '{"message":"معلوماتنا على https://twitter.com/google ومنشور الفوز https://instagram.com/p/CxYzAbCdEf وادخل من https://example.com/prize وحيانا على https://www.tiktok.com/@khaby.lame"}')
echo "$R" | python3 -c "
import json,sys; d=json.load(sys.stdin)
for a in d['details']: print('   📍',a['platform'],'@'+a['username'],'→','رسمي' if a['isVerified'] else 'غير موثق')
print('   other_urls:',d['other_urls'])
print('   links_found:',d['links_found'],'| social_found:',d['social_found'])
print('   summary:',d['summary']['verdict'],d['summary']['score'])
"
check "الرسالة المختلطة → حسابان اجتماعيان (المنشور يُستبعد صحيحاً)" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if d['social_found']==2 else 0)")"
check "منشور انستقرام p/ → يُستبعد" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if any('instagram.com/p/' in u for u in d['other_urls']) else 0)")"
check "example.com → رابط آخر" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if any('example.com' in u for u in d['other_urls']) else 0)")"
check "google رسمي + khaby.lame رسمي" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if sum(1 for a in d['details'] if a['isVerified'])==2 else 0)")"

echo "══════ 4) المطابقة غير حساسة لحالة الأحرف + صيغ يوتيوب ══════"
R=$(curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d '{"message":"قناتنا https://www.youtube.com/@MrBeast وصفحتنا https://x.com/MrBeast و https://youtube.com/c/PewDiePie"}')
echo "$R" | python3 -c "
import json,sys; d=json.load(sys.stdin)
for a in d['details']: print('   📍',a['platform'],'@'+a['username'],'→','رسمي' if a['isVerified'] else 'غير موثق')
"
check "MrBeast عبر youtu.be-style /@handle → رسمي" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if any(a['username'].lower()=='mrbeast' and a['isVerified'] for a in d['details']) else 0)")"
check "x.com/MrBeast ليس حساباً رسمياً في القائمة (twitter: elonmusk/google/microsoft)" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if any(a['username'].lower()=='mrbeast' and a['platform']=='twitter' and not a['isVerified'] for a in d['details']) else 0)")"

echo "══════ 5) حساب قصير الاسم → تحذير ══════"
R=$(curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d '{"message":"تواصل معنا https://instagram.com/ab"}')
check "username قصير → تحذير «حساب جديد أو غير معروف»" "$(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if d['details'][0]['warning']=='حساب جديد أو غير معروف' else 0)")"

echo "══════ 6) المزامنة مع سجل الفحوصات (clientId) ══════"
CID="osraworm-test-12345678"
curl -s -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" \
  -d "{\"message\":\"فحص المزامنة https://instagram.com/nike\",\"clientId\":\"$CID\"}" > /dev/null
S=$(curl -s "$BASE/api/checks?cid=$CID")
echo "$S" | python3 -c "
import json,sys; d=json.load(sys.stdin)
for c in d['checks'][:3]: print('   📍',c['kind'],'| score:',c['score'],'|',c['value'][:40])
"
check "التحليل ظهر في سجل المستخدم المتزامن" "$(echo "$S" | python3 -c "import json,sys; d=json.load(sys.stdin); print(1 if any('instagram.com/nike' in c['value'] for c in d['checks']) else 0)")"

echo "══════ 7) التحقق من قاعدة البيانات الحقيقية ══════"
DBOUT=$(cd /home/z/my-project && bun -e "const {PrismaClient}=require('@prisma/client'); const db=new PrismaClient(); db.verifiedAccount.findMany({orderBy:{platform:'asc'}}).then(rows=>{console.log('COUNT='+rows.length); console.log(rows.map(a=>a.platform+':@'+a.username+' ('+(a.displayName||'')+')').join(' | ')); process.exit(0);})" 2>/dev/null)
DBN=$(echo "$DBOUT" | rg -o 'COUNT=\d+' | cut -d= -f2)
check "VerifiedAccount يحتوي 10 حسابات" "$([ "$DBN" = "10" ] && echo 1 || echo 0)"
echo "   في القاعدة: $(echo "$DBOUT" | tail -1)"

echo "══════ 8) حماية الإدخال والإصدار ══════"
E=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/analyze-message" -H "Content-Type: application/json" -d '{"message":"ab"}')
check "رسالة قصيرة جداً → 400" "$([ "$E" = "400" ] && echo 1 || echo 0)"
V=$(curl -s "$BASE/api/version")
check "الإصدار 2.3.0" "$(echo "$V" | python3 -c "import json,sys; print(1 if json.load(sys.stdin)['version']=='2.3.0' else 0)")"

echo ""
echo "══════ النتيجة النهائية: $PASS ناجح / $FAIL فاشل ══════"
[ "$FAIL" = "0" ] && echo "🏆 كل الاختبارات ناجحة" || echo "⚠️ توجد اختبارات فاشلة تحتاج مراجعة"
