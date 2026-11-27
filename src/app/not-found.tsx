import Link from "next/link";
import { ShieldQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

/** صفحة 404 عربية بنفس هوية التطبيق */
export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md space-y-6 text-center">
        <div className="mx-auto flex size-20 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
          <ShieldQuestion className="size-10 text-primary" aria-hidden />
        </div>
        <div className="space-y-2">
          <h1 className="text-3xl font-extrabold text-foreground">الصفحة غير موجودة</h1>
          <p className="leading-relaxed text-muted-foreground">
            العنوان الذي طلبته غير متاح — ربما حُذف أو تغيّر.
            عُد إلى الحصن الرئيسي وأكمل فحص روابطك وأرقامك بأمان.
          </p>
        </div>
        <Button asChild size="lg" className="gap-2">
          <Link href="/">
            🛡️ العودة إلى درعك
          </Link>
        </Button>
      </div>
    </div>
  );
}
