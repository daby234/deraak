"use client";

/**
 * هيكل منصة درعك (CYBER GUARD) — المواصفات النهائية:
 * شريط علوي نظيف + محتوى عمودي واحد + شريط تنقل سفلي ثابت عائم.
 * لا سايدبار ولا درج جانبي ولا أعمدة متعددة — تنقل بإبهام واحد.
 *
 * ضمانات التوافق الكامل مع النسخ السابقة:
 * - كل الأقسام تبقى مركّبة في DOM دائماً (لا فقدان حالة ولا إعادة جلب).
 * - التنقل عبر الهاش كما كان تماماً: #check و#blackmail و#ai… تعمل من أي رابط قديم.
 * - حدث deraak:nav الداخلي (جسر CYBER AI → البلاغات) يُلتقى هنا ويُترجم لتبديل مشاة.
 *
 * الوحدات الإشرافية منذ v3.3.6 (إصلاح أمني): رؤية لوحتَي التوثيق (#admin)
 * وبلاغات الابتزاز (#abuse-admin) مشتقة من الخادم حصراً عبر /api/me/role —
 * دور صريح + تحقق بخطوتين مفعّل. أُزيلت كلمات الفتح العميلية وsessionStorage
 * نهائياً. أي محاولة وصول مقفلة تعود بهدوء إلى الرئيسية برسالة واحدة بلا تلميح.
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { NAV_ITEMS, viewFromHash, type ViewId } from "./nav-config";
import { ShellContext } from "./shell-context";
import { AppHeader } from "./app-header";
import { BottomNav } from "./bottom-nav";
import {
  getSupervisorAccess,
  refreshSupervisorAccess,
  subscribeUnlock,
  type SupervisorAccess,
} from "./hidden-unlock";
import { SiteFooter } from "@/components/site-footer";
import Link from "next/link";
import { AuthView } from "@/components/auth/auth-view";
import { useAuth } from "@/components/auth/auth-provider";

// No main application view mounts until a real session is confirmed.

/** مدخلات التنقل المعتمدة عبر حدث deraak:nav (من مكتبة الجسر) */
type BridgeSection = "blackmail" | "check" | "reports";

function isBridgeSection(v: unknown): v is BridgeSection {
  return v === "blackmail" || v === "check" || v === "reports";
}

