"use client";

import { useCallback, useRef, useState } from "react";

/**
 * إيماءة بوابة المالك — v3.4.0: خمس نقرات متتالية على شعار درعك داخل نافذة
 * 4 ثوانٍ تفتح نافذة إدخال كلمة المرور. النقرات العادية تحتفظ بسلوكها كاملاً
 * (العودة للرئيسية) — العدّ لا يحجب ولا يغيّر شيئاً. الإيماءة ليست حدوداً
 * أمنية: تفتح نافذة إدخال حصراً، والإذن الحقيقي يتحقق خادمياً في كل مسار.
 * لوحة المفاتيح مدعومة تلقائياً: زر الشعار يطلق onClick بـ Enter/Space،
 * ولا أي تلميح عام بالإيماءة في الواجهة.
 * v3.4.0: منطق العدّ مستخرج دالة نقية ownerGestureTaps (قابلة للاختبار دون DOM)
 * والهوك يستهلكها حصراً — نفس السلوك تماماً، وتغطية اختبارية كاملة.
 */

export const OWNER_GESTURE_WINDOW_MS = 4000;
export const OWNER_GESTURE_TAPS = 5;

/** منطق العدّ النقي: يرشح النقرات الأقدم من النافذة، يضيف الحالية، ويفتح عند
 *  بلوغ العدد المطلوب (مع تصفير التتابع بعد الفتح). */
export function ownerGestureTaps(
  prev: number[],
  now: number,
  windowMs: number = OWNER_GESTURE_WINDOW_MS,
  needed: number = OWNER_GESTURE_TAPS
): { taps: number[]; open: boolean } {
  const taps = prev.filter((t) => now - t < windowMs); // انقطاع التتابع يصفّر العدّ
  taps.push(now);
  if (taps.length >= needed) {
    return { taps: [], open: true };
  }
  return { taps, open: false };
}

export function useOwnerGesture() {
  const [open, setOpen] = useState(false);
  const taps = useRef<number[]>([]);

  const handleLogoTap = useCallback(() => {
    const result = ownerGestureTaps(taps.current, Date.now());
    taps.current = result.taps;
    if (result.open) setOpen(true);
  }, []);

  const close = useCallback(() => setOpen(false), []);

  return { open, handleLogoTap, close };
}
