"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import {
  BadgeCheck,
  Check,
  ChevronDown,
  Loader2,
  Lock,
  ShieldCheck,
  ShieldX,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

/**
 * لوحة إدارة التوثيق — القسم 6 من المواصفة:
 * مراجعة طلبات التوثيق (البلاغات الخام)، قبولها أو رفضها،
 * وإلغاء توثيق سابق عند ظهور أدلة جديدة — مع تسجيل كامل لكل قرار.
 * منذ v3.3.6: بلا حقول مفاتيح ولا تخزين أسرار في المتصفح — الطلبات تُوثَّق
 * بجلسة الحساب الإشرافي (كوكي HttpOnly) ويُرفض أي طلب غير مصرح خادمياً.
 */

interface AdminReport {
  id: string;
  kind: string;
  value: string;
  category: string;
  severity: string;
  reporter: string;
  status: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

interface BadgeScan {
  id: string;
  url: string;
  host: string;
  score: number;
  badge: string | null;
  badgeEvidence: string | null;
  badgeVerifiedAt: string | null;
  badgeRecheckAt: string | null;
}

interface AdminData {
  pending: AdminReport[];
  confirmed: AdminReport[];
  rejected: AdminReport[];
  badgeScans: BadgeScan[];
  stats: { confirmedCount: number; totalReports: number; pendingCount: number };
}

export function VerificationAdmin() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery<AdminData>({
    queryKey: ["admin-verification"],
    enabled: open,
    retry: false,
    queryFn: async () => {
      // الإذن بجلسة الحساب الإشرافي حصراً — لا مفتاح في الترويسات ولا في التخزين
      const res = await fetch("/api/admin/verification", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "تعذر جلب بيانات التوثيق");
      return json as AdminData;
    },
  });

