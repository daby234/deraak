import { APP_VERSION_NUM } from "@/lib/version";
import type { Metadata, Viewport } from "next";
import { Tajawal } from "next/font/google";
import "./globals.css";
import "./modern.css";
import { Toaster } from "@/components/ui/sonner";
import { SWRegister } from "@/components/pwa/sw-register";
import { ConnectionMonitor } from "@/components/pwa/connection-monitor";
import { UpdateNotice } from "@/components/pwa/update-notice";

const cairo = Tajawal({
  weight: ["400","500","700","800","900"],
  variable: "--font-cairo",
  subsets: ["arabic", "latin"],
});

export const metadata: Metadata = {
  title: "DERAAK | درعك — مساندة ضد الابتزاز والتهديد الإلكتروني",
  description:
    "منصة درعك لمساندة ضحايا الابتزاز والتهديد الإلكتروني: إرشاد، حفظ الأدلة، تجهيز البلاغ ومتابعته، وأدوات حماية مساندة.",
  keywords: ["ابتزاز إلكتروني", "تهديد إلكتروني", "مساندة الضحايا", "بلاغ ابتزاز", "حفظ الأدلة", "أمن رقمي"],
  applicationName: "DERAAK",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/deraak-2027.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "DERAAK",
    statusBarStyle: "black-translucent",
  },
  other: {
    "app-version": APP_VERSION_NUM, // v3.6.1 — من المصدر الواحد، لا reload وهمي
  },
  openGraph: {
    title: "DERAAK — مساندة ضحايا الابتزاز والتهديد الإلكتروني",
    description: "إرشاد للتعامل مع الابتزاز والتهديد، وحفظ الأدلة وتجهيز البلاغ ومتابعته.",
    siteName: "DERAAK",
    type: "website",
    locale: "ar_SA",
  },
};

export const viewport: Viewport = {
  themeColor: "#050B18",
};

/**
 * حارس النسخة الحية — يعمل قبل تفاعل الصفحة (أول عنصر في body):
 * يقارن إصدار الصفحة المعروضة مع إصدار الخادم /api/version،
 * وعند الاختلاف يعيد التحميل مرة واحدة ليفتح الرابط دائماً على آخر نسخة حية.
 * حارس sessionStorage يمنع أي حلقة إعادة تحميل لا نهائية.
 */
const LIVE_VERSION_GUARD = `
(function () {
  try {
    var meta = document.querySelector('meta[name="app-version"]');
    if (!meta) return;
    var docVersion = meta.getAttribute("content");
    var KEY = "deraak-live-guard";
    fetch("/api/version", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.version || d.version === docVersion) return;
        try {
          if (sessionStorage.getItem(KEY) === d.version) return;
          sessionStorage.setItem(KEY, d.version);
        } catch (e) {}
        window.location.reload();
      })
      .catch(function () {});
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className="dark" suppressHydrationWarning>
      <body className={`${cairo.variable} antialiased bg-background text-foreground`}>
        <script dangerouslySetInnerHTML={{ __html: LIVE_VERSION_GUARD }} />
        {children}
        <ConnectionMonitor />
        <UpdateNotice />
        <SWRegister />
        {/* offset bottom: فوق الشريط السفلي (76px) حتى لا يحجبه أي تنبيه */}
        <Toaster position="bottom-center" richColors closeButton theme="dark" offset={{ bottom: 88 }} />
      </body>
    </html>
  );
}
