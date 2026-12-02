"use client";

import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import {
  ChevronDown,
  FileWarning,
  Loader2,
  Lock,
  MessageSquareText,
  RefreshCw,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

/**
 * لوحة بلاغات الابتزاز — الوحدة الإدارية الخاصة (الأنسب حساسية في المنصة):
 * عرض البلاغات الخاصة الواردة من قسم مكافحة الابتزاز، متابعة دفتر أحداثها،
 * تحديث حالتها، وإرسال رسالة دعم خاصة تصل لصاحب البلاغ عبر رمز التتبع.
 *
 * الحماية منذ v3.3.6 (إصلاح أمني): بلا مفاتيح في العميل ولا تخزين أسرار —
 * كل طلب يُوثَّق بجلسة الحساب الإشرافي (كوكي HttpOnly) ويُرفض خادمياً لغير
 * المشرف، ورؤية الوحدة مشتقة من الخادم (/api/me/role) لا من كلمات فتح محلية.
 */

interface AbuseSummary {
  reference: string;
  category: string;
  platform: string;
  status: string;
  riskLevel: string | null;
  contactPref: string;
  createdAt: string;
  messageCount: number;
  reportIpMasked: string;
}

interface TimelineEntry {
  at: string;
  label: string;
}

interface SupportMessage {
  at: string;
  text: string;
}

interface AbuseDetail {
  reference: string;
  category: string;
  platform: string;
  description: string;
  suspectHint: string;
  incidentDate: string | null;
  reportIpMasked: string;
  reportIpAvailable: boolean;
  reportIpRecordedAt: string | null;
  contactPref: string;
  contactValue: string;
  status: string;
  riskLevel: string | null;
  timeline: TimelineEntry[];
  messages: SupportMessage[];
  createdAt: string;
}

interface AbuseData {
  stats: { total: number; received: number; review: number; action: number; resolved: number };
  filteredTotal?: number;
  nextOffset?: number | null;
  reports: AbuseSummary[];
}

const PAGE_SIZE = 50;

const STATUS_META: Record<string, { label: string; cls: string }> = {
  received: { label: "تم الاستلام", cls: "border-slate-400/40 bg-slate-400/10 text-slate-300" },
  review: { label: "قيد المراجعة", cls: "border-amber-400/50 bg-amber-400/10 text-amber-300" },
  action: { label: "إجراء جارٍ", cls: "border-sky-400/50 bg-sky-400/10 text-sky-300" },
  resolved: { label: "تم الحل", cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300" },
};

const RISK_META: Record<string, { label: string; cls: string }> = {
  "ai-low": { label: "خطورة منخفضة", cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300" },
  "ai-medium": { label: "خطورة متوسطة", cls: "border-amber-400/50 bg-amber-400/10 text-amber-300" },
  "ai-high": { label: "خطورة مرتفعة", cls: "border-orange-400/50 bg-orange-400/10 text-orange-300" },
  "ai-urgent": { label: "عاجلة", cls: "border-red-400/50 bg-red-400/10 text-red-300" },
};

const CONTACT_PREF_LABEL: Record<string, string> = {
  none: "بلا تواصل",
  email: "بريد إلكتروني",
  messenger: "مراسلة",
  inapp: "داخل التطبيق",
};

function fmtDate(iso: string): string {
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true, locale: ar });
  } catch {
    return iso;
  }
}

