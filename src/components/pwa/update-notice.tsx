"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

const LS_KEY = "deraak-version";

/**
 * مراقب التحديث — يحل مشكلة «المتصفح يعرض نسخة قديمة»:
 * 1) يفحص إصدار المنصة من الخادم عند الفتح ثم كل دقيقة.
 * 2) عند اختلاف الإصدار يظهر تنبيه بزر «حدّث الآن» يعيد التحميل فوراً.
 * 3) يلتقط controllerchange: حين يصبح Service Worker جديد فعّالاً
 *    يعرض التنبيه نفسه (بعد تحديث السجل، أول تحميل يظل قديماً حتى إعادة تحميل).
 */
export function UpdateNotice() {
  const reloading = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let hadController = "serviceWorker" in navigator && !!navigator.serviceWorker.controller;
    const rememberVersion = (version: string) => {
      try { localStorage.setItem(LS_KEY, version); } catch { /* Reload still works with storage blocked. */ }
    };

    async function checkVersion() {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { version: string };
        if (cancelled || !data.version) return;

        let stored: string | null = null;
        try { stored = localStorage.getItem(LS_KEY); } catch { /* Compare the rendered version directly. */ }
        const renderedVersion = document.querySelector('meta[name="app-version"]')?.getAttribute("content");
        if ((renderedVersion && renderedVersion !== data.version) || (stored && stored !== data.version)) {
          // إن كانت الصفحة المعروضة هي نفسها النسخة الحية فقد أعادها
          // «حارس النسخة الحية» تلقائياً — مزامنة صامتة دون إزعاج
          const metaVersion = document
            .querySelector('meta[name="app-version"]')
            ?.getAttribute("content");
          if (metaVersion && metaVersion === data.version) {
            rememberVersion(data.version);
            return;
          }
          toast.info("🛡️ نسخة جديدة من درعك متوفرة الآن", {
            description: `الإصدار ${data.version} — انقر تحديث لتظهر آخر الميزات`,
            duration: Infinity,
            action: {
              label: "حدّث الآن",
              onClick: () => {
                rememberVersion(data.version);
                window.location.reload();
              },
            },
          });
        } else if (!stored) {
          rememberVersion(data.version);
        }
      } catch {
        /* الخادم متقطع — نحاول في الدورة القادمة */
      }
    }

    checkVersion();
    const timer = setInterval(checkVersion, 60_000);

    function onControllerChange() {
      // أول ادعاء بعد التسجيل (الصفحة لم تكن محكومة بـ SW قبلها) ليس تحديثاً —
      // إظهار التنبيه هنا يعني توستاً زائفاً عند كل زيارة أولى يغطي الشريط السفلي
      if (!navigator.serviceWorker.controller) return;
      if (!hadController) { hadController = true; return; }
      if (reloading.current) return;
      reloading.current = true;
      toast.info("🛡️ اكتمل تحديث درعك", {
        description: "انقر لإعادة تحميل الصفحة بالنسخة الأحدث",
        duration: Infinity,
        action: {
          label: "حدّث الآن",
          onClick: () => window.location.reload(),
        },
      });
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    }

    return () => {
      cancelled = true;
      clearInterval(timer);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, []);

  return null;
}
