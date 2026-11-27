"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { WifiOff, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

/**
 * مراقب الاتصال — يضمن ألا يواجه المستخدم انهياراً صامتاً أبداً:
 * - يفحص نبضة الخادم دورياً (كل 25 ثانية في الوضع الطبيعي، كل 4 ثوانٍ عند الانقطاع)
 * - عند الانقطاع: يعرض شاشة عربية أنيقة توضح الحالة بدل الواجهة المعلقة
 * - عند العودة: يخفي الشاشة ويخبر المستخدم أن كل شيء عاد للعمل
 * - يتجاوز كاش الـ Service Worker (يضرب /api/ping مباشرة)
 */
const OK_INTERVAL = 25_000;
const DOWN_INTERVAL = 4_000;
const TIMEOUT = 8_000;

export function ConnectionMonitor() {
  const [down, setDown] = useState(false);
  const wasDown = useRef(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  const ping = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) return !down;
    inFlight.current = true;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT);
      const res = await fetch(`/api/ping?_=${Date.now()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    } finally {
      inFlight.current = false;
    }
  }, [down]);

  useEffect(() => {
    mounted.current = true;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      if (!mounted.current) return;
      const ok = await ping();

      if (!mounted.current) return;

      if (!ok) {
        wasDown.current = true;
        setDown(true);
        timer = setTimeout(check, DOWN_INTERVAL);
      } else {
        setDown((prev) => {
          if (prev) {
            toast.success("تمت استعادة الاتصال — كل شيء يعمل الآن", {
              icon: "🛡️",
            });
          }
          return false;
        });
        timer = setTimeout(check, OK_INTERVAL);
      }
    };

    // فحص أول بعد فترة قصيرة من التحميل
    timer = setTimeout(check, 3_000);

    // استجابة فورية لتغير حالة الشبكة في الجهاز
    const onOnline = () => setTimeout(check, 500);
    const onOffline = () => {
      if (navigator.onLine === false) {
        wasDown.current = true;
        setDown(true);
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      mounted.current = false;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return (
    <AnimatePresence>
      {down && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-background/95 backdrop-blur-md"
          role="alert"
          aria-live="assertive"
        >
          <div className="max-w-sm w-full text-center space-y-5">
            <div className="mx-auto w-20 h-20 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              <WifiOff className="w-10 h-10 text-amber-400" aria-hidden />
            </div>

            <div className="space-y-2">
              <h2 className="text-xl font-bold text-foreground">
                انقطع الاتصال بالخادم
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                الخادم يعيد تشغيل نفسه الآن تلقائياً.
                <br />
                لا تقلق — سجل فحوصاتك محفوظ على جهازك ولن يضيع شيء.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-emerald-400">
              <RefreshCw
                className="w-4 h-4 animate-spin"
                aria-hidden
              />
              <span className="text-sm font-medium">
                جارٍ إعادة الاتصال تلقائياً…
              </span>
            </div>

            <button
              onClick={() => window.location.reload()}
              className="text-xs text-muted-foreground/70 underline underline-offset-4 hover:text-foreground transition-colors"
            >
              أو أعد تحميل الصفحة يدوياً
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground/50">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden />
              <span>درعك يعمل محلياً — خصوصيتك محفوظة دائماً</span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
