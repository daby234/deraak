import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  /* config options here */
  typescript: {
    // v3.3.8 — أخطاء الأنواع لم تعد تُتجاهل: كانت البنيات تمر فوق 15 خطأ حقيقي
    // رُفع شيء منها بالكود نفسه. البناء يفشل الآن مع أي خطأ فحص — لا صمت فوق دَين الأنواع.
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          // No script-src/default-src restriction: Next hydration, WebGPU and
          // the explicitly enabled browser model retain their required runtime.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
      {
        // منع تخزين ملف الـ Service Worker — حتى تلتقط المتصفحات التحديث فوراً
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
        ],
      },
      {
        // صفحات HTML لا تُخزَّن أبداً — يمنع ظهور نسخة قديمة من الواجهة
        source: "/",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
        ],
      },
      {
        // v3.4.5 — صفحة استقبال الدعوة تحمل رمزاً سرياً في الاستعلام قبل مسحه:
        // بلا تخزين، بلا Referer يكشف الرمز لأي وجهة، وبلا تأطير من أطراف ثالثة
        // (clickjacking على صفحة قبول صلاحيات).
        source: "/team-invite",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
        ],
      },
      {
        // v3.4.5 — واجهات الدعوات: بلا Referer ولا تخزين على أي رد (الرمز قد
        // يمر في الاستعلام للتخلف الراجع)، والواجهة الأخرى تضيف no-store أصلاً.
        source: "/api/team/invite/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
