"use client";

import { APP_VERSION } from "@/lib/version";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import { CyberShieldLogo } from "@/components/shield-logo";
import { NAV_GROUPS, itemsByGroup, type NavItem } from "./nav-config";
import { useShell } from "./shell-context";
import { useOnline } from "./use-online";


function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { activeView, navigate } = useShell();

  function renderLink(item: NavItem) {
    const active = activeView === item.view;
    const Icon = item.icon;
    return (
      <a
        key={item.view}
        href={item.href}
        onClick={(e) => {
          e.preventDefault();
          navigate(item.view);
          onNavigate?.();
        }}
        aria-current={active ? "page" : undefined}
        title={item.description}
        className={cn(
          "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-all duration-300",
          active
            ? "bg-primary/12 text-amber-200 shadow-[inset_0_1px_0_0_rgb(229_199_121/8%)]"
            : "text-muted-foreground hover:bg-primary/8 hover:text-foreground"
        )}
      >
        {/* المؤشر الذهبي الجانبي — يظهر مع المشاة النشطة */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-1.5 right-0 w-[3px] rounded-full bg-gradient-to-b from-amber-300 to-primary transition-opacity duration-300",
            active ? "opacity-100" : "opacity-0"
          )}
        />
        <Icon
          aria-hidden
          className={cn(
            "size-[18px] shrink-0 transition-colors duration-300",
            active ? "text-primary" : "text-muted-foreground/70 group-hover:text-primary/90"
          )}
        />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {active && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary shadow-[0_0_8px_2px] shadow-primary/50" />}
      </a>
    );
  }

  return (
    <>
      {NAV_GROUPS.map((group) => (
        <div key={group} className="mb-5 last:mb-0">
          <p className="px-3 pb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground/60">
            {group}
          </p>
          <div className="space-y-1">{itemsByGroup(group).map(renderLink)}</div>
        </div>
      ))}
    </>
  );
}

function Brand({ onNavigate }: { onNavigate?: () => void }) {
  const { navigate } = useShell();
  return (
    <a
      href="#top"
      onClick={(e) => {
        e.preventDefault();
        navigate("dashboard");
        onNavigate?.();
      }}
      className="group flex items-center gap-3"
      aria-label="درعك — العودة إلى لوحة التحكم"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 shadow-[0_0_24px_-6px] shadow-primary/50 ring-1 ring-primary/35 transition-shadow duration-300 group-hover:shadow-[0_0_32px_-4px] group-hover:shadow-primary/65">
        <CyberShieldLogo className="size-7" />
      </span>
      <span className="leading-tight">
        <span className="block text-lg font-extrabold tracking-tight text-foreground">
          درع<span className="gold-text">ك</span>
        </span>
        <span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground/80" dir="ltr">
          CYBER GUARD
        </span>
      </span>
    </a>
  );
}

function StatusFooter() {
  const online = useOnline();
  return (
    <div className="border-t border-border/60 px-5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
          <span className="relative flex size-2">
            <span
              className={cn(
                "absolute inline-flex size-full rounded-full",
                online ? "animate-ping bg-emerald-400/60" : "bg-transparent"
              )}
            />
            <span
              aria-hidden
              className={cn("relative inline-flex size-2 rounded-full", online ? "bg-emerald-400" : "bg-red-400")}
            />
          </span>
          {online ? "الخدمة تعمل" : "لا يوجد اتصال"}
        </span>
        <span className="rounded-md border border-border/70 bg-background/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground/80" dir="ltr">
          {APP_VERSION}
        </span>
      </div>
    </div>
  );
}

/**
 * السايدبار الثابت — يمين الشاشة (بداية الاتجاه RTL) على سطح المكتب،
 * ودرج منزلق قابل للفتح والإغلاق على الهاتف.
 */
export function AppSidebar({
  variant,
  open = false,
  onClose,
}: {
  variant: "desktop" | "mobile";
  open?: boolean;
  onClose?: () => void;
}) {
  const mobile = variant === "mobile";

  // قفل تمرير الصفحة أثناء فتح درج الجوال
  useEffect(() => {
    if (!mobile) return;
    if (open) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [mobile, open]);

  // إغلاق الدرج بمفتاح Escape
  useEffect(() => {
    if (!mobile || !open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobile, open, onClose]);

  if (mobile) {
    return (
      <>
        {/* الطبقة المعتمة خلف الدرج */}
        <div
          aria-hidden={!open}
          onClick={onClose}
          className={cn(
            "fixed inset-0 z-[60] bg-black/65 backdrop-blur-sm transition-opacity duration-300 lg:hidden",
            open ? "opacity-100" : "pointer-events-none opacity-0"
          )}
        />
        <aside
          id="mobile-sidebar"
          aria-label="قائمة التنقل الجانبية"
          aria-hidden={!open}
          inert={!open}
          className={cn(
            "fixed inset-y-0 right-0 z-[70] flex w-72 max-w-[86vw] flex-col border-l border-primary/15 bg-[#0c0f16] shadow-[-24px_0_70px_-30px_rgb(0_0_0/80%)] transition-transform duration-300 ease-out lg:hidden",
            open ? "translate-x-0" : "translate-x-full"
          )}
        >
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-border/60 px-5">
            <Brand onNavigate={onClose} />
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق القائمة"
              className="flex size-9 items-center justify-center rounded-lg border border-border bg-card/70 text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4.5" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <nav className="custom-scrollbar flex-1 overflow-y-auto px-3 py-4">
            <NavLinks onNavigate={onClose} />
          </nav>
          <StatusFooter />
        </aside>
      </>
    );
  }

  return (
    <aside
      id="desktop-sidebar"
      aria-label="قائمة التنقل الجانبية"
      className="fixed inset-y-0 right-0 z-40 hidden w-72 flex-col border-l border-primary/12 bg-[#0c0f16]/92 backdrop-blur-xl lg:flex"
    >
      {/* توهج ذهبي علوي هادئ */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-primary/8 to-transparent"
      />
      <div className="relative flex h-16 shrink-0 items-center border-b border-border/60 px-5">
        <Brand />
      </div>
      <nav className="custom-scrollbar relative flex-1 overflow-y-auto px-3 py-4">
        <NavLinks />
      </nav>
      <div className="relative">
        <StatusFooter />
      </div>
    </aside>
  );
}

export { APP_VERSION };
