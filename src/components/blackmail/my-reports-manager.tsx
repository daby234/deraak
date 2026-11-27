"use client";

/**
 * إدارة / حذف بلاغاتي — مشترك بين مركز الابتزاز (نطاق secret) والبلاغات
 * المجتمعية (نطاق public). القاعدة: التخزين المحلي راحة فقط وليس إثبات
 * ملكية — الخادم يتحقق من رمز الحذف في كل عملية، والحذف الذاتي مسدود
 * نهائياً بعد بداية المعالجة الرسمية من الجهة المختصة (قرار الخادم حصراً).
 */
import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Ban,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  clearStoredCreds,
  listStoredCreds,
  removeStoredCred,
  type StoredReportCred,
} from "@/lib/blackmail/my-reports";

export type ManageScope = "blackmail" | "public";

interface CheckResult {
  kind: ManageScope;
  reference: string;
  category: string;
  platform: string | null;
  status: string;
  createdAt: string;
  deletable: boolean;
  authorityProcessingStartedAt: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  received: "تم الاستلام",
  review: "قيد المراجعة الداخلية",
  action: "إجراء جارٍ",
  resolved: "تم الحل",
  pending: "بانتظار المراجعة",
  confirmed: "مراجَع ومؤكد",
  rejected: "مرفوض",
};

const ENDPOINT: Record<ManageScope, string> = {
  blackmail: "/api/blackmail/manage",
  public: "/api/reports/manage",
};

