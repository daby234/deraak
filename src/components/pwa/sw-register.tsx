"use client";

import { useEffect } from "react";

/** تسجيل الـ Service Worker لتحويل التطبيق إلى PWA قابل للتثبيت */
export function SWRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* التسجيل اختياري — لا يؤثر على التشغيل */
      });
    }
  }, []);
  return null;
}
