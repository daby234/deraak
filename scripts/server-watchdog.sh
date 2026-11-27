#!/bin/bash
# حارس خادم درعك — يفحص المنفذ 3000 كل 30 ثانية ويعيد التشغيل فور سقوط الخادم.
# سبب وجوده: موت عملية الخادم عند إعادة تدوير الصندوق يجعل صفحة المعاينة
# عالقة على شاشة تحميل Z.ai الاحتياطية إلى ما لا نهاية.
APP_DIR="/home/z/my-project/.next/standalone"
LOG="/home/z/my-project/server.log"

while true; do
  if ! curl -s -o /dev/null --max-time 5 http://localhost:3000/; then
    echo "[watchdog $(date '+%H:%M:%S')] الخادم لا يستجيب — إعادة التشغيل…" >> "$LOG"
    cd "$APP_DIR" || exit 1
    env NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 nohup bun server.js >> "$LOG" 2>&1 &
    sleep 8
    curl -s -o /dev/null -w "[watchdog] بعد إعادة التشغيل: HTTP %{http_code}\n" --max-time 10 http://localhost:3000/ >> "$LOG"
  fi
  sleep 30
done
