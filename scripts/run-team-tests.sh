#!/usr/bin/env bash
# run-team-tests.sh — عدّاء الاختبارات التكاملية لإدارة الفريق v3.4.1
# خادم مستقل مؤقت على 3100 بقاعدة مؤقتة — لا يمس الإنتاج (3000) إطلاقاً
set -euo pipefail
ROOT="/home/z/my-project"
TEST_DB="/tmp/deraak-test-341.db"
LOG="/tmp/deraak-test-server.log"

echo "── 1) قاعدة اختبار نظيفة + ترحيلات ──"
rm -f "$TEST_DB" "$TEST_DB-journal"
cd "$ROOT"
DATABASE_URL="file:$TEST_DB" npx prisma migrate deploy >/dev/null
echo "   الترحيلات طُبّقت على $TEST_DB"

echo "── 2) تهيئة حسابات الاختبار ──"
DATABASE_URL="file:$TEST_DB" node scripts/seed-test-db.mjs

echo "── 3) إقلاع الخادم المستقل (standalone، منفذ 3100) ──"
cd "$ROOT/.next/standalone"
PORT=3100 HOSTNAME=127.0.0.1 NODE_ENV=production DATABASE_URL="file:$TEST_DB" \
  bun server.js > "$LOG" 2>&1 &
SERVER_PID=$!
cd "$ROOT"

ready=0
for i in $(seq 1 30); do
  if curl -sf -m 2 "http://127.0.0.1:3100/api/version" >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [[ "$ready" != 1 ]]; then
  echo "❌ الخادم لم يستعد — آخر السجل:"; tail -20 "$LOG"; kill "$SERVER_PID" 2>/dev/null || true; exit 1
fi
echo "   الخادم مستعد (PID $SERVER_PID)"

echo "── 4) تشغيل مصفوفة الاختبارات ──"
set +e
DATABASE_URL="file:$TEST_DB" node scripts/test-team-341.mjs
TEST_EXIT=$?
set -e

echo "── 5) إيقاف الخادم ──"
kill "$SERVER_PID" 2>/dev/null || true
wait "$SERVER_PID" 2>/dev/null || true

if [[ "$TEST_EXIT" == 0 ]]; then
  echo "✅ كل الاختبارات انتهت (راجع الملخص أعلاه وتقرير download/test-report-3.4.1.txt)"
else
  echo "❌ اختبارات فاشلة — EXIT=$TEST_EXIT"
  exit "$TEST_EXIT"
fi