export function AppShell({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const [activeView, setActiveView] = useState<ViewId>("dashboard");
  // الدور الخادمي — الذاكرة فقط (لا sessionStorage للصلاحيات منذ v3.3.6)
  const [access, setAccess] = useState<SupervisorAccess>(() => getSupervisorAccess());

  // جلب الدور من الخادم عند الإقلاع وعند كل عودة تركيز/تغيّر جلستي
  useEffect(() => {
    if (status !== "authed" || !user) return;
    void refreshSupervisorAccess();
    const unsubscribe = subscribeUnlock(() => setAccess(getSupervisorAccess()));
    const refresh = () => { void refreshSupervisorAccess(); };
    window.addEventListener("focus", refresh);
    return () => { unsubscribe(); window.removeEventListener("focus", refresh); };
  }, [status, user]);

  /**
   * بوابة الوحدات الإشرافية — تُطبَّق على كل مسار تنقل (هاش/برمجي/إقلاع عميق).
   * الرؤية من الخادم فقط: أي محاولة مقفلة تعود إلى الرئيسية برسالة واحدة
   * بلا تلميح، والإذن الحقيقي يُتحقق خادمياً في كل مسار بغضّ النظر عن الواجهة.
   */
  const gateView = useCallback(
    (view: ViewId): ViewId => {
      const item = NAV_ITEMS.find((n) => n.view === view);
      if (item?.hidden) {
        const unlocked =
          view === "admin" ? access.canAdmin : view === "abuse-admin" ? access.canAbuse : false;
        if (!unlocked) {
          // v3.3.7 — صاحب دور إشرافي بجلسة بلا ضمان عامل ثانٍ (دخول Google مثلاً)
          // يُوجَّه لتفعيل التحقق بخطوتين بدل رسالة إغلاق صامتة — لا حبس بلا طريق.
          toast.message("الوحدة الإشرافية تحتاج تحققاً بخطوتين", {
            description: access.needsTotpEnrollment
              ? "حسابك إشرافي لكن جلستها بلا تحقق بخطوتين مكتمل — فعّله من الإعدادات ← الأمان ثم أعد الدخول للوحة."
              : "هذه الوحدة مقفلة في هذا الإصدار.",
          });
          return "dashboard";
        }
      }
      return view;
    },
    [access]
  );

  /** تمرير سلس إلى عنصر المشاة بعد ظهوره (العنصر قد يكون hidden لحظة الطلب) */
  const scrollToView = useCallback((view: ViewId, behavior: ScrollBehavior = "smooth") => {
    if (view === "dashboard") {
      window.scrollTo({ top: 0, behavior });
      return;
    }
    const item = NAV_ITEMS.find((n) => n.view === view);
    const el = item ? document.getElementById(item.href.slice(1)) : null;
    if (el) {
      el.scrollIntoView({ behavior, block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior });
    }
  }, []);

  /** التمرير بعد إطارين — يضمن أن React أنهى إظهار المشاة الهدف */
  const scheduleScroll = useCallback(
    (view: ViewId, behavior: ScrollBehavior = "smooth") => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToView(view, behavior);
        });
      });
    },
    [scrollToView]
  );

  /**
   * التنقل البرمجي (الرئيسية/الشريط السفلي/الاختصارات): يحدّث الهاش —
   * وhashchange يتكفل بالباقي بمسار واحد موحّد.
   */
  const navigate = useCallback(
    (view: ViewId) => {
      const gated = gateView(view);
      const item = NAV_ITEMS.find((n) => n.view === gated);
      const href = item?.href ?? "#top";
      if (window.location.hash === href) {
        // نفس الهاش: hashchange لن يُطلق — نتعامل يدوياً
        setActiveView(gated);
        scheduleScroll(gated);
      } else {
        window.location.hash = href;
      }
    },
    [gateView, scheduleScroll]
  );

  // استقبال تغيّر الهاش (روابط قديمة، روابط داخلية، أزرار رجوع/تقدّم)
  useEffect(() => {
    function onHashChange() {
      const view = gateView(viewFromHash(window.location.hash));
      setActiveView(view);
      scheduleScroll(view);
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [gateView, scheduleScroll]);

  // الإقلاع: دعم الروابط العميقة مثل /#blackmail أو /#ai — عبر مهمة مؤجلة بعد الترطيب
  useEffect(() => {
    const t = setTimeout(() => {
      const initial = gateView(viewFromHash(window.location.hash));
      setActiveView(initial);
      if (initial !== "dashboard") {
        scheduleScroll(initial, "auto");
      }
    }, 0);
    return () => clearTimeout(t);
  }, [gateView, scheduleScroll]);

  // جسر التنقل الداخلي deraak:nav — من أدوات CYBER AI نحو الأقسام الأخرى
  useEffect(() => {
    function onBridgeNav(e: Event) {
      const detail = (e as CustomEvent<{ section?: string; tab?: string }>).detail;
      if (!isBridgeSection(detail?.section)) return;
      const view = detail.section as ViewId;
      const item = NAV_ITEMS.find((n) => n.view === view);
      if (item && window.location.hash !== item.href) {
        window.location.hash = item.href; // hashchange يبادر بالتبديل والتمرير
      } else {
        setActiveView(view);
        scheduleScroll(view);
      }
    }
    window.addEventListener("deraak:nav", onBridgeNav);
    return () => window.removeEventListener("deraak:nav", onBridgeNav);
  }, [scheduleScroll]);

  const ctxValue = { activeView, navigate };

  return (
    <ShellContext.Provider value={ctxValue}>
      {status === "loading" ? (
        <main className="flex min-h-screen items-center justify-center bg-background px-6" role="status" aria-live="polite">
          <p className="text-sm font-bold text-muted-foreground">جارٍ التحقق من تسجيل الدخول…</p>
        </main>
      ) : status !== "authed" || !user ? (
        <main className="d27-shell flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-12">
          <AuthView />
          <nav aria-label="معلومات المنصة" className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-sm text-muted-foreground">
            <Link href="/about" className="font-semibold hover:text-primary">عن درعك</Link>
            <Link href="/privacy" className="font-semibold hover:text-primary">سياسة الخصوصية</Link>
            <a href="mailto:alfkhmdaby@gmail.com" className="font-semibold hover:text-primary">تواصل معنا</a>
          </nav>
        </main>
      ) : (
      <div className="d27-shell">
        {/* عمود المحتوى الوحيد — عرض كامل بلا سايدبار ولا أعمدة */}
        <div className="flex min-h-screen flex-col">
          <AppHeader />
          {/* pb-40: مساحة أسفل الشريط السفلي الجديد (60px + الزر المرتفع + safe-area) بلا تداخل */}
          <main className="d27-main">{children}</main>
          <SiteFooter />
          {/* فاصل أسفل التذييل — يبقي نهاية الصفحة فوق الشريط السفلي الثابت عند أقصى تمرير */}
          <div aria-hidden className="d27-bottom-spacer" />
        </div>

        {/* شريط التنقل السفلي الثابت — دائم على كل المقاسات */}
        <BottomNav />
      </div>
      )}
    </ShellContext.Provider>
  );
}
