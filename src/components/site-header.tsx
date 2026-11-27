import { LifeBuoy, BrainCircuit } from "lucide-react";
import { InstallButton } from "@/components/pwa/install-button";
import { CyberShieldLogo } from "@/components/shield-logo";

const NAV_ITEMS = [
  { href: "#check", label: "الفحص" },
  { href: "#advanced", label: "الفحص الشامل" },
  { href: "#accounts", label: "الحسابات" },
  { href: "#reports", label: "البلاغات" },
  { href: "#stats", label: "الإحصائيات" },
  { href: "#tips", label: "التوعية" },
  { href: "#blackmail", label: "مكافحة الابتزاز" },
  { href: "#ai", label: "CYBER AI" },
];

export function SiteHeader() {
  return (
    <header className="glass sticky top-0 z-50 w-full border-b border-primary/15 shadow-[0_12px_40px_-24px_rgb(0_0_0/70%)]">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
        <a href="#top" className="group flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/12 shadow-[0_0_24px_-6px] shadow-primary/50 ring-1 ring-primary/35 transition-shadow duration-300 group-hover:shadow-[0_0_30px_-4px] group-hover:shadow-primary/65">
            <CyberShieldLogo className="size-7" />
          </span>
          <span className="leading-tight">
            <span className="block text-lg font-extrabold tracking-tight text-foreground">
              درع<span className="gold-text">ك</span>
            </span>
            <span className="hidden text-[11px] text-muted-foreground sm:block">
              فاحص الروابط والأرقام المشبوهة
            </span>
          </span>
        </a>

        <nav aria-label="التنقل الرئيسي" className="hidden items-center gap-1 lg:flex">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="relative rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground transition-colors duration-300 hover:bg-primary/10 hover:text-primary"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <InstallButton />
          <a
            href="#ai"
            className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-bold text-amber-200 shadow-[0_0_18px_-8px] shadow-primary/60 transition-all duration-300 hover:border-primary/60 hover:bg-primary/20"
            aria-label="الانتقال إلى قسم الذكاء الاصطناعي CYBER AI"
          >
            <BrainCircuit className="size-4" aria-hidden />
            <span className="hidden sm:inline">CYBER AI</span>
            <span className="sm:hidden">AI</span>
          </a>
          <a
            href="#blackmail"
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card/60 px-3 py-2 text-sm font-bold text-muted-foreground transition-all duration-300 hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
            aria-label="الانتقال إلى مركز مكافحة الابتزاز الإلكتروني"
          >
            <LifeBuoy className="size-4" aria-hidden />
            <span className="sm:hidden">المركز</span>
            <span className="hidden sm:inline">مكافحة الابتزاز</span>
          </a>
          <a
            href="#check"
            className="btn-gold rounded-lg px-4 py-2 text-sm font-extrabold sm:hidden"
          >
            ابدأ الفحص
          </a>
        </div>
      </div>
    </header>
  );
}
