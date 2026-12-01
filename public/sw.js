/**
 * Service worker لتطبيق «درعك» — استراتيجية مقاومة للتوقف:
 * - الملفات الثابتة immutable (/_next/static و /icons و manifest): cache-first
 * - تنقلات الصفحات: network أولاً، وعند فشل الخادم تُعرض صفحة /offline.html
 *   الأنيقة التي تتحقق تلقائياً كل 5 ثوانٍ وتعيد الفتح بمجرد عودة الخادم
 * - واجهات API وHMR تمر عبر الشبكة دائماً (بدون كاش)
 */
const CACHE = "deraak-static-v372-security-repair";
const STATIC_PREFIXES = ["/_next/static/", "/icons/", "/manifest.json"];
const PRECACHE = ["/offline.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(PRECACHE);
      self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("deraak-static-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // 1) تنقلات الصفحات: شبكة أولاً مع مهلة واسعة (30 ثانية) — تحمي الجوال من
  //    بطء إيقاظ الخادم بعد سكون طويل قبل عرض صفحة الأوفلاين
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(req, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
          if (response.status >= 500) {
            await response.body?.cancel();
            throw new Error("Temporary server failure");
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE);
          const offline = await cache.match("/offline.html");
          if (offline) return offline;
          return new Response(
            "<!DOCTYPE html><html lang='ar' dir='rtl'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>درعك — جارٍ إعادة الاتصال</title></head><body style='margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0c1f1d;color:#e6f2ef;font-family:system-ui;text-align:center;padding:24px'><div><div style='font-size:52px'>🛡️</div><h1 style='font-size:20px;margin:12px 0'>الخادم يستعد للعمل من جديد</h1><p style='color:#9fc3bb;line-height:1.9;font-size:14px'>سيتم إعادة الاتصال تلقائياً — حدّث الصفحة بعد لحظات.</p></div></body></html>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        }
      })()
    );
    return;
  }

  // 2) الأصول الثابتة: stale-while-revalidate — استجابة فورية من الكاش
  //    مع تحديثه في الخلفية، فأي تعديل يظهر عند أول تحميل بعد تحديث السجل
  //    (يحل مشكلة ظهور نسخة قديمة عند تغير محتوى الملفات دون تغير أسمائها)
  if (!STATIC_PREFIXES.some((p) => url.pathname.startsWith(p))) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then(async (res) => {
          if (res && res.ok) await cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached ?? Response.error());
      event.waitUntil(network.then(() => undefined));
      return cached ?? network;
    })()
  );
});
