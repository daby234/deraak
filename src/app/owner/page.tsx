import type { Metadata } from "next";
import { OwnerPortal } from "./portal";

/**
 * لوحة المالك — v3.3.9: واجهة منفصلة تماماً عن التطبيق العام (نمط بوابة الجهة):
 * لا فهرسة، ولا ظهور في التنقل العام. هذه الصفحة ليست حدوداً أمنية — كل مسار
 * إشرافي تحقق إذنه خادمياً مستقلاً، والصفحة تعرض المحتوى فقط بعد فحص جلسة
 * المالك من الخادم عبر /api/owner/session.
 */
export const metadata: Metadata = {
  title: "لوحة المالك | درعك",
  robots: { index: false, follow: false },
};

export default function OwnerPage() {
  return <OwnerPortal />;
}
