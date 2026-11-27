"use client";

/**
 * الشريط العلوي — GHOST PROTOCOL: شعار DERAAK_ بعنوان GHOST / PROTOCOL،
 * زر إشعارات مرتبط بالنظام الحالي فعلياً (حالة الاتصال، إصدار النص المعروض
 * مقابل إصدار الخادم من /api/version، وتحديث PWA عند توفره)، وتفاصيل HUD
 * حية (الإصدار، الاتصال، ساعة UTC). ثم حقل الفحص الفوري كما هو وظيفياً.
 *
 * منذ v3.3.6: حقل البحث فحص صرف — أُزيل بروتوكول كلمات الفتح المخفية من
 * العميل نهائياً. رؤية اللوحات الإشرافية مشتقة من الخادم (/api/me/role)
 * ولا شيء هنا يمنح صلاحية. بوابة المالك (خمس نقرات على الشعار) كما هي.
 */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bell, BellRing, ScanSearch } from "lucide-react";
import { CyberShieldLogo } from "@/components/shield-logo";
import { OwnerModal } from "@/components/owner/owner-modal";
import { useOwnerGesture } from "@/components/owner/use-owner-gesture";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useShell } from "./shell-context";
import { useOnline } from "./use-online";
import { APP_VERSION } from "./nav-config";

/** كشف نوع الإدخال: رابط / رقم هاتف / نص رسالة */
function detectKind(raw: string): "url" | "phone" | "message" {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v) || (/^[\w-]+(\.[\w-]+)+/.test(v) && !v.includes(" "))) return "url";
  const digits = v.replace(/\D/g, "");
  if (/^[+]?[\d\s()-]{7,}$/.test(v) && digits.length >= 7 && digits.length <= 15) return "phone";
  return "message";
}