export function MyReportsManager({ scope }: { scope: ManageScope }) {
  const isBlackmail = scope === "blackmail";
  const [locals, setLocals] = useState<StoredReportCred[]>([]);
  const [refInput, setRefInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [checking, setChecking] = useState(false);
  const [detail, setDetail] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDone, setDeleteDone] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);

  const refreshLocals = useCallback(() => {
    setLocals(listStoredCreds().filter((e) => e.type === scope));
  }, [scope]);

  useEffect(() => {
    const t = window.setTimeout(refreshLocals, 0);
    // تحديث فوري عند إضافة بلاغ جديد من أي نموذج — اللوحات تبقى مركّبة دائماً
    window.addEventListener("deraak:my-reports-add", refreshLocals);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("deraak:my-reports-add", refreshLocals);
    };
  }, [refreshLocals]);

  const [detailOrigin, setDetailOrigin] = useState<StoredReportCred | null>(null);
  // رمز الحذف للجلسة الجارية — في الذاكرة فقط، لا يُكتب في أي تخزين دائم ولا يُعرض
  const [activePin, setActivePin] = useState("");

  /** تحقق ببيانات اعتماد — من الجهاز نفسه أو إدخال يدوي عبر الأجهزة */
  async function checkCreds(reference: string, pin: string, origin: StoredReportCred | null) {
    setChecking(true);
    setError(null);
    setDeleteDone(null);
    try {
      const res = await fetch(ENDPOINT[scope], {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, pin, action: "check" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.reference) {
        setError(json?.error ?? "تعذر التحقق الآن — أعد المحاولة");
        setDetail(null);
        setDetailOrigin(null);
        setActivePin("");
        return;
      }
      setDetail(json as CheckResult);
      setDetailOrigin(origin);
      setActivePin(pin.toUpperCase()); // يبقى في الذاكرة للعملية التالية فقط
      setRefInput("");
      setPinInput("");
    } catch {
      setError("انقطع الاتصال — تحقق من الشبكة وأعد المحاولة");
    } finally {
      setChecking(false);
    }
  }

  function openConfirm() {
    setConfirmOpen(true);
  }

  async function executeDelete() {
    if (!detail || !activePin) return;
    setDeleting(true);
    try {
      const res = await fetch(ENDPOINT[scope], {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: detail.reference, pin: activePin, action: "delete" }),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 423 || json?.locked) {
        setDetail(null);
        setError(json?.error ?? LOCKED_TEXT);
        return;
      }
      if (!res.ok || !json?.deleted) {
        setError(json?.error ?? "تعذر الحذف الآن — أعد المحاولة");
        setDetail(null);
        return;
      }
      // مسح بيانات الاعتماد المحلية بعد نجاح مؤكد فقط — والبقية تبقى كما هي
      if (detailOrigin) removeStoredCred(detailOrigin.reference, scope);
      refreshLocals();
      setDeleteDone(detail.reference);
      setDetail(null);
      setDetailOrigin(null);
      setActivePin("");
      toast.success("حُذف البلاغ نهائياً من المنصة");
    } catch {
      setError("انقطع الاتصال أثناء الحذف — قد يكون البلاغ ما زال قائماً، تحقق قبل إعادة المحاولة");
    } finally {
      setDeleting(false);
      setConfirmOpen(false);
    }
  }

  const LOCKED_TEXT =
    "بدأت الجهة المختصة معالجة هذا البلاغ. لا يمكن حذفه ذاتياً. لطلب الحذف، تواصل مع الجهة المختصة.";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.3 }}
      className="rounded-xl border border-red-500/30 bg-card p-4 sm:p-5"
      aria-labelledby={`manage-title-${scope}`}
    >
      <h3
        id={`manage-title-${scope}`}
        className="flex items-center gap-2 text-base font-extrabold text-foreground"
      >
        <span className="flex size-9 items-center justify-center rounded-xl bg-red-500/10 ring-1 ring-red-500/35">
          <ShieldAlert className="size-4.5 text-red-300" aria-hidden />
        </span>
        إدارة / حذف بلاغاتي
        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
          {isBlackmail ? "بلاغات الابتزاز السرية" : "البلاغات المجتمعية"}
        </span>
      </h3>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        احذف بلاغك ذاتياً بمرجعه ورمز الحذف السري — متاحاً فقط{" "}
        <span className="font-bold text-foreground">قبل أن تبدأ الجهة المختصة معالجته رسمياً</span>.
        بعد بدء المعالجة يُغلق الحذف الذاتي نهائياً ولا يمكن لأي مسؤول هنا فتحه.
      </p>

      {deleteDone && (
        <div role="status" className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-3 text-xs font-bold leading-relaxed text-emerald-300">
          حُذف البلاغ {deleteDone} نهائياً من هذه المنصة بكل سجلاته المرتبطة. لا يوجد ضمان لمسح النسخ
          الاحتياطية السابقة أو أي نسخة شاركها آخرون قبل الحذف.
        </div>
      )}

      {error && (
        <div role="alert" className="mt-3 flex items-start justify-between gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-3 text-xs font-bold leading-relaxed text-red-300">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="إغلاق التنبيه" className="shrink-0 rounded p-0.5 hover:bg-red-500/15">
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      )}

      {/* إدارة عبر الأجهزة — إدخال يدوي */}
      <div className="mt-4 rounded-lg border border-border bg-background/40 p-3.5">
        <p className="flex items-center gap-1.5 text-xs font-extrabold text-foreground">
          <KeyRound className="size-3.5 text-primary" aria-hidden />
          إدارة من أي جهاز — المرجع + رمز الحذف
        </p>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <Label htmlFor={`mg-ref-${scope}`} className="sr-only">الرقم المرجعي</Label>
            <Input
              id={`mg-ref-${scope}`}
              value={refInput}
              onChange={(e) => setRefInput(e.target.value.toUpperCase())}
              placeholder={isBlackmail ? "AB-4F7K2Q" : "PB-4F7K2Q"}
              dir="ltr"
              className="h-10 bg-background/60 font-mono text-sm"
              maxLength={9}
            />
          </div>
          <div>
            <Label htmlFor={`mg-pin-${scope}`} className="sr-only">رمز الحذف السري</Label>
            <Input
              id={`mg-pin-${scope}`}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.toUpperCase())}
              placeholder="رمز الحذف (6 أحرف)"
              dir="ltr"
              className="h-10 bg-background/60 font-mono text-sm"
              maxLength={6}
              type="password"
              autoComplete="off"
            />
          </div>
          <Button
            type="button"
            onClick={() => checkCreds(refInput.trim(), pinInput.trim(), null)}
            disabled={checking || !refInput.trim() || !pinInput.trim()}
            className="h-10 gap-1.5 font-extrabold"
          >
            {checking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            تحقق وإدارة
          </Button>
        </div>
      </div>

      {/* بلاغات هذا الجهاز */}
      <div className="mt-4 rounded-lg border border-border bg-background/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-extrabold text-foreground">
            بلاغاتي المحفوظة على هذا الجهاز ({locals.length})
          </p>
          {locals.length > 0 && (
            <button
              type="button"
              onClick={() => setClearOpen(true)}
              className="text-[11px] font-bold text-muted-foreground underline-offset-2 hover:text-red-300 hover:underline"
            >
              مسح كل بياناتي المحفوظة محلياً
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-amber-300/90">
          <AlertTriangle className="me-1 inline size-3" aria-hidden />
          تحذير الأجهزة المشتركة: هذه القائمة تُخزَّن في متصفح هذا الجهاز — أي شخص يصل إلى
          المتصفح نفسه قد يستطيع إدارة هذه البلاغات. احذف القائمة بعد الانتهاء على جهاز ليس لك.
        </p>
        {locals.length === 0 ? (
          <p className="mt-2.5 text-[11px] text-muted-foreground">
            لا بلاغات محفوظة محلياً في هذا النطاق — تُضاف تلقائياً عند تقديم بلاغ جديد بنجاح.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-2">
            {locals.map((e) => (
              <li key={e.reference} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-extrabold text-foreground" dir="ltr">{e.reference}</p>
                  <p className="text-[10px] text-muted-foreground">
                    قُدّم {new Date(e.createdAt).toLocaleDateString("ar-EG")}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1 text-[11px]"
                    disabled={checking}
                    onClick={() => checkCreds(e.reference, e.pin, e)}
                  >
                    <Eye className="size-3.5" aria-hidden />
                    عرض الحالة
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      removeStoredCred(e.reference, scope);
                      refreshLocals();
                      toast.message("أُزيلت بيانات هذا البلاغ من هذا الجهاز", {
                        description: "البلاغ نفسه لم يُحذف من المنصة — احتفظ برمز الحذف يدوياً إن أردت إدارته لاحقاً.",
                      });
                    }}
                    className="rounded-md border border-border px-2.5 text-[11px] font-bold text-muted-foreground hover:text-red-300"
                    aria-label={`إزالة ${e.reference} من التخزين المحلي فقط`}
                  >
                    إزالة محلياً
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* تفاصيل البلاغ بعد التحقق */}
      {detail && (
        <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
                <span className="font-mono text-xs text-primary" dir="ltr">{detail.reference}</span>
                {detail.category}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {detail.platform ?? "—"} • الحالة: {STATUS_LABELS[detail.status] ?? detail.status} •{" "}
                {new Date(detail.createdAt).toLocaleDateString("ar-EG")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setDetail(null); setDetailOrigin(null); setActivePin(""); }}
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground"
              aria-label="إغلاق التفاصيل"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>

          {detail.deletable ? (
            <div className="mt-3">
              <Button
                type="button"
                onClick={() => openConfirm()}
                className="w-full gap-2 border border-red-500/50 bg-red-500/15 font-extrabold text-red-300 hover:bg-red-500/25"
                variant="outline"
              >
                <Trash2 className="size-4" aria-hidden />
                حذف البلاغ نهائياً
              </Button>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                الحذف نهائي وغير قابل للتراجع — يُحذف البلاغ وسجلاته المرتبطة في هذه المنصة فوراً.
              </p>
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-amber-400/40 bg-amber-400/8 p-3.5" role="alert">
              <p className="flex items-start gap-2 text-xs font-extrabold leading-relaxed text-amber-200">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
                بدأت الجهة المختصة معالجة هذا البلاغ. لا يمكن حذفه ذاتياً. لطلب الحذف، تواصل مع الجهة المختصة.
              </p>
              <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                <Ban className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                قناة التواصل الموثقة مع الجهة المختصة: غير متوفرة بعد — ستنشر هنا بعد تفعيل
                التعاون الرسمي وتوثيق بروتوكول الاتصال. لا توجد قناة رسمية حالياً ولا ننصح
                بالتواصل عبر وسائل غير موثقة.
              </p>
            </div>
          )}
        </div>
      )}

      {/* تأكيد الحذف النهائي */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="max-w-md border-red-500/40">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-300">حذف البلاغ نهائياً — لا تراجع بعده</AlertDialogTitle>
            <AlertDialogDescription className="leading-relaxed">
              سيُحذف البلاغ <span className="font-mono font-bold" dir="ltr">{detail?.reference}</span> بكل
              سجلاته المرتبطة من هذه المنصة نهائياً. لن تستطيع استعادته ولا تتبعه بعد ذلك، ولن
              يستطيع فريق المراجعة قراءته. إن بدأت الجهة المختصة معالجته لاحقاً فلن يكون موجوداً.
              <span className="mt-2 block font-bold text-amber-300">
                إن لم تكن متأكداً تماماً فلا تحذف — الحذف الذاتي لا يعود بعد بدء المعالجة الرسمية.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>تراجع</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                executeDelete();
              }}
              disabled={deleting}
              className="bg-red-600 font-extrabold text-white hover:bg-red-600/90"
            >
              {deleting ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  جارٍ الحذف…
                </>
              ) : (
                "نعم — احذف نهائياً"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* تأكيد المسح المحلي الدفعي */}
      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>مسح بيانات بلاغاتي من هذا الجهاز؟</AlertDialogTitle>
            <AlertDialogDescription className="leading-relaxed">
              ستُزال كل بيانات الاعتماد المحفوظة محلياً في هذا النطاق ({locals.length} عنصر).
              البلاغات نفسها تبقى في المنصة — لكن إن فقدت رموز الحذف فلن تستطيع إدارتها من هذا
              الجهاز إلا بإدخالها يدوياً.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                clearStoredCreds(scope);
                refreshLocals();
                toast.success("أُمسحت بيانات الاعتماد المحفوظة محلياً");
              }}
              className="bg-red-600 font-extrabold text-white hover:bg-red-600/90"
            >
              مسح من هذا الجهاز
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  );
}
