#!/usr/bin/env bash
# عدّاء v3.4.5 — انحدار كامل على خادم scratch معزول ثم مصفوفة v345 على قاعدة ثانية نظيفة.
# لا يمس الإنتاج (3000) ولا قاعدة الإنتاج إطلاقاً — كل شيء على scratch-v340.db / مؤقت.
set -uo pipefail
cd /home/z/my-project

LOGDIR="/tmp/v345-run"
mkdir -p "$LOGDIR"
SCRATCH_PID_FILE="db/scratch-server.pid"

kill_scratch() {
  if [[ -f "$SCRATCH_PID_FILE" ]]; then
    kill "$(cat "$SCRATCH_PID_FILE")" 2>/dev/null || true
    sleep 2
  fi
}

trap kill_scratch EXIT

echo "════ الجولة 1: خادم scratch نظيف + انحدار v340/v343/v344 ════"
kill_scratch
if ! bash scripts/run-scratch-server.sh 1 > "$LOGDIR/scratch1.log" 2>&1; then
  echo "❌ إقلاع scratch فشل"; tail -5 "$LOGDIR/scratch1.log"; exit 1
fi

export DATABASE_URL="file:/home/z/my-project/db/scratch-v340.db"
export RATE_LIMIT_BACKEND=db

bun scripts/v340-tests.ts http://127.0.0.1:3100 > "$LOGDIR/v340-live.log" 2>&1
E340=$?
echo "v340 حي → exit=$E340 | $(tail -1 "$LOGDIR/v340-live.log")"

bun scripts/v343-tests.ts http://127.0.0.1:3100 > "$LOGDIR/v343.log" 2>&1
E343=$?
echo "v343 → exit=$E343 | $(tail -1 "$LOGDIR/v343.log")"

bun scripts/v344-tests.ts http://127.0.0.1:3100 > "$LOGDIR/v344.log" 2>&1
E344=$?
echo "v344 → exit=$E344 | $(tail -1 "$LOGDIR/v344.log")"

kill_scratch
sleep 2

echo "════ الجولة 2: قاعدة ثانية نظيفة + مصفوفة v345 الحية ════"
bash scripts/run-scratch-server.sh 1 > "$LOGDIR/scratch2.log" 2>&1
bun scripts/v345-tests.ts http://127.0.0.1:3100 > "$LOGDIR/v345-live.log" 2>&1
E345=$?
echo "v345 حي → exit=$E345 | $(tail -1 "$LOGDIR/v345-live.log")"

kill_scratch

echo "════ الملخص ════"
echo "v340=$E340 v343=$E343 v344=$E344 v345=$E345"
if [[ $E340 -eq 0 && $E343 -eq 0 && $E344 -eq 0 && $E345 -eq 0 ]]; then
  echo "✅ كل المصفوفات ناجحة"
  exit 0
fi
echo "❌ إخفاقات — انظر $LOGDIR"
exit 1
