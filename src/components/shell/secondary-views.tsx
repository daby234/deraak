"use client";

/**
 * المشاهد الأساسية المضافة في التحول — ثلاثة مكونات:
 *  1) TrackSection: متابعة بلاغك المستقلة — تقرأ ما يُحفظ من نجاح بلاغ المساعد
 *     وتعرض لافتة مرجع/رمز مرة واحدة فوق واجهة التتبع الحالية (بدون تعديلها).
 *  2) VaultSection: خزانة الأدلة كعنصر تنقل أساسي — نفس المكون الموجود.
 *  3) ToolsLanding: أرضية «أدوات الحماية» — شبكة توجيه للأدوات الثانوية
 *     والمسار الكلاسيكي، كل الأدوات تبقى مركّبة ومتاحة بروابطها القديمة.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ChevronLeft,
  ClipboardList,
  Copy,
  FolderLock,
  LifeBuoy,
  Wrench,
} from "lucide-react";
import { BlackmailTrack } from "@/components/blackmail/blackmail-track";
import { BlackmailVault } from "@/components/blackmail/blackmail-vault";
import { useShell } from "@/components/shell/shell-context";
import { itemsByGroup, NAV_GROUPS } from "@/components/shell/nav-config";

const TRACK_PREFILL_KEY = "deraak:track-prefill";

interface TrackPrefill {
  reference: string;
  accessCode: string;
}

export function TrackSection() {
  const [prefill, setPrefill] = useState<TrackPrefill | null>(null);

  // قراءة ما حفظه نجاح بلاغ المساعد — عند التحميل وعند بث حدث النجاح
  // (المشاهد كلها مركّبة دائماً فتُقرأ عند الحدث لا عند العرض فقط)
  useEffect(() => {
    const read = () => {
      try {
        const raw = window.sessionStorage.getItem(TRACK_PREFILL_KEY);
        if (raw) {
          setPrefill(JSON.parse(raw) as TrackPrefill);
          window.sessionStorage.removeItem(TRACK_PREFILL_KEY);
        }
      } catch {
        /* تجاهل */
      }
    };
    const t = window.setTimeout(read, 0);
    window.addEventListener("deraak:track-prefill", read);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("deraak:track-prefill", read);
    };
  }, []);

  return (
    <section id="track" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="track-title">
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
          <ClipboardList className="size-7 text-primary" aria-hidden />
        </span>
        <div>
          <h2 id="track-title" className="text-xl font-black text-foreground sm:text-2xl">
            متابعة بلاغك
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            أدخل الرقم المرجعي ورمز التتبع الخاص بك لعرض حالة بلاغك ودفتر أحداثه
            ورسائل فريق المراجعة. لا يمكن الوصول لأي بلاغ بالمرجع وحده.
          </p>
        </div>
      </div>

      {prefill && (
        <div className="mb-5 rounded-2xl border border-emerald-500/40 bg-emerald-500/8 p-4">
          <p className="text-sm font-black text-emerald-300">بلاغك الجديد جاهز للمتابعة</p>
          <div className="mt-3 grid gap-2" dir="ltr">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-background/70 px-3 py-2.5">
              <div>
                <p className="text-[10px] font-bold text-muted-foreground">الرقم المرجعي</p>
                <p className="font-mono text-base font-black tracking-wider text-slate-300">{prefill.reference}</p>
              </div>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(prefill.reference).then(() => toast.success("تم النسخ"))}
                className="flex items-center gap-1 rounded-lg border border-primary/30 px-3 py-1.5 text-[11px] font-bold text-primary hover:bg-primary/10"
              >
                <Copy className="size-3.5" aria-hidden /> نسخ
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-background/70 px-3 py-2.5">
              <div>
                <p className="text-[10px] font-bold text-muted-foreground">رمز التتبع (يُحفظ عندك فقط)</p>
                <p className="font-mono text-base font-black tracking-wider text-slate-300">{prefill.accessCode}</p>
              </div>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(prefill.accessCode).then(() => toast.success("تم النسخ"))}
                className="flex items-center gap-1 rounded-lg border border-primary/30 px-3 py-1.5 text-[11px] font-bold text-primary hover:bg-primary/10"
              >
                <Copy className="size-3.5" aria-hidden /> نسخ
              </button>
            </div>
          </div>
        </div>
      )}

      <BlackmailTrack />
    </section>
  );
}

