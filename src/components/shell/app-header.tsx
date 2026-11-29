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
import { Bell, BellRing, Menu, ScanSearch, Home, ClipboardList, Headset, Info, UserRound, ShieldAlert } from "lucide-react";
import { navigateToSection } from "@/lib/ai/handoff";
import { openPrimaryAssistant } from "./primary-assistant";
import { CyberShieldLogo } from "@/components/shield-logo";
import { useAuth } from "@/components/auth/auth-provider";
import type { ViewId } from "./nav-config";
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

export function AppHeader() {
  const { navigate, activeView } = useShell();
  const {status} = useAuth();
  const [aboutOpen,setAboutOpen]=useState(false);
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
    <header ref={headerRef} className="d27-header">
      <div className="d27-header-inner">
        <button type="button" className="d27-brand" onClick={()=>{handleLogoTap();navigate("dashboard")}} aria-label="درعك — الرئيسية"><CyberShieldLogo/><span className="d27-brand-word"><b>درعك</b><small>DERAAK</small></span></button>
        <nav className="d27-desktop-nav" aria-label="التنقل الرئيسي">
          {([{view:"dashboard",label:"الرئيسية",icon:Home},{view:"ai",label:"المساعد الذكي",icon:Headset},{view:"blackmail",label:"بلاغ ابتزاز",icon:ShieldAlert},{view:"track",label:"متابعة بلاغ",icon:ClipboardList}] as const).map(({view,label,icon:Icon})=><button key={view} type="button" className="d27-top-link" onClick={()=>view==="blackmail"?navigateToSection("blackmail","report"):view==="ai"?openPrimaryAssistant(navigate):navigate(view as ViewId)} aria-current={activeView===view?"page":undefined}><Icon aria-hidden/>{label}</button>)}
          <button type="button" className="d27-top-link" onClick={()=>setAboutOpen(true)}><Info aria-hidden/>عن درعك</button>
        </nav>
        <div className="d27-header-actions">
          <button type="button" className="d27-icon-button" onClick={()=>setNotifOpen(true)} aria-label="إشعارات النظام">{updateAvailable?<BellRing aria-hidden/>:<Bell aria-hidden/>}</button>
          <button type="button" className="d27-account" onClick={()=>navigate(status==="authed"?"settings":"auth")}><UserRound aria-hidden/>{status==="authed"?"حسابي":"دخول"}</button>
          <button type="button" className="d27-icon-button" aria-label="المزيد من الخدمات" aria-haspopup="dialog" onClick={()=>window.dispatchEvent(new Event("deraak:system-menu"))}><Menu aria-hidden/></button>
        </div>
      </div>
      {(["tools","check","advanced","social-verify","accounts","ai","stats","reports"] as ViewId[]).includes(activeView) && <div className="d27-header-search">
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
      </div>}
      <OwnerModal open={ownerGateOpen} onClose={closeOwnerGate} />
      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent><DialogHeader><DialogTitle>عن درعك</DialogTitle><DialogDescription>منصة مساندة وإرشاد رقمي</DialogDescription></DialogHeader><p className="text-sm leading-loose text-muted-foreground">درعك منصة لمساندة ضحايا الابتزاز والتهديد الإلكتروني، تساعدهم في الحصول على إرشاد، حفظ الأدلة، تجهيز البلاغ ومتابعته. وتوفر أدوات فحص مساندة. المنصة تجريبية وليست جهة طوارئ أو جهة إنفاذ قانون. لا تشارك كلمات المرور أو رموز التحقق.</p><button type="button" className="btn-gold rounded-xl py-3 font-bold" onClick={()=>{setAboutOpen(false);navigate("tips")}}>التوعية الرقمية</button></DialogContent>
      </Dialog>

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
