"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { ShieldAlert, RefreshCw, Home } from "lucide-react";

/**
 * حدّ أخطاء مستوى الصفحة — يمنع ظهور شاشة بيضاء عند أي خطأ برمجي
 * ويعرض واجهة عربية أنيقة مع خيارات استعادة فورية.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[درعك] خطأ في الواجهة:", error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-background">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="mx-auto w-20 h-20 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center">
          <ShieldAlert className="w-10 h-10 text-red-400" aria-hidden />
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-foreground">
            حدث خطأ غير متوقع
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            يمكنك إعادة المحاولة. احفظ أي رموز متابعة ظاهرة قبل تحديث الصفحة إن أمكن.
            جرّب إعادة المحاولة، وغالباً سيعمل التطبيق مباشرة.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button onClick={reset} className="gap-2" size="lg">
            <RefreshCw className="w-4 h-4" aria-hidden />
            إعادة المحاولة
          </Button>
          <Button
            onClick={() => window.location.reload()}
            variant="outline"
            className="gap-2"
            size="lg"
          >
            تحديث الصفحة
          </Button>
          <Button
            onClick={() => window.location.assign(new URL("/", window.location.origin).toString())}
            variant="ghost"
            className="gap-2"
            size="lg"
          >
            <Home className="w-4 h-4" aria-hidden />
            الصفحة الرئيسية
          </Button>
        </div>

        {error.digest ? (
          <p className="text-xs text-muted-foreground/60 font-mono" dir="ltr">
            رمز الخطأ: {error.digest}
          </p>
        ) : null}
      </div>
    </div>
  );
}