/** بطاقة بلاغ واحد — ملخص يتوسع لتفاصيله الكاملة وإجراءاته */
function AbuseReportCard({ summary }: { summary: AbuseSummary }) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [ipJustification, setIpJustification] = useState("");
  const [revealedIp, setRevealedIp] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const status = STATUS_META[summary.status] ?? { label: summary.status, cls: "" };

  const { data: detail, isLoading: detailLoading } = useQuery<AbuseDetail>({
    queryKey: ["abuse-detail", summary.reference],
    enabled: expanded,
    retry: false,
    queryFn: async () => {
      const res = await fetch(`/api/blackmail/admin?ref=${encodeURIComponent(summary.reference)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "تعذر جلب التفاصيل");
      return (json as { report: AbuseDetail }).report;
    },
  });

  const reveal = useMutation({
    mutationFn: async (justification: string) => {
      const res = await fetch("/api/blackmail/admin/ip-reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: summary.reference, justification }),
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "تعذر كشف العنوان");
      return json as { ip: string };
    },
    onSuccess: (value) => { setRevealedIp(value.ip); setIpJustification(""); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر كشف العنوان"),
  });

  const act = useMutation({
    mutationFn: async (input: { action: "status" | "message"; value: string }) => {
      const res = await fetch("/api/blackmail/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: summary.reference, action: input.action, value: input.value }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "تعذر تنفيذ الإجراء");
      return json as { message: string };
    },
    onSuccess: (res) => {
      toast.success(res.message);
      setDraft("");
      queryClient.invalidateQueries({ queryKey: ["abuse-admin"] });
      queryClient.invalidateQueries({ queryKey: ["abuse-detail", summary.reference] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تنفيذ الإجراء"),
  });

  return (
    <li className="rounded-xl border border-border/70 bg-background/40">
      <button
        type="button"
        onClick={() => { setExpanded((o) => !o); setRevealedIp(null); setIpJustification(""); }}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-start"
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-foreground" dir="ltr">
              {summary.reference}
            </span>
            <span className="text-xs font-bold text-muted-foreground">{summary.category}</span>
            <span className="text-[11px] text-muted-foreground/70">عبر {summary.platform}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className={status.cls}>{status.label}</Badge>
            {summary.riskLevel && RISK_META[summary.riskLevel] && (
              <Badge variant="outline" className={RISK_META[summary.riskLevel].cls}>
                {RISK_META[summary.riskLevel].label}
              </Badge>
            )}
            <span className="text-[11px] font-mono text-muted-foreground" dir="ltr">IP: {summary.reportIpMasked}</span>
            {summary.messageCount > 0 && (
              <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
                رسائل دعم: {summary.messageCount}
              </Badge>
            )}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
          {fmtDate(summary.createdAt)}
          <ChevronDown
            className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`}
            aria-hidden
          />
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border/60 p-3 pt-3">
          {detailLoading || !detail ? (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> جارٍ جلب التفاصيل…
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="whitespace-pre-wrap rounded-lg border border-border/60 bg-card/60 p-2.5 leading-relaxed text-foreground">
                {detail.description}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <p className="text-muted-foreground">
                  المشتبه به:{" "}
                  <span className="font-bold text-foreground" dir="ltr">
                    {detail.suspectHint || "—"}
                  </span>
                </p>
                <p className="text-muted-foreground">
                  تاريخ الحادث:{" "}
                  <span className="font-bold text-foreground">
                    {detail.incidentDate ? detail.incidentDate.slice(0, 10) : "—"}
                  </span>
                </p>
                <p className="text-muted-foreground">
                  قناة التواصل:{" "}
                  <span className="font-bold text-foreground">
                    {CONTACT_PREF_LABEL[detail.contactPref] ?? detail.contactPref}
                    {detail.contactValue ? ` (${detail.contactValue})` : ""}
                  </span>
                </p>
                <p className="text-muted-foreground">
                  وُلد البلاغ:{" "}
                  <span className="font-bold text-foreground">{fmtDate(detail.createdAt)}</span>
                </p>
              </div>

              <div className="rounded-lg border border-border/70 bg-card/50 p-3">
                <p className="text-xs font-bold text-foreground">عنوان الاتصال وقت تقديم البلاغ</p>
                <p dir="ltr" className="mt-1 font-mono text-sm text-muted-foreground">{detail.reportIpMasked}</p>
                {!detail.reportIpAvailable ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">العنوان غير متاح (بلاغ قديم، غير معروف، أو انتهت فترة الاحتفاظ).</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    <p className="text-[11px] text-muted-foreground">الكشف الكامل للمالك أو المدير فقط، مع تسجيل سبب التحقيق.</p>
                    <Input
                      value={ipJustification}
                      onChange={(e) => setIpJustification(e.target.value)}
                      placeholder="سبب التحقيق (15 حرفاً على الأقل)"
                      maxLength={500}
                      aria-label="مبرر كشف عنوان المبلّغ"
                      className="h-9 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={reveal.isPending || ipJustification.trim().length < 15}
                      onClick={() => reveal.mutate(ipJustification.trim())}
                    >
                      {reveal.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                      كشف العنوان للمخوّل فقط
                    </Button>
                    {revealedIp && <p role="status" dir="ltr" className="rounded bg-background/50 p-2 font-mono text-sm text-foreground">{revealedIp}</p>}
                  </div>
                )}
              </div>

              {/* دفتر الأحداث */}
              <div>
                <h4 className="mb-1 font-extrabold text-foreground">دفتر الأحداث</h4>
                <ol className="custom-scrollbar max-h-36 space-y-1.5 overflow-y-auto pe-1">
                  {detail.timeline.map((t, i) => (
                    <li key={i} className="flex gap-2 text-muted-foreground">
                      <span className="shrink-0 text-[10px] text-muted-foreground/60" dir="ltr">
                        {t.at.slice(0, 16).replace("T", " ")}
                      </span>
                      <span>{t.label}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* رسائل الدعم المرسلة سابقاً */}
              {detail.messages.length > 0 && (
                <div>
                  <h4 className="mb-1 font-extrabold text-foreground">رسائل الدعم المرسلة</h4>
                  <ul className="space-y-1.5">
                    {detail.messages.map((m, i) => (
                      <li key={i} className="rounded-lg border border-primary/25 bg-primary/5 p-2">
                        <span className="text-[10px] text-muted-foreground/60" dir="ltr">
                          {m.at.slice(0, 16).replace("T", " ")}
                        </span>
                        <p className="mt-0.5 leading-relaxed text-foreground">{m.text}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* الإجراءات: تحديث الحالة + رسالة دعم */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {Object.entries(STATUS_META).map(([key, meta]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant="outline"
                    disabled={act.isPending || detail.status === key}
                    className={
                      "h-8 gap-1 text-[11px] " +
                      (detail.status === key ? "border-primary/50 text-primary" : meta.cls + " hover:bg-transparent")
                    }
                    onClick={() => act.mutate({ action: "status", value: key })}
                  >
                    {act.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                    {meta.label}
                  </Button>
                ))}
              </div>

              <div className="flex gap-2">
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && draft.trim()) act.mutate({ action: "message", value: draft.trim() });
                  }}
                  placeholder="رسالة دعم خاصة تصل لصاحب البلاغ عبر رمز التتبع…"
                  className="h-10 flex-1 bg-background/60 text-xs"
                  aria-label="رسالة دعم خاصة"
                />
                <Button
                  size="sm"
                  className="h-10 gap-1.5 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
                  disabled={act.isPending || draft.trim().length < 2}
                  onClick={() => act.mutate({ action: "message", value: draft.trim() })}
                >
                  {act.isPending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Send className="size-3.5" aria-hidden />
                  )}
                  إرسال
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** اللوحة الكاملة — مطوية افتراضياً، تُوثَّق بجلسة الإشراف حصراً، ثم قائمة البلاغات */
export function BlackmailAdminPanel() {
  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0); // 0-based — offset = page*PAGE_SIZE
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<AbuseData>({
    queryKey: ["abuse-admin", statusFilter, q, page],
    enabled: open,
    retry: false,
    queryFn: async () => {
      // الإذن بجلسة الحساب الإشرافي حصراً — لا مفتاح في الترويسات ولا في التخزين
      const p = new URLSearchParams({ take: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      if (statusFilter) p.set("status", statusFilter);
      if (q) p.set("q", q);
      const res = await fetch(`/api/blackmail/admin?${p.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "تعذر جلب بلاغات الابتزاز");
      return json as AbuseData;
    },
  });

  return (
    <section id="abuse-admin" className="mx-auto w-full max-w-5xl scroll-mt-24 px-4">
      <Card className="border-border/70 bg-card/70">
        <CardContent className="p-4 sm:p-6">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="flex w-full items-center justify-between gap-3 text-start"
            aria-expanded={open}
          >
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-foreground/80 ring-1 ring-border">
                <Lock className="size-5" aria-hidden />
              </span>
              <div>
                <h2 className="text-base font-extrabold text-foreground sm:text-lg">لوحة بلاغات الابتزاز</h2>
                <p className="text-xs text-muted-foreground">
                  مراجعة البلاغات الخاصة، تحديث الحالة، والرد على أصحابها — للمسؤول فقط
                </p>
              </div>
            </div>
            <ChevronDown
              className={`size-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>

          {open && (
            <p className="mt-3 rounded-lg border border-border/60 bg-background/40 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              الوصول بحساب إشرافي (مشرف أو مدير) مع تحقق بخطوتين مفعّل حصراً — سجّل الدخول من #auth وسيُفعَّل جلب البلاغات تلقائياً. بيانات هذه اللوحة الأشد حساسية: لا مفاتيح في المتصفح، والتحقق خادمي في كل طلب.
            </p>
          )}

          {open && (
            <div className="mt-4 space-y-4">
              {/* v3.4.0 — ترشيح الحالة + بحث برقم المرجع + ترقيم صفحات */}
              <div className="flex flex-wrap items-center gap-2" dir="rtl">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => { setStatusFilter(""); setPage(0); }}
                    aria-pressed={statusFilter === ""}
                    className={`h-8 rounded-lg border px-2.5 text-[11px] font-extrabold transition-colors ${statusFilter === "" ? "border-primary/60 bg-primary/15 text-primary" : "border-border/60 bg-transparent text-muted-foreground hover:bg-muted/20"}`}
                  >
                    الكل
                  </button>
                  {Object.entries(STATUS_META).map(([key, meta]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => { setStatusFilter(key); setPage(0); }}
                      aria-pressed={statusFilter === key}
                      className={`h-8 rounded-lg border px-2.5 text-[11px] font-extrabold transition-colors ${statusFilter === key ? "border-primary/60 bg-primary/15 text-primary" : meta.cls + " hover:bg-transparent"}`}
                    >
                      {meta.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={qInput}
                    onChange={(e) => setQInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { setQ(qInput.trim().toUpperCase()); setPage(0); } }}
                    placeholder="بحث برقم المرجع AB-…"
                    aria-label="بحث برقم المرجع"
                    className="h-9 w-44 bg-background/60 font-mono text-xs"
                    dir="ltr"
                  />
                  <Button variant="outline" size="sm" className="h-9 gap-1 text-[11px]" onClick={() => { setQ(qInput.trim().toUpperCase()); setPage(0); }}>
                    بحث
                  </Button>
                  {(q || statusFilter) && (
                    <Button variant="ghost" size="sm" className="h-9 text-[11px] text-muted-foreground" onClick={() => { setQInput(""); setQ(""); setStatusFilter(""); setPage(0); }}>
                      إلغاء الترشيح
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {Object.entries(STATUS_META).map(([key, meta]) => (
                    <Badge key={key} variant="outline" className={meta.cls}>
                      {meta.label}: {data?.stats[key as keyof AbuseData["stats"]] ?? "…"}
                    </Badge>
                  ))}
                  <span className="text-muted-foreground">من أصل {data?.stats.total ?? "…"} بلاغاً</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-1.5">
                    {isFetching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
                    تحديث
                  </Button>
                </div>
              </div>

              {isLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                  <Loader2 className="size-5 animate-spin" aria-hidden /> جارٍ جلب البلاغات…
                </div>
              ) : isError ? (
                <div className="py-6 text-center text-sm text-red-300">
                  {error instanceof Error ? error.message : "تعذر جلب البيانات"}
                  <Button variant="outline" size="sm" className="ms-3" onClick={() => refetch()}>
                    إعادة المحاولة
                  </Button>
                </div>
              ) : data && data.reports.length > 0 ? (
                <>
                  <ul className="space-y-2.5">
                    {data.reports.map((r) => (
                      <Fragment key={r.reference}>
                        <AbuseReportCard summary={r} />
                      </Fragment>
                    ))}
                  </ul>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-bold text-muted-foreground">
                      {typeof data.filteredTotal === "number"
                        ? `${new Intl.NumberFormat("ar-EG").format(data.filteredTotal)} بلاغاً مطابقاً — صفحة ${page + 1}`
                        : ""}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" className="h-8 text-[11px]" disabled={page === 0 || isFetching} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                        السابق
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 text-[11px]"
                        disabled={data.nextOffset === null || data.nextOffset === undefined || isFetching}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        التالي
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
                  <FileWarning className="size-6 text-muted-foreground/50" aria-hidden />
                  {(q || statusFilter) ? "لا بلاغات مطابقة للترشيح الحالي" : "لا بلاغات ابتزاز مخزنة بعد — ستظهر هنا فور وصول أول بلاغ"}
                </div>
              )}

              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
                <MessageSquareText className="size-3.5" aria-hidden />
                رسائل الدعم تظهر لصاحب البلاغ حصراً عبر رمز التتبع الخاص به — لا عرض عام لأي بلاغ.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