  const action = useMutation({
    mutationFn: async ({ id, act }: { id: string; act: "confirm" | "reject" | "revoke" }) => {
      const res = await fetch("/api/admin/verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: act }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "تعذر تنفيذ القرار");
      return json as { message: string };
    },
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ["admin-verification"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تنفيذ القرار"),
  });

  return (
    <section id="admin" className="mx-auto w-full max-w-7xl scroll-mt-24 px-4">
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
                <h2 className="text-base font-extrabold text-foreground sm:text-lg">لوحة إدارة التوثيق</h2>
                <p className="text-xs text-muted-foreground">
                  مراجعة البلاغات الخام، تأكيد أو رفض أو إلغاء توثيق سابق — للمسؤولين فقط
                </p>
              </div>
            </div>
            <ChevronDown className={`size-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>

          {open && (
            <p className="mt-3 rounded-lg border border-border/60 bg-background/40 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              الوصول بحساب إشرافي (مشرف أو مدير) مع تحقق بخطوتين مفعّل حصراً — سجّل الدخول من #auth وسيُفعل جلب البيانات تلقائياً. لا مفاتيح تُكتب هنا: الإذن من الجلسة ويُتحقق خادمياً في كل طلب.
            </p>
          )}

          {open && (
            <div className="mt-4 space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge className="border border-slate-400/40 bg-slate-400/10 text-slate-300">؟ بانتظار المراجعة: {data?.stats.pendingCount ?? "…"}</Badge>
                  <Badge className="border border-emerald-400/50 bg-emerald-400/10 text-emerald-300">✓ مؤكدة: {data?.stats.confirmedCount ?? "…"}</Badge>
                  <span className="text-muted-foreground">من أصل {data?.stats.totalReports ?? "…"} بلاغاً</span>
                </div>
              </div>

              {isLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                  <Loader2 className="size-5 animate-spin" aria-hidden /> جارٍ جلب بيانات التوثيق…
                </div>
              ) : isError ? (
                <div className="py-6 text-center text-sm text-red-300">
                  {error instanceof Error ? error.message : "تعذر جلب البيانات"}
                  <Button variant="outline" size="sm" className="ms-3" onClick={() => refetch()}>إعادة المحاولة</Button>
                </div>
              ) : data ? (
                <>
                  {/* البلاغات بانتظار المراجعة */}
                  <AdminList
                    title={`بانتظار المراجعة (${data.pending.length})`}
                    reports={data.pending}
                    emptyText="لا بلاغات بانتظار المراجعة"
                    renderActions={(r) => (
                      <>
                        <Button size="sm" variant="outline" className="gap-1 border-emerald-400/50 text-emerald-300 hover:bg-emerald-400/10" disabled={action.isPending} onClick={() => action.mutate({ id: r.id, act: "confirm" })}>
                          {action.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                          توثيق ✓
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1 border-red-400/50 text-red-300 hover:bg-red-400/10" disabled={action.isPending} onClick={() => action.mutate({ id: r.id, act: "reject" })}>
                          <X className="size-3.5" aria-hidden /> رفض
                        </Button>
                      </>
                    )}
                  />

                  {/* البلاغات المؤكدة — مع إمكانية إلغاء التوثيق */}
                  <AdminList
                    title={`توثيقات نشطة (${data.confirmed.length})`}
                    reports={data.confirmed}
                    emptyText="لا توثيقات نشطة"
                    showReview
                    renderActions={(r) => (
                      <Button size="sm" variant="outline" className="gap-1 border-amber-400/50 text-amber-300 hover:bg-amber-400/10" disabled={action.isPending} onClick={() => action.mutate({ id: r.id, act: "revoke" })}>
                        <Undo2 className="size-3.5" aria-hidden /> إلغاء التوثيق
                      </Button>
                    )}
                  />

                  {/* توثيقات الفحص الشامل الآلية (سجلات الخادم) */}
                  {data.badgeScans.length > 0 && (
                    <div>
                      <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-foreground">
                        <BadgeCheck className="size-4 text-emerald-400" aria-hidden />
                        توثيقات نطاقات من الفحص الشامل ({data.badgeScans.length})
                      </h3>
                      <p className="mb-2 text-[11px] text-muted-foreground">
                        علامات ممنوحة آلياً من المحرك بعد اجتياز الاختبارات — سجل الأدلة والمراجعة محفوظ في الخادم
                      </p>
                      <ul className="custom-scrollbar max-h-48 space-y-2 overflow-y-auto pl-1">
                        {data.badgeScans.map((s) => (
                          <li key={s.id} className="rounded-lg border border-border/60 bg-background/40 p-2.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span dir="ltr" className="min-w-0 flex-1 truncate text-left font-mono text-foreground">{s.host}</span>
                              <Badge className="shrink-0 border border-emerald-400/50 bg-emerald-400/10 text-emerald-300">
                                {s.badge === "official" ? "نطاق رسمي" : "تحقق كامل"}
                              </Badge>
                            </div>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              الأدلة: {s.badgeEvidence ?? "—"}
                              {s.badgeVerifiedAt ? ` • وقت التوثيق: ${new Date(s.badgeVerifiedAt).toLocaleDateString("ar")}` : ""}
                              {s.badgeRecheckAt ? ` • إعادة المراجعة: ${new Date(s.badgeRecheckAt).toLocaleDateString("ar")}` : ""}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* المرفوضة */}
                  {data.rejected.length > 0 && (
                    <AdminList
                      title={`مرفوضة (${data.rejected.length})`}
                      reports={data.rejected}
                      emptyText=""
                      showReview
                      renderActions={(r) => (
                        <Button size="sm" variant="outline" className="gap-1" disabled={action.isPending} onClick={() => action.mutate({ id: r.id, act: "revoke" })}>
                          <Undo2 className="size-3.5" aria-hidden /> إعادة للمراجعة
                        </Button>
                      )}
                    />
                  )}
                </>
              ) : null}

              <p className="text-[11px] leading-relaxed text-muted-foreground">
                ⚖️ كل قرار يُسجل في قاعدة درعك باسم المراجِع وتاريخه. علامة التوثيق تعني اجتياز عملية تحقق موثقة — وليست ضماناً مطلقاً للأمان، ولا يُوثَّق أي بلاغ بمجرد إرساله أو حصوله على أصوات.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function AdminList({
  title,
  reports,
  emptyText,
  showReview = false,
  renderActions,
}: {
  title: string;
  reports: AdminReport[];
  emptyText: string;
  showReview?: boolean;
  renderActions: (r: AdminReport) => React.ReactNode;
}) {
  const kindIcon = (k: string) => (k === "phone" ? "📱" : k === "message" ? "💬" : "🔗");
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-foreground">
        {title.includes("بانتظار") ? <ShieldX className="size-4 text-slate-300" aria-hidden /> : <ShieldCheck className="size-4 text-emerald-400" aria-hidden />}
        {title}
      </h3>
      {reports.length === 0 ? (
        emptyText && <p className="py-3 text-center text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="custom-scrollbar max-h-72 space-y-2 overflow-y-auto pl-1">
          {reports.map((r) => (
            <li key={r.id} className="rounded-lg border border-border/60 bg-background/40 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm" aria-hidden>{kindIcon(r.kind)}</span>
                <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-bold text-foreground" title={r.value}>
                  {r.value}
                </span>
                <Badge variant="outline" className="shrink-0 border-border text-[10px]">{r.category}</Badge>
                <div className="flex shrink-0 gap-1.5">{renderActions(r)}</div>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-[10px] text-muted-foreground">
                <span>{r.reporter} • {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true, locale: ar })}</span>
                {showReview && r.reviewedAt && (
                  <span>
                    المراجعة: {r.reviewedBy ?? "—"} • {formatDistanceToNow(new Date(r.reviewedAt), { addSuffix: true, locale: ar })}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
