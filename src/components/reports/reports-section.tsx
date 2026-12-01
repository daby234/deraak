"use client";

import { useState, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import {
  AlertOctagon,
  BadgeCheck,
  ChevronDown,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Megaphone,
  MessageSquareText,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CATEGORIES, KIND_LABELS, VERDICT_META } from "@/lib/constants";
import type { ScanKind } from "@/lib/scanner";
import { addStoredCred } from "@/lib/blackmail/my-reports";
import { MyReportsManager } from "@/components/blackmail/my-reports-manager";
import { MessageAnalyzer } from "@/components/social/message-analyzer";

interface ReportItem {
  id: string;
  kind: string;
  value: string;
  category: string;
  description: string | null;
  severity: string;
  reporter: string;
  verified?: boolean;
  status?: string; // pending | confirmed | rejected
  reviewedAt?: string | null;
  createdAt: string;
}

const KIND_ICONS = { url: Link2, phone: Phone, message: MessageSquareText } as const;

/** هل نص البلاغ يحتوي روابط حسابات اجتماعية يمكن فحصها بمحرك أوسرة وورم؟ */
function hasSocialLinks(text: string): boolean {
  return /(?:instagram|tiktok|twitter|youtube)\.com|x\.com|youtu\.be/i.test(text);
}

export function ReportsSection() {
  const [kind, setKind] = useState<ScanKind>("url");
  const [value, setValue] = useState("");
  const [category, setCategory] = useState<string>("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [expandedAnalyzer, setExpandedAnalyzer] = useState<string | null>(null);
  const [showManage, setShowManage] = useState(false);
  // v3.6.1 — فتح بلاغ محدد من بطاقات الرئيسية: توسيع صفه بالمعرّف حتى مع تشابه
  // العناوين، وتصفية عوامل البحث كي يظهر الصف حتماً، وإبراز مؤقت ثم ينقى.
  const [expandedValue, setExpandedValue] = useState<string | null>(null);
  const [targetReportId, setTargetReportId] = useState<string | null>(null);
  // بيانات نجاح آخر بلاغ — تُعرض مرة واحدة في نافذة تأكيد مع زر نسخ
  const [successCred, setSuccessCred] = useState<{ reference: string; deletionPin: string } | null>(null);
  // ═══ v3.3.5 — بحث وتصفية الموجز العام ═══
  const [feedQuery, setFeedQuery] = useState("");
  const [feedKind, setFeedKind] = useState<"all" | ScanKind>("all");
  const [feedSev, setFeedSev] = useState<"all" | "dangerous" | "suspicious">("all");
  const queryClient = useQueryClient();

  // استقبال الرابط المحوّل من تقرير الفحص الشامل (زر «إبلاغ عن هذا الرابط»)
  useEffect(() => {
    const timer = setTimeout(() => {
    try {
      const raw = sessionStorage.getItem("deraak-report-prefill");
      if (!raw) return;
      sessionStorage.removeItem("deraak-report-prefill");
      const prefill = JSON.parse(raw) as { kind?: ScanKind; value?: string };
      if (prefill.kind && ["url", "phone", "message"].includes(prefill.kind)) setKind(prefill.kind);
      if (prefill.value) {
        setValue(prefill.value);
        toast.info("الرابط منقول لنموذج البلاغ — أكمل التفاصيل وأرسل");
      }
    } catch {
      /* تجاهل */
    }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // فتح بلاغ بالمعرّف قادم من الرئيسية — توسيع + تمرير إليه + إبراز مؤقت
  useEffect(() => {
    function onReportOpen(e: Event) {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setFeedQuery("");
      setFeedKind("all");
      setFeedSev("all");
      setTargetReportId(id);
      setExpandedValue(id);
      const jump = (delay: number) =>
        window.setTimeout(() => {
          document
            .querySelector(`[data-report-row="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, delay);
      jump(160);
      jump(600);
      window.setTimeout(() => {
        const cached = queryClient.getQueryData<{ reports: Array<{ id: string }> }>(["reports"]);
        if (!cached?.reports?.some((r) => r.id === id)) {
          toast.info("هذا البلاغ لم يعد ضمن آخر 25 بلاغاً المعروضة — استخدم البحث داخل القسم");
        }
        window.setTimeout(() => setTargetReportId((cur) => (cur === id ? null : cur)), 6000);
      }, 1000);
    }
    window.addEventListener("deraak:report-open", onReportOpen);
    return () => window.removeEventListener("deraak:report-open", onReportOpen);
  }, [queryClient]);

  // فتح بطاقة «إدارة / حذف بلاغاتي» تلقائياً عند الطلب من لوحة «بلاغاتي» السفلية
  useEffect(() => {
    function onOpenManage() {
      setShowManage(true);
    }
    window.addEventListener("deraak:reports-manage-open", onOpenManage);
    return () => window.removeEventListener("deraak:reports-manage-open", onOpenManage);
  }, []);

  const { data, isLoading, isError, refetch } = useQuery<{ reports: ReportItem[]; total: number }>({
    queryKey: ["reports"],
    queryFn: async () => {
      const res = await fetch("/api/reports?limit=25");
      if (!res.ok) throw new Error("تعذر جلب البلاغات");
      return res.json();
    },
  });

  // تصفية الموجز: بحث نصي (رقم/رابط/وصف/فئة) + نوع الفحص + مستوى الخطورة
  const feedItems = useMemo(() => {
    const q = feedQuery.trim().toLowerCase();
    return (data?.reports ?? []).filter((r) => {
      if (feedKind !== "all" && r.kind !== feedKind) return false;
      if (feedSev === "dangerous" && r.severity !== "dangerous") return false;
      if (feedSev === "suspicious" && r.severity === "dangerous") return false;
      if (q) {
        const hay = `${r.value} ${r.description ?? ""} ${r.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, feedQuery, feedKind, feedSev]);

  async function submitReport(e: React.FormEvent) {
    e.preventDefault();
    if (value.trim().length < 3 || !category) {
      toast.error("أكمل نوع البلاغ والقيمة أولاً");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, value, category, description: description || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "تعذر إرسال البلاغ");
      // بيانات الحذف الذاتي — تُعرض مرة واحدة وتُحفظ على هذا الجهاز (الخادم يتحقق دائماً)
      if (data.reference && data.deletionPin) {
        addStoredCred({ type: "public", reference: data.reference, pin: data.deletionPin, createdAt: new Date().toISOString() });
        setSuccessCred({ reference: data.reference, deletionPin: data.deletionPin });
      }
      toast.success("شكراً لك! 🛡️ بلاغك محفوظ الآن وسيحمي من يقع في نفس الفخ");
      setValue("");
      setCategory("");
      setDescription("");
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر إرسال البلاغ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="reports" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/12 shadow-[0_0_30px_-10px] shadow-primary/50 ring-1 ring-primary/30">
          <Megaphone className="size-6 text-primary" aria-hidden />
        </span>
        <h2 className="text-2xl font-extrabold text-foreground sm:text-3xl">البلاغات المجتمعية</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          كل بلاغ تضيفه ينذّر الآلاف قبل أن يقعوا في الفخ — هذه دروعنا المجتمعية
        </p>
      </div>

      {/* تخطيط عمودي واحد: إدارة بلاغاتي ثم نموذج الإبلاغ ثم قائمة البلاغات */}
      <div className="space-y-8">
        {/* إدارة / حذف بلاغاتي — قابلة للطي */}
        <div className="rounded-xl border border-border bg-card">
          <button
            type="button"
            onClick={() => setShowManage((v) => !v)}
            aria-expanded={showManage}
            className="flex w-full items-center justify-between gap-3 p-4 text-start"
          >
            <span className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-red-500/10 ring-1 ring-red-500/35">
                <ShieldAlert className="size-4.5 text-red-300" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-extrabold text-foreground">إدارة / حذف بلاغاتي</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  احذف بلاغاً مجتمعياً قدمته بمرجعه ورمز الحذف — قبل بدء المعالجة الرسمية من الجهة المختصة
                </span>
              </span>
            </span>
            <ChevronDown className={`size-4.5 shrink-0 text-muted-foreground transition-transform ${showManage ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {showManage && (
            <div className="border-t border-border p-4 sm:p-5">
              <MyReportsManager scope="public" />
            </div>
          )}
        </div>

        {/* نموذج الإبلاغ */}
        <form
          onSubmit={submitReport}
          className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6"
        >
          <h3 className="flex items-center gap-2 text-base font-extrabold text-foreground">
            <Megaphone className="size-5 text-primary" aria-hidden />
            أضف بلاغك
          </h3>

          <div className="mt-4 space-y-4">
            <div>
              <Label className="text-xs font-bold text-muted-foreground">نوع البلاغ</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as ScanKind)}>
                <SelectTrigger className="mt-1.5 h-11 w-full bg-background/60">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="url">🔗 رابط أو صفحة</SelectItem>
                  <SelectItem value="phone">📱 رقم هاتف</SelectItem>
                  <SelectItem value="message">💬 نص رسالة</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="report-value" className="text-xs font-bold text-muted-foreground">
                الرابط / الرقم / نص الرسالة
              </Label>
              {kind === "message" ? (
                <Textarea
                  id="report-value"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  rows={3}
                  className="mt-1.5 resize-none bg-background/60 text-sm"
                  placeholder="الصق نص الرسالة النصّابة…"
                />
              ) : (
                <Input
                  id="report-value"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  dir={kind === "url" ? "ltr" : "auto"}
                  className="mt-1.5 h-11 bg-background/60 text-left text-sm"
                  placeholder={kind === "url" ? "http://example-scam.tk/login" : "+9665XXXXXXXX"}
                />
              )}
            </div>

            <div>
              <Label className="text-xs font-bold text-muted-foreground">نوع الاحتيال</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="mt-1.5 h-11 w-full bg-background/60">
                  <SelectValue placeholder="اختر النوع…" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="report-desc" className="text-xs font-bold text-muted-foreground">
                تفاصيل (اختياري)
              </Label>
              <Textarea
                id="report-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="mt-1.5 resize-none bg-background/60 text-sm"
                placeholder="ماذا حدث؟ ماذا طلبوا منك؟"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting || value.trim().length < 3 || !category}
              className="h-12 w-full bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
            >
              {submitting ? <Loader2 className="size-5 animate-spin" aria-hidden /> : (
                <>
                  <Send className="size-4" aria-hidden />
                  أرسل البلاغ
                </>
              )}
            </Button>
          </div>
        </form>

        {/* قائمة البلاغات */}
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-extrabold text-foreground">أحدث البلاغات</h3>
            {data && (
              <Badge variant="secondary" className="bg-primary/15 text-primary">
                {data.total} بلاغاً إجمالاً
              </Badge>
            )}
          </div>

          {/* بحث وتصفية — نص + نوع + خطورة */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Input
              value={feedQuery}
              onChange={(e) => setFeedQuery(e.target.value)}
              placeholder="ابحث: رقم أو رابط أو فئة"
              className="h-9 min-w-40 flex-1 text-sm"
              aria-label="بحث في البلاغات"
            />
            {([["all", "الكل"], ["url", "روابط"], ["phone", "أرقام"], ["message", "رسائل"]] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setFeedKind(v)}
                className={`h-8 rounded-full px-3 text-[11px] font-bold transition-colors ${
                  feedKind === v ? "bg-primary/20 text-primary ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
            <span className="mx-1 h-5 w-px bg-border/70" aria-hidden />
            {([["all", "الخطورة"], ["dangerous", "حرجة"], ["suspicious", "مرتفعة"]] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setFeedSev(v)}
                className={`h-8 rounded-full px-3 text-[11px] font-bold transition-colors ${
                  feedSev === v ? "bg-primary/20 text-primary ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full rounded-lg bg-muted/50" />
              ))}
            </div>
          ) : isError ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <AlertOctagon className="size-8 text-amber-400" aria-hidden />
              <p className="text-sm text-muted-foreground">
                تعذر تحميل البلاغات الآن — قد يكون الاتصال متقطعاً.
              </p>
              <Button onClick={() => refetch()} variant="outline" size="sm" className="gap-2">
                <RefreshCw className="size-3.5" aria-hidden />
                إعادة المحاولة
              </Button>
            </div>
          ) : !data || feedItems.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              لا توجد بلاغات بعد — كن أول المبلّغين!
            </p>
          ) : (
            <ul className="custom-scrollbar max-h-[26rem] space-y-3 overflow-y-auto pl-1">
              {feedItems.map((r) => {
                const KindIcon = KIND_ICONS[r.kind as keyof typeof KIND_ICONS] ?? Link2;
                const sev = r.severity === "dangerous" ? VERDICT_META.dangerous : VERDICT_META.suspicious;
                const reportStatus = r.status ?? (r.verified ? "confirmed" : "pending");
                return (
                  <li
                    key={r.id}
                    data-report-row={r.id}
                    className={`rounded-lg border bg-background/40 p-3 transition-all duration-300 ${
                      targetReportId === r.id
                        ? "border-[var(--primary)]/70 ring-2 ring-[var(--primary)]/60"
                        : "border-border/70 hover:border-primary/30"
                    }`}
                  >
                    {/* الصف كله هدف واحد: توسيع يعرض القيمة الكاملة وتفاصيلها — العنوان يبقى نصاً */}
                    <button
                      type="button"
                      onClick={() => setExpandedValue((prev) => (prev === r.id ? null : r.id))}
                      aria-expanded={expandedValue === r.id}
                      aria-label={`تفاصيل البلاغ: ${r.value}`}
                      className="w-full rounded-lg text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                    >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <KindIcon className="size-4" aria-hidden />
                      </span>
                      <span
                        dir="auto"
                        className="min-w-0 flex-1 truncate text-sm font-bold text-foreground"
                        title={r.value}
                      >
                        {r.value}
                      </span>
                      <Badge className={`shrink-0 border text-[11px] ${sev.className}`}>
                        {r.category}
                      </Badge>
                      {reportStatus === "confirmed" && (
                        <Badge
                          className="shrink-0 border border-emerald-400/50 bg-emerald-400/10 text-[11px] text-emerald-300"
                          title={`بلاغ مراجَع ومؤكد من فريق درعك${r.reviewedAt ? ` — بتاريخ ${new Date(r.reviewedAt).toLocaleDateString("ar")}` : ""}`}
                        >
                          ✓ مراجَع ومؤكد
                        </Badge>
                      )}
                      {reportStatus === "pending" && (
                        <Badge
                          className="shrink-0 border border-slate-400/40 bg-slate-400/10 text-[11px] text-slate-300"
                          title="بلاغ مستخدم بانتظار مراجعة فريق درعك — لا يُوثَّق تلقائياً"
                        >
                          ؟ بانتظار المراجعة
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 pr-9 text-xs text-muted-foreground">
                      <span>{r.description ?? "بدون تفاصيل إضافية"}</span>
                      <span className="shrink-0">
                        {r.reporter} •{" "}
                        {formatDistanceToNow(new Date(r.createdAt), {
                          addSuffix: true,
                          locale: ar,
                        })}
                      </span>
                    </div>
                    </button>

                    {/* التوسيع: القيمة الكاملة بلا اقتطاع + فاحص الروابط المدمج للرسائل */}
                    {expandedValue === r.id && (
                    <div className="mt-2 pr-9">
                      <p
                        dir="auto"
                        className="break-words rounded-lg border border-primary/20 bg-background/60 p-2.5 text-xs leading-relaxed text-foreground"
                      >
                        {r.value}
                      </p>

                    {r.kind === "message" && hasSocialLinks(r.value) && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAnalyzer((prev) => (prev === r.id ? null : r.id))
                          }
                          aria-expanded={expandedAnalyzer === r.id}
                          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold transition-colors ${
                            expandedAnalyzer === r.id
                              ? "border-primary/50 bg-primary/15 text-primary"
                              : "border-primary/30 bg-primary/5 text-primary/80 hover:bg-primary/10"
                          }`}
                        >
                          <BadgeCheck className="size-3.5" aria-hidden />
                          فحص روابط البلاغ
                          <ChevronDown
                            className={`size-3.5 transition-transform ${expandedAnalyzer === r.id ? "rotate-180" : ""}`}
                            aria-hidden
                          />
                        </button>
                        {expandedAnalyzer === r.id && (
                          <MessageAnalyzer
                            messageText={r.value}
                            showMessage={false}
                            showSummary={false}
                            showOtherUrls={false}
                            compact
                            buttonLabel="فحص الروابط"
                          />
                        )}
                      </div>
                    )}
                    </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* نافذة تأكيد النجاح — المرجع ورمز الحذف يُعرضان مرة واحدة حصراً */}
      <Dialog open={!!successCred} onOpenChange={(open) => !open && setSuccessCred(null)}>
        <DialogContent className="max-w-md border-primary/40 bg-card">
          <DialogHeader>
            <DialogTitle className="text-emerald-300">بلاغك محفوظ — احفظ هاتين القيمتين الآن</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              لن تُعرضا مرة أخرى ولا يمكن استعادتهما من الخادم — النسخة الوحيدة الأخرى محفوظة على
              هذا الجهاز في «إدارة / حذف بلاغاتي» (امسحها على الأجهزة المشتركة).
            </DialogDescription>
          </DialogHeader>
          {successCred && (
            <div className="space-y-3">
              <div className="rounded-lg border border-border bg-background/60 p-3">
                <p className="text-[11px] font-bold text-muted-foreground">الرقم المرجعي</p>
                <div className="mt-1 flex items-center justify-between gap-2" dir="ltr">
                  <span className="font-mono text-lg font-extrabold text-foreground">{successCred.reference}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigator.clipboard.writeText(successCred.reference).then(() => toast.success("تم نسخ المرجع"))}
                    aria-label="نسخ الرقم المرجعي"
                  >
                    <Copy className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>
              <div className="rounded-lg border border-red-500/40 bg-red-500/8 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-bold text-red-200">
                  <KeyRound className="size-3.5" aria-hidden />
                  رمز الحذف الذاتي — يتيح حذف بلاغك قبل بدء المعالجة الرسمية
                </p>
                <div className="mt-1 flex items-center justify-between gap-2" dir="ltr">
                  <span className="font-mono text-lg font-extrabold tracking-widest text-red-300">{successCred.deletionPin}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigator.clipboard.writeText(successCred.deletionPin).then(() => toast.success("تم نسخ رمز الحذف"))}
                    aria-label="نسخ رمز الحذف"
                  >
                    <Copy className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-300">
                ⚠️ اكتبهما في مكان آمن — رمز الحذف مستقل عن أي شيء آخر ولا يُخزَّن لدينا نصاً.
              </p>
              <Button
                className="w-full font-extrabold"
                onClick={() => {
                  setSuccessCred(null);
                  setShowManage(true);
                }}
              >
                فهمت — فتح إدارة بلاغاتي
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