/** ساعة HUD حية — UTC بصيغة رقمية ثابتة العرض */
function useUtcClock(): string {
  const [now, setNow] = useState("--:--:--");
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNow(
        [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
          .map((n) => String(n).padStart(2, "0"))
          .join(":")
      );
    };
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export function AppHeader() {
  const { navigate } = useShell();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // بوابة المالك v3.3.9 — خمس نقرات متتالية على الشعار (ضمن 4 ثوانٍ) تفتح
  // نافذة إدخال كلمة المرور؛ سلوك النقرة العادي (العودة للرئيسية) كما هو
  // بلا أي تداخل، ولا أي تلميح بالإيماءة في الواجهة العامة.
  const { open: ownerGateOpen, handleLogoTap, close: closeOwnerGate } = useOwnerGesture();
  // v3.6.1 — ارتفاع الشريط الثابت الفعلي يُقاس لا يُفترض: التفاف النص وتغير
  // عرض الشاشة يرفعانه فوق 6rem فينغطي عنوان الوجهة. كل قسم يُمرَّر الآن بـ
  // scroll-margin-top = الارتفاع الحقيقي + فراغ 12px (متغير --deraak-scroll-mt).
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty("--deraak-scroll-mt", `${Math.round(el.offsetHeight + 12)}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // بيانات الإشعارات — كلها من النظام الحالي: الاتصال من المتصفح، والإصدار
  // الحي من /api/version (نفس مصدر مراقب التحديث) مع مقارنة النسخة المعروضة.
  const online = useOnline();
  const utc = useUtcClock();
  const [notifOpen, setNotifOpen] = useState(false);
  const [liveVersion, setLiveVersion] = useState<string | null>(null);
  const [serverReachable, setServerReachable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!notifOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        const data = (await res.json()) as { version?: string };
        if (cancelled) return;
        setLiveVersion(data.version ?? null);
        setServerReachable(res.ok);
      } catch {
        if (!cancelled) setServerReachable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [notifOpen]);
  const updateAvailable =
    liveVersion !== null && liveVersion !== APP_VERSION.replace(/^v/, "");

  /** الإدخال الفوري: فحص حسب نوع النص — لا مسارات فتح مخفية في العميل */
  function handleScan(e: FormEvent) {
    e.preventDefault();
    const v = query.trim();
    if (!v) return;

    const kind = detectKind(v);
    window.dispatchEvent(
      new CustomEvent("deraak:scan-prefill", { detail: { kind, value: v } })
    );
    setQuery("");
    navigate("check");
  }

  return (
    <header ref={headerRef} className="glass sticky top-0 z-30 border-b border-border shadow-[0_12px_40px_-24px_rgb(0_0_0/70%)]">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pb-3.5 pt-3.5 sm:px-6">
        {/* الصف العلوي: الشعار + العنوان — زر الإشعارات في الطرف */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              handleLogoTap();
              navigate("dashboard");
            }}
            aria-label="DERAAK — العودة إلى الرئيسية"
            className="group flex min-w-0 items-center gap-2.5"
          >
            <span className="relative flex size-12 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/6 shadow-[0_0_26px_-8px_rgb(244_247_255/45%)] transition-all duration-300 group-hover:border-white/50 group-hover:shadow-[0_0_30px_-8px_rgb(244_247_255/60%)]">
              <CyberShieldLogo className="size-8" />
            </span>
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <span className="gold-text font-mono text-xl font-black leading-none tracking-wide" dir="ltr">
                DERAAK_
              </span>
              <span className="text-[9px] font-bold uppercase tracking-[0.3em] text-muted-foreground" dir="ltr">
                GHOST / PROTOCOL
              </span>
            </span>
          </button>

          {/* زر الإشعارات — مرتبط بالنظام الحالي: الاتصال + الإصدار + التحديث */}
          <button
            type="button"
            onClick={() => setNotifOpen(true)}
            aria-label={`إشعارات النظام — الاتصال ${online ? "متاح" : "مقطوع"}، الإصدار ${APP_VERSION}`}
            className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card/70 text-secondary-foreground transition-all duration-300 hover:border-white/40 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            {updateAvailable ? <BellRing className="size-5 text-white" aria-hidden /> : <Bell className="size-5" aria-hidden />}
            {updateAvailable && (
              <span className="absolute end-2 top-2 size-2 rounded-full bg-red-400 ghost-dot" aria-hidden />
            )}
          </button>
        </div>

        {/* شريط HUD دقيق — كل قيمته حية من النظام */}
        <div className="flex items-center justify-between gap-2 font-mono text-[10px] tracking-wider text-muted-foreground" dir="ltr" aria-hidden>
          <span className="flex items-center gap-1.5">
            <span className={`inline-block size-1.5 rounded-full ${online ? "bg-emerald-400 ghost-dot" : "bg-red-400"}`} />
            {online ? "ONLINE" : "OFFLINE"}
          </span>
          <span>{APP_VERSION}</span>
          <span>{utc} UTC</span>
        </div>

        {/* حقل الفحص الفوري — صندوق بإطار كحلي وتركيز أبيض */}
        <form onSubmit={handleScan} className="w-full" role="search">
          <div className="group relative">
            <ScanSearch
              aria-hidden
              className="pointer-events-none absolute start-4 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-foreground"
            />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              dir="auto"
              enterKeyHint="search"
              aria-label="بحث وفحص فوري — رابط أو رقم هاتف أو نص رسالة"
              placeholder="الصق الرابط، الرقم، أو النص هنا للفحص الفوري"
              className="h-12 w-full rounded-xl border border-border bg-card/70 pe-4 ps-11 font-mono text-sm text-foreground placeholder:font-sans placeholder:text-[13px] placeholder:text-muted-foreground/60 sm:placeholder:text-sm transition-all duration-300 hover:border-white/30 focus:border-white/60 focus:bg-card focus:outline-none focus:ring-2 focus:ring-white/20"
            />
          </div>
        </form>
        <OwnerModal open={ownerGateOpen} onClose={closeOwnerGate} />
      </div>

      {/* لوحة الإشعارات — بيانات النظام الحقيقية فقط، بلا أخبار ملفقة */}
      <Dialog open={notifOpen} onOpenChange={setNotifOpen}>
        <DialogContent className="max-w-sm rounded-2xl border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-start text-base font-black text-foreground">
              إشعارات النظام
            </DialogTitle>
            <DialogDescription className="text-start text-xs leading-relaxed">
              حالة النظام الفعلية الآن — تنبيهات الأمان تظهر لك كإشعارات عائمة داخل التطبيق عند حدوثها.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-2.5 text-start">
            <li className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2.5">
              <span className="text-xs font-bold text-muted-foreground">اتصال الإنترنت</span>
              <span className={`flex items-center gap-1.5 font-mono text-xs font-black ${online ? "text-emerald-400" : "text-red-400"}`}>
                <span className={`size-1.5 rounded-full ${online ? "bg-emerald-400 ghost-dot" : "bg-red-400"}`} aria-hidden />
                {online ? "متصل" : "مقطوع"}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2.5">
              <span className="text-xs font-bold text-muted-foreground">خادم المنصة</span>
              <span className={`font-mono text-xs font-black ${serverReachable ? "text-emerald-400" : serverReachable === false ? "text-red-400" : "text-muted-foreground"}`}>
                {serverReachable === null ? "يُفحص…" : serverReachable ? "مستجيب" : "لا استجابة"}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2.5">
              <span className="text-xs font-bold text-muted-foreground">إصدار الواجهة المعروضة</span>
              <span className="font-mono text-xs font-black text-foreground" dir="ltr">{APP_VERSION}</span>
            </li>
            <li className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2.5">
              <span className="text-xs font-bold text-muted-foreground">إصدار الخادم الحي</span>
              <span className="font-mono text-xs font-black text-foreground" dir="ltr">
                {liveVersion ? `v${liveVersion}` : "—"}
              </span>
            </li>
          </ul>
          {updateAvailable && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-gold w-full rounded-xl py-3 text-sm font-extrabold"
            >
              تحديث الآن إلى v{liveVersion}
            </button>
          )}
        </DialogContent>
      </Dialog>
    </header>
  );
}
