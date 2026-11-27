#!/bin/bash
# ============================================================
# مراقب «درعك» v3 — الحل الجذري لتوقف الواجهة
# ------------------------------------------------------------
# يُشغَّل كعملية يتيمة (PPid=1) عبر setsid --fork فلا يُقتل
# مع انتهاء أوامر الجلسة. يفحص الخادم كل 15 ثانية، وعند فشل
# فحصين متتاليين يعيد تشغيل خادم التطوير الرسمي (منفذ 3000).
# هكذا تبقى الواجهة تعمل حتى لو نهار الخادم فجأة.
# السجل: watchdog.log
# ============================================================
cd /home/z/my-project || exit 1
LOG=/home/z/my-project/watchdog.log
FAILS=0
export DATABASE_URL="file:/home/z/my-project/db/custom.db"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG"; }

restart_server() {
  log "الخادم متوقف — جارٍ إعادة التشغيل..."
  # تنظيف أي بقايا عمليات معلّقة
  pkill -f "next dev" 2>/dev/null
  pkill -f "next-server" 2>/dev/null
  pkill -f "standalone/server.js" 2>/dev/null
  sleep 2
  NODE_OPTIONS="--max-old-space-size=1280" \
    nohup bun run dev >> dev.log 2>&1 < /dev/null &
  log "أُرسل أمر تشغيل خادم التطوير (سقف ذاكرة 1280MB) — انتظار الإقلاع..."
}

log "=== بدء عمل المراقب v3 (فحص كل 15 ثانية) ==="
while true; do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 8 http://localhost:3000 2>/dev/null)
  if [ "$CODE" = "200" ]; then
    if [ "$FAILS" -gt 0 ]; then
      log "الخادم عاد للعمل بنجاح (HTTP 200) ✓"
    fi
    FAILS=0
  else
    FAILS=$((FAILS+1))
    log "فحص فاشل (code=$CODE، المحاولة $FAILS/2)"
    if [ "$FAILS" -ge 2 ]; then
      restart_server
      FAILS=0
      sleep 40  # مهلة إقلاع خادم التطوير قبل استئناف الفحص
    fi
  fi
  sleep 15
done