export function VaultSection() {
  return (
    <section id="vault" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="vault-title">
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
          <FolderLock className="size-7 text-primary" aria-hidden />
        </span>
        <div>
          <h2 id="vault-title" className="text-xl font-black text-foreground sm:text-2xl">
            خزانة الأدلة
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            لقطات الشاشة والحسابات والروابط والمستندات — محمية بمفتاح جهازك وحدك،
            لا تُشارك مع أي أحد تلقائياً، وأنت من يقرر ما يُرفق بأي بلاغ. لا تشترط
            الخزانة أي محتوى حساس — ما تحفظه أنت فقط هو ما يظهر.
          </p>
        </div>
      </div>
      <BlackmailVault />
    </section>
  );
}

export function ToolsLanding() {
  const { navigate } = useShell();

  return (
    <section id="tools" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="tools-title">
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
          <Wrench className="size-7 text-primary" aria-hidden />
        </span>
        <div>
          <h2 id="tools-title" className="text-xl font-black text-foreground sm:text-2xl">
            أدوات الحماية
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            كل أدوات الفحص والحماية المجتمعية في مكان واحد — متاحة للجميع وبلا تسجيل إضافي.
            للخدمة الأساسية (الابتزاز) استخدم «أحتاج مساعدة الآن» من الرئيسية.
          </p>
        </div>
      </div>

      <div className="space-y-5">
        {NAV_GROUPS.filter((g) => g !== "الأساسي").map((group) => {
          const items = itemsByGroup(group);
          if (!items.length) return null;
          return (
            <div key={group}>
              <p className="mb-2.5 flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-primary/60">
                <span aria-hidden className="gold-hairline w-6" />
                {group === "أدوات الحماية" ? "أدوات الفحص والمجتمع" : group}
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {items.map((item) => (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => navigate(item.view)}
                    aria-label={`${item.label} — ${item.description}`}
                    className="group flex items-center gap-3 rounded-2xl border border-primary/25 bg-card/50 p-4 text-start backdrop-blur transition-all duration-300 hover:border-primary/55 hover:bg-primary/8"
                  >
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/30 transition-colors duration-300 group-hover:bg-primary/18">
                      <item.icon className="size-5.5 text-primary" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-extrabold text-foreground">{item.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{item.description}</span>
                    </span>
                    <ChevronLeft className="size-4 shrink-0 text-primary/60" aria-hidden />
                  </button>
                ))}
                {/* المسار الكلاسيكي — إضافة ضمن أرضية الأدوات */}
                {group === "مسارات سابقة" && null}
              </div>
            </div>
          );
        })}

        {/* بطاقة المسار الكلاسيكي ضمن أدوات الحماية */}
        <button
          type="button"
          onClick={() => navigate("blackmail")}
          aria-label="مركز التقديم التقليدي — النموذج الكلاسيكي الكامل"
          className="group flex w-full items-center gap-3 rounded-2xl border border-border/60 bg-card/40 p-4 text-start backdrop-blur transition-all duration-300 hover:border-primary/45"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">
            <LifeBuoy className="size-5.5 text-muted-foreground" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-extrabold text-muted-foreground">مركز التقديم التقليدي</span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground/70">
              النموذج الكلاسيكي الكامل مع طلب المساندة والتوعية — للمسار الموصى به استخدم مساعد درعك
            </span>
          </span>
          <ChevronLeft className="size-4 shrink-0 text-muted-foreground/50" aria-hidden />
        </button>
      </div>
    </section>
  );
}
