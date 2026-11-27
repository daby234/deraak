"use client";

/**
 * واجهة بوابة الجهة الأمنية (وضع تجريبي) — قائمة الحالات، الفلاتر، التفاصيل:
 * دفتر أحداث + ملاحظات مراجعين + تواصل مع صاحب البلاغ + تغيير المرحلة
 * وإسناد المراجع. كل الحالات المعروضة اصطناعية، والإحالات الحقيقية تظهر
 * كعدّاد مقفل فقط. كل تحديث موسوم بـ«تجريبي» في الخادم والواجهة.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertOctagon,
  ClipboardList,
  ExternalLink,
  Loader2,
  Lock,
  LogOut,
  MessageSquareText,
  RefreshCcw,
  ShieldCheck,
  StickyNote,
  UserCog,
} from "lucide-react";
import { toast } from "sonner";
import { CyberShieldLogo } from "@/components/shield-logo";

// مفتاح الوصول يُمسك في الذاكرة حصراً منذ v3.3.6 — لا حفظ في sessionStorage ولا في أي تخزين متصفح

interface TimelineEntry { at: string; label: string }
interface NoteEntry { at: string; author: string; text: string }
interface CommEntry { at: string; author: string; channel: string; text: string }

interface AuthorityCase {
  id: string;
  refCode: string;
  title: string;
  category: string;
  platform: string | null;
  priority: string;
  status: string;
  assignedReviewer: string | null;
  timeline: TimelineEntry[];
  notes: NoteEntry[];
  comms: CommEntry[];
  createdAt: string;
  updatedAt: string;
}

interface StatusMeta { id: string; label: string }

interface PortalData {
  mode: string;
  statuses: StatusMeta[];
  stats: { demoTotal: number; byStatus: Record<string, number>; realReferrals: number; platformReports: number };
  cases: AuthorityCase[];
}

const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  critical: { label: "حرجة", cls: "border-red-500/50 bg-red-500/10 text-red-300" },
  high: { label: "عالية", cls: "border-amber-400/50 bg-amber-400/10 text-amber-300" },
  medium: { label: "متوسطة", cls: "border-primary/40 bg-primary/10 text-amber-200" },
  low: { label: "منخفضة", cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300" },
};

const REVIEWERS = ["أ. سالم الحميري", "أ. نجاة العُديني", "أ. مراد الشعبي"];

export function AuthorityPortal() {
  const [key, setKey] = useState("");
  const keyRef = useRef<string>(""); // المفتاح في الذاكرة فقط — ينتهي بإغلاق الصفحة
  const [authed, setAuthed] = useState(false);
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [commDraft, setCommDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (k: string) => {
    setLoading(true);
    try {
      const res = await fetch("/api/authority", { headers: { "x-authority-key": k }, cache: "no-store" });
      if (res.status === 401) {
        setAuthError(true);
        keyRef.current = "";
        setAuthed(false);
        return false;
      }
      const json = (await res.json()) as PortalData;
      keyRef.current = k;
      setData(json);
      setAuthError(false);
      setAuthed(true);
      return true;
    } catch {
      toast.error("تعذر الاتصال بالخادم — أعد المحاولة");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  // الإقلاع بلا مفتاح — الذاكرة تبدأ فارغة في كل تحميل، بلا أثر متبقٍ في المتصفح
  useEffect(() => {}, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const k = key.trim();
    if (!k) return;
    if (await load(k)) {
      setKey("");
    }
  }

  const statusMeta = useMemo(() => {
    const m = new Map<string, string>();
    data?.statuses.forEach((s) => m.set(s.id, s.label));
    return m;
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    if (statusFilter === "all") return data.cases;
    return data.cases.filter((c) => c.status === statusFilter);
  }, [data, statusFilter]);

  async function patchCase(refCode: string, payload: Record<string, unknown>) {
    const k = keyRef.current;
    setSaving(true);
    try {
      const res = await fetch("/api/authority", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-authority-key": k },
        body: JSON.stringify({ refCode, ...payload }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر التحديث");
        return;
      }
      setData((d) => (d ? { ...d, cases: d.cases.map((c) => (c.id === (json.case as AuthorityCase).id ? (json.case as AuthorityCase) : c)) } : d));
      toast.success("تم التحديث (تجريبي)");
      setNoteDraft("");
      setCommDraft("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground" dir="rtl">
      {/* شريط الوضع التجريبي — دائم الظهور */}
      <div className="border-b border-amber-400/30 bg-amber-400/10 px-4 py-2 text-center text-[11px] font-black text-amber-200" role="note">
        وضع تجريبي — لا تعاون رسمي معقود بعد مع أي جهة أمنية • جميع الحالات المعروضة اصطناعية • لا بيانات ضحايا حقيقية
      </div>

      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
        {/* الترويسة */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-12 items-center justify-center rounded-2xl border border-primary/45 bg-primary/10 shadow-[0_0_30px_-8px] shadow-primary/45">
              <CyberShieldLogo className="size-8" />
            </span>
            <div>
              <h1 className="text-lg font-black text-foreground sm:text-xl">بوابة الجهة الأمنية</h1>
              <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-primary/60" dir="ltr">
                AUTHORITY PORTAL — DEMO
              </p>
            </div>
          </div>
          {authed && (
            <button
              type="button"
              onClick={() => {
                keyRef.current = "";
                setAuthed(false);
                setData(null);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold text-muted-foreground hover:text-foreground"
            >
              <LogOut className="size-3.5" aria-hidden /> خروج
            </button>
          )}
        </div>

        {/* بوابة الدخول */}
        {!authed ? (
          <motion.form
            onSubmit={handleLogin}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto mt-10 max-w-sm rounded-3xl border border-primary/40 bg-card/70 p-6 shadow-[0_0_60px_-18px] shadow-primary/40"
          >
            <p className="flex items-center justify-center gap-2 text-sm font-black text-foreground">
              <Lock className="size-4.5 text-primary" aria-hidden />
              دخول منسوبي الجهة
            </p>
            <p className="mt-2 text-center text-xs leading-relaxed text-muted-foreground">
              البوابة محمية برمز وصول مستقل يُمنح للجهات الشريكة بعد توقيع بروتوكول
              التعاون — في النسخة التجريبية استخدم رمز العرض التوضيحي.
            </p>
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="رمز الوصول للبوابة"
              aria-label="رمز الوصول للبوابة"
              className="mt-4 h-12 w-full rounded-xl border border-primary/30 bg-background/60 px-4 text-sm outline-none focus:border-primary/70"
              dir="ltr"
            />
            {authError && <p className="mt-2 text-center text-xs font-bold text-red-400">رمز الوصول غير صحيح</p>}
            <button
              type="submit"
              disabled={loading}
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
              دخول البوابة
            </button>
          </motion.form>
        ) : (
          <>
            {/* الإحصاءات */}
            {data && (
              <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-2xl border border-primary/25 bg-card/50 p-3.5 text-center">
                  <p className="text-2xl font-black tabular-nums text-foreground" dir="ltr">{data.stats.demoTotal}</p>
                  <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">حالات تجريبية</p>
                </div>
                <div className="rounded-2xl border border-amber-400/30 bg-amber-400/8 p-3.5 text-center">
                  <p className="flex items-center justify-center gap-1.5 text-2xl font-black tabular-nums text-amber-200" dir="ltr">
                    <Lock className="size-4" aria-hidden /> {data.stats.realReferrals}
                  </p>
                  <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">إحالات حقيقية — مقفلة حتى تفعيل التعاون</p>
                </div>
                <div className="rounded-2xl border border-primary/25 bg-card/50 p-3.5 text-center">
                  <p className="text-2xl font-black tabular-nums text-foreground" dir="ltr">{data.stats.platformReports}</p>
                  <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">بلاغات المنصة إجمالاً</p>
                </div>
                <div className="rounded-2xl border border-primary/25 bg-card/50 p-3.5 text-center">
                  <p className="text-2xl font-black tabular-nums text-foreground" dir="ltr">{data.stats.byStatus["processing"] ?? 0}</p>
                  <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">قيد المعالجة (تجريبي)</p>
                </div>
              </div>
            )}

            {/* فلاتر المراحل الثمانية */}
            <div className="mt-5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-all ${
                  statusFilter === "all" ? "border-primary/50 bg-primary/15 text-amber-200" : "border-transparent text-muted-foreground hover:bg-primary/10"
                }`}
              >
                الكل
              </button>
              {data?.statuses.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStatusFilter(s.id)}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-all ${
                    statusFilter === s.id ? "border-primary/50 bg-primary/15 text-amber-200" : "border-transparent text-muted-foreground hover:bg-primary/10"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* قائمة الحالات */}
            <div className="mt-4 space-y-2.5">
              {loading && !data ? (
                <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> جارٍ التحميل…
                </p>
              ) : filtered.length === 0 ? (
                <p className="rounded-2xl border border-border bg-card/40 py-10 text-center text-sm text-muted-foreground">
                  لا حالات في هذه المرحلة
                </p>
              ) : (
                filtered.map((c) => {
                  const open = openId === c.id;
                  return (
                    <div key={c.id} className="overflow-hidden rounded-2xl border border-primary/25 bg-card/50">
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : c.id)}
                        aria-expanded={open}
                        className="flex w-full items-start justify-between gap-3 p-4 text-start"
                      >
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-black text-foreground">
                            <span className="font-mono text-xs text-primary" dir="ltr">{c.refCode}</span>
                            {c.title}
                          </p>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {c.category}{c.platform ? ` • ${c.platform}` : ""} • المراجع: {c.assignedReviewer ?? "غير مسند"}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PRIORITY_META[c.priority]?.cls ?? PRIORITY_META.medium.cls}`}>
                            {PRIORITY_META[c.priority]?.label ?? c.priority}
                          </span>
                          <span className="rounded-full border border-border px-2.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                            {statusMeta.get(c.status) ?? c.status}
                          </span>
                        </div>
                      </button>

                      {open && (
                        <div className="border-t border-primary/15 p-4">
                          {/* دفتر الأحداث */}
                          <p className="flex items-center gap-1.5 text-xs font-black text-foreground">
                            <ClipboardList className="size-4 text-primary" aria-hidden /> دفتر أحداث الحالة
                          </p>
                          <ol className="mt-2 space-y-1.5 border-s-2 border-primary/20 ps-4">
                            {c.timeline.map((t, i) => (
                              <li key={i} className="text-[11px] leading-relaxed text-muted-foreground">
                                <span className="font-bold text-foreground/80">{t.label}</span>
                                <span className="ms-2 font-mono text-[10px] text-muted-foreground/60" dir="ltr">
                                  {new Date(t.at).toLocaleString("ar-EG")}
                                </span>
                              </li>
                            ))}
                          </ol>

                          {/* تغيير المرحلة + إسناد المراجع */}
                          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                            <label className="block">
                              <span className="mb-1 block text-[11px] font-black text-foreground/80">نقل المرحلة</span>
                              <select
                                value={c.status}
                                onChange={(e) => patchCase(c.refCode, { status: e.target.value })}
                                disabled={saving}
                                className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-xs outline-none focus:border-primary/60"
                              >
                                {data?.statuses.map((s) => (
                                  <option key={s.id} value={s.id}>{s.label}</option>
                                ))}
                              </select>
                            </label>
                            <label className="block">
                              <span className="mb-1 flex items-center gap-1 text-[11px] font-black text-foreground/80">
                                <UserCog className="size-3.5 text-primary" aria-hidden /> المراجع المكلف
                              </span>
                              <select
                                value={c.assignedReviewer ?? ""}
                                onChange={(e) => patchCase(c.refCode, { assignedReviewer: e.target.value })}
                                disabled={saving}
                                className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-xs outline-none focus:border-primary/60"
                              >
                                <option value="">غير مسند</option>
                                {REVIEWERS.map((r) => (
                                  <option key={r} value={r}>{r}</option>
                                ))}
                              </select>
                            </label>
                          </div>

                          {/* ملاحظات المراجعين */}
                          <p className="mt-4 flex items-center gap-1.5 text-xs font-black text-foreground">
                            <StickyNote className="size-4 text-primary" aria-hidden /> ملاحظات داخلية
                          </p>
                          {c.notes.length > 0 && (
                            <ul className="mt-2 space-y-1.5">
                              {c.notes.map((n, i) => (
                                <li key={i} className="rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                                  <span className="font-bold text-foreground/80">{n.author}:</span> {n.text}
                                  <span className="ms-2 font-mono text-[10px] text-muted-foreground/50" dir="ltr">{new Date(n.at).toLocaleDateString("ar-EG")}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="mt-2 flex gap-2">
                            <input
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                              placeholder="أضف ملاحظة داخلية…"
                              maxLength={1000}
                              className="h-10 flex-1 rounded-lg border border-primary/25 bg-background px-3 text-xs outline-none focus:border-primary/60"
                            />
                            <button
                              type="button"
                              onClick={() => noteDraft.trim() && patchCase(c.refCode, { note: noteDraft.trim() })}
                              disabled={saving || !noteDraft.trim()}
                              className="rounded-lg bg-primary/15 px-4 text-xs font-extrabold text-amber-200 hover:bg-primary/25 disabled:opacity-40"
                            >
                              حفظ
                            </button>
                          </div>

                          {/* التواصل مع صاحب البلاغ */}
                          <p className="mt-4 flex items-center gap-1.5 text-xs font-black text-foreground">
                            <MessageSquareText className="size-4 text-primary" aria-hidden /> تواصل مع صاحب البلاغ (يظهر له في متابعة البلاغ عند الربط)
                          </p>
                          {c.comms.length > 0 && (
                            <ul className="mt-2 space-y-1.5">
                              {c.comms.map((m, i) => (
                                <li key={i} className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                                  <span className="font-bold text-foreground/80">{m.author} ({m.channel}):</span> {m.text}
                                  <span className="ms-2 font-mono text-[10px] text-muted-foreground/50" dir="ltr">{new Date(m.at).toLocaleDateString("ar-EG")}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="mt-2 flex gap-2">
                            <input
                              value={commDraft}
                              onChange={(e) => setCommDraft(e.target.value)}
                              placeholder="رسالة لصاحب البلاغ… (تجريبي)"
                              maxLength={2000}
                              className="h-10 flex-1 rounded-lg border border-primary/25 bg-background px-3 text-xs outline-none focus:border-primary/60"
                            />
                            <button
                              type="button"
                              onClick={() => commDraft.trim().length >= 2 && patchCase(c.refCode, { comm: { channel: "رسالة داخل المنصة", text: commDraft.trim() } })}
                              disabled={saving || commDraft.trim().length < 2}
                              className="rounded-lg bg-primary/15 px-4 text-xs font-extrabold text-amber-200 hover:bg-primary/25 disabled:opacity-40"
                            >
                              إرسال
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* أزرار عامة */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => load(keyRef.current)}
                className="flex items-center gap-1.5 rounded-lg border border-border px-3.5 py-2 text-xs font-bold text-muted-foreground hover:text-foreground"
              >
                <RefreshCcw className="size-3.5" aria-hidden /> تحديث القائمة
              </button>
              <a
                href="/"
                className="flex items-center gap-1.5 text-xs font-bold text-primary hover:text-amber-200"
              >
                <ExternalLink className="size-3.5" aria-hidden /> عودة إلى منصة درعك
              </a>
            </div>

            {/* حدود الوضع التجريبي — صادقة */}
            <div className="mt-6 rounded-xl border border-amber-400/30 bg-amber-400/8 p-4 text-[11px] leading-relaxed text-amber-200/90">
              <p className="flex items-center gap-1.5 font-black">
                <AlertOctagon className="size-4" aria-hidden /> حدود النسخة التجريبية
              </p>
              <ul className="mt-2 space-y-1">
                <li>• لا يوجد اتصال حي بأي جهة أمنية — الإحالة الرسمية معلقة حتى عقد الشراكة وتوثيق إجراءات التشغيل الآمنة.</li>
                <li>• حالات العرض اصطناعية بالكامل، والإحالات الحقيقية المسجلة بموافقة أصحابها معلقة التفاصيل حتى التفعيل.</li>
                <li>• التواصل المكتوب هنا لا يصل لأصحاب البلاغات في هذه النسخة — يُفعّل الربط مع تتبع البلاغ عند التشغيل الرسمي.</li>
              </ul>
            </div>
          </>
        )}

        <p className="mt-10 flex items-center justify-center gap-2 text-[10px] font-bold text-muted-foreground/60">
          <ShieldCheck className="size-3.5" aria-hidden />
          درعك CYBER GUARD — بوابة الجهات (تجريبي)
        </p>
      </div>
    </div>
  );
}
