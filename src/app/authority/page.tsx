import type { Metadata } from "next";
import { AuthorityPortal } from "./portal";

/**
 * بوابة الجهة الأمنية — واجهة منفصلة تماماً عن التطبيق العام:
 * لا فهرسة، ولا ظهور في التنقل العام، وحماية برمز وصول مستقل.
 * الوضع تجريبي بالكامل حتى تعقد شراكة رسمية موثقة.
 */
export const metadata: Metadata = {
  title: "بوابة الجهة الأمنية | درعك — وضع تجريبي",
  robots: { index: false, follow: false },
};

export default function AuthorityPage() {
  return <AuthorityPortal />;
}
