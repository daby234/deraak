#!/usr/bin/env bash
# عدّاء v3.4.6 — انحدار كامل (v340/v343/v344/v345) + مصفوفة v346 على خوادم scratch نظيفة.
# لا يمس الإنتاج (3000) ولا قاعدة الإنتاج إطلاقاً.
set -uo pipefail
cd /home/z/my-project

LOGDIR="/tmp/v346-run"
mkdir -p "$LOGDIR"
PID_FILE="db/scratch-server.pid"

kill_scratch() {  # v3.6.1 — قتل بالنمط لا بمسار PID النسبي: كان يفشل صامتاً من أي
  # مجلد عمل غير المجلد الرئيسي (ملف pid مكتوب بمسار main-relative) فيبقى الخادم
  # الحي ممسكاً بالمنفذ والقاعدة، وتتحول الجولة التالية readonly فوق ملف محذوف.
  pkill -f "standalone/server.js" 2>/dev/null || true
  sleep 1
  [[ -f db/scratch-server.pid ]] && kill "$(cat db/scratch-server.pid)" 2>/dev/null || true
  return 0
}
trap kill_scratch EXIT

# مفاتيح بيئة الاختبار من .env ثم من ملف النشر الخادمي (قراءة KEY=VALUE حصراً — بلا طباعة قيم)
while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ -n "${!k:-}" ]] && continue
  export "$k=$v"
done < <(grep -v '^[[:space:]]*#' .env | grep -v '^[[:space:]]*$')
[[ -f db/deploy.env ]] && while IFS='=' read -r k v; do
  k="${k//[[:space:]]/}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ -n "${!k:-}" ]] && continue
  export "$k=$v"
done < <(grep -v '^[[:space:]]*#' db/deploy.env | grep -v '^[[:space:]]*$')
export RATE_LIMIT_BACKEND=db

run_suite() {  # اسم، أمر
  local name="$1"; shift
  "$@" > "$LOGDIR/$name.log" 2>&1
  echo "$name → exit=$? | $(grep -E 'النتيجة|ناجح' "$LOGDIR/$name.log" | tail -1)"
}

echo "════ الجولة 1: انحدار v340/v343/v344 ════"
kill_scratch
bash scripts/run-scratch-server.sh 1 > "$LOGDIR/scratch1.log" 2>&1 || { echo "❌ إقلاع فشل"; tail -5 "$LOGDIR/scratch1.log"; exit 1; }
export DATABASE_URL="file:/home/z/my-project/db/scratch-v340.db"
run_suite v340 bun scripts/v340-tests.ts http://127.0.0.1:3100
run_suite v343 bun scripts/v343-tests.ts http://127.0.0.1:3100
run_suite v344 bun scripts/v344-tests.ts http://127.0.0.1:3100

echo "════ الجولة 2: انحدار v345 ════"
kill_scratch; sleep 1
bash scripts/run-scratch-server.sh 1 > "$LOGDIR/scratch2.log" 2>&1
run_suite v345 bun scripts/v345-tests.ts http://127.0.0.1:3100

echo "════ الجولة 3: مصفوفة v346 ════"
kill_scratch; sleep 1
bash scripts/run-scratch-server.sh 1 > "$LOGDIR/scratch3.log" 2>&1
run_suite v346 bun scripts/v346-tests.ts http://127.0.0.1:3100
kill_scratch

echo "════ الملخص ════"
grep -E "exit=" "$LOGDIR"/../v346-run.log 2>/dev/null || true
if grep -q "exit=1" "$LOGDIR"/*.log 2>/dev/null; then
  echo "❌ إخفاقات — انظر $LOGDIR"
  exit 1
fi
echo "✅ الجولات انتهت — راجع أعلاه"
