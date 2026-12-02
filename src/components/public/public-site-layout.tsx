import Link from "next/link";
import type { ReactNode } from "react";
import { CyberShieldLogo } from "@/components/shield-logo";

export function PublicSiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#050B18] text-slate-100" dir="rtl">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-[#00D4D8] focus:p-3 focus:text-[#050B18]">
        الانتقال إلى المحتوى
      </a>
      <header className="border-b border-white/10 bg-[#071121]">
        <nav aria-label="التنقل العام" className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <Link href="/about" className="flex items-center gap-3 text-lg font-extrabold text-white">
            <CyberShieldLogo className="h-9 w-9 text-[#00D4D8]" />
            <span>درعك <span className="text-sm font-bold text-[#00D4D8]" dir="ltr">DERAAK</span></span>
          </Link>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/about" className="text-slate-200 transition-colors hover:text-[#00D4D8]">عن المنصة</Link>
            <Link href="/privacy" className="text-slate-200 transition-colors hover:text-[#00D4D8]">سياسة الخصوصية</Link>
            <Link href="/" className="rounded-xl border border-[#00D4D8]/60 px-4 py-2 font-bold text-[#00D4D8] transition-colors hover:bg-[#00D4D8]/10">تسجيل الدخول</Link>
          </div>
        </nav>
      </header>
      <main id="main-content" className="mx-auto w-full max-w-5xl px-5 py-12 sm:px-8 sm:py-16">
        {children}
      </main>
      <footer className="border-t border-white/10 bg-[#071121]">
        <div className="mx-auto flex max-w-5xl flex-col justify-between gap-4 px-5 py-7 text-sm text-slate-400 sm:flex-row sm:items-center sm:px-8">
          <p>© 2026 DERAAK — درعك. منصة مساندة رقمية وليست جهة طوارئ أو جهة حكومية.</p>
          <div className="flex flex-wrap gap-4">
            <Link href="/about" className="hover:text-[#00D4D8]">الصفحة التعريفية</Link>
            <Link href="/privacy" className="hover:text-[#00D4D8]">الخصوصية</Link>
            <a href="mailto:alfkhmdaby@gmail.com" className="hover:text-[#00D4D8]">التواصل</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
