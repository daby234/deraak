"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  ScrollText,
  Search,
  ShieldOff,
  ShieldPlus,
  Trash2,
  UserMinus,
  UserPlus,
  UserRoundPlus,
  X,
} from "lucide-react";

/**
 * إدارة الفريق والصلاحيات — v3.4.1: وحدة لوحة المالك حصراً.
 * - كل إجراء يُنفَّذ خادمياً عبر /api/owner/team/* — الواجهة لا تقرر شيئاً،
 *   والرفض الخادمي يُعرض كما هو (401/403/409/429) برسالة صادقة.
 * - الإجراءات الحساسة (تغيير دور، تعليق، إبطال جلسات، إلغاء دعوة) تمر بنافذة
 *   تأكيد صريحة — التعليق يشترط سبباً يُوثَّق في سجل التغييرات.
 * - رابط الدعوة يُعرض مرة واحدة بلا استرجاع — تحذير صريح للنسخ فوراً.
 * - لا كلمات مرور ولا أسرار TOTP ولا رموز استرداد تُعرض هنا إطلاقاً.
 */

interface Member {
  id: string;
  name: string;
  username: string | null;
  role: string;
  status: string;
  promotedAt: string | null;
  totpEnabled: boolean;
  lastActivity: string | null;
  memberSince: string;
}

interface Invite {
  id: string;
  role: string;
  targetUsername: string;
  note: string | null;
  createdAt: string;
  expiresAt: string;
}

interface Candidate {
  id: string;
  name: string;
  username: string | null;
  status: string;
  memberSince: string;
}

interface TeamEvent {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

/** شكل ردّ API العام — حقول إضافية تُقرأ بأمان */
interface ApiReply {
  ok?: boolean;
  error?: string;
  inviteUrl?: string;
  invite?: { targetUsername: string };
  [key: string]: unknown;
}

const ROLE_LABELS: Record<string, string> = {
  admin: "مدير",
  moderator: "مشرف",
  user: "مستخدم",
};

const STATUS_LABELS: Record<string, string> = {
  active: "نشط",
  suspended: "معلّق",
  banned: "محظور",
};

const EVENT_LABELS: Record<string, string> = {
  "team-invite-created": "إنشاء دعوة",
  "team-invite-accepted": "قبول دعوة",
  "team-invite-cancelled": "إلغاء دعوة",
  "team-role-change": "تغيير دور",
  "team-access-suspended": "تعليق وصول إداري",
  "team-access-resumed": "استئناف وصول إداري",
  "team-sessions-revoked": "إبطال جلسات عضو",
};

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—";

function badgeCls(ok: boolean) {
  return `rounded-lg px-2 py-0.5 text-[10px] font-black ${ok ? "bg-primary/15 text-primary" : "bg-red-500/15 text-red-300"}`;
}

/* ═══ نافذة تأكيد الإجراءات الحساسة ═══ */
function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  requireReason,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  requireReason?: boolean;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label={title} dir="rtl">
      <div className="w-full max-w-sm rounded-3xl border border-primary/30 bg-[#141109] p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className={`text-sm font-black ${danger ? "text-red-300" : "text-foreground"}`}>{title}</h3>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="text-muted-foreground hover:text-foreground">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <p className="mt-3 text-xs font-bold leading-relaxed text-muted-foreground">{body}</p>
        {requireReason && (
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="سبب التعليق (يُوثَّق في السجل)"
            aria-label="سبب التعليق"
            className="mt-3 h-10 w-full rounded-xl border border-primary/30 bg-black/40 px-3 text-xs font-bold text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none"
          />
        )}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            disabled={busy || (requireReason === true && reason.trim().length < 3)}
            onClick={() => onConfirm(reason.trim())}
            className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border text-xs font-black disabled:opacity-50 ${
              danger ? "border-red-500/50 bg-red-500/15 text-red-300 hover:bg-red-500/25" : "border-primary/60 bg-primary/15 text-primary hover:bg-primary/25"
            }`}
          >
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {confirmLabel}
          </button>
          <button type="button" onClick={onClose} className="h-10 rounded-xl border border-primary/25 px-4 text-xs font-black text-muted-foreground hover:bg-primary/5">
            تراجع
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══ الوحدة الرئيسية ═══ */
export function TeamAdmin() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // نموذج الدعوة
  const [invRole, setInvRole] = useState("moderator");
  const [invUsername, setInvUsername] = useState("");
  const [invNote, setInvNote] = useState("");
  const [invBusy, setInvBusy] = useState(false);
  const [invLink, setInvLink] = useState<string | null>(null);
  const [invMsg, setInvMsg] = useState<string | null>(null);
  const [invError, setInvError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // بحث مرشحي الترقية
  const [candQ, setCandQ] = useState("");
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [candBusy, setCandBusy] = useState(false);
  const [candMsg, setCandMsg] = useState<string | null>(null);

  // سجل التغييرات
  const [events, setEvents] = useState<TeamEvent[] | null>(null);
  const [evTotal, setEvTotal] = useState(0);
  const [evNext, setEvNext] = useState<number | null>(null);
  const [evLoading, setEvLoading] = useState(false);

  // نافذة التأكيد الموحدة
  const [dialog, setDialog] = useState<null | {
    kind: "demote" | "suspend" | "resume" | "revokeSessions" | "cancelInvite" | "promote";
    target: Member | Candidate | Invite;
    role?: string;
  }>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const loadMembers = useCallback(
    async (p: number, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ mode: "team", page: String(p), roleFilter, statusFilter });
        if (q.trim()) params.set("q", q.trim());
        const res = await fetch(`/api/owner/team/members?${params}`, { cache: "no-store", signal });
        const data = (await res.json().catch(() => null)) as
          | { members?: Member[]; invites?: Invite[]; total?: number; pages?: number; error?: string }
          | null;
        if (signal?.aborted) return;
        if (!res.ok || !data?.members) {
          setError(res.status === 401 ? "الجلسة غير صالحة — أعد الدخول عبر البوابة" : (data?.error ?? "تعذر جلب الفريق"));
          setMembers(null);
          return;
        }
        setMembers(data.members);
        setInvites(data.invites ?? []);
        setTotal(data.total ?? 0);
        setPages(data.pages ?? 1);
        setPage(p);
      } catch {
        if (!signal?.aborted) setError("تعذر الاتصال — أعد المحاولة");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [roleFilter, statusFilter, q]
  );

  const loadAudit = useCallback(async (offset: number, append: boolean, signal?: AbortSignal) => {
    if (append) setEvLoading(true);
    else setEvents(null);
    try {
      const res = await fetch(`/api/owner/team/audit?limit=20&offset=${offset}`, { cache: "no-store", signal });
      const data = (await res.json().catch(() => null)) as
        | { events?: TeamEvent[]; total?: number; nextOffset?: number | null }
        | null;
      if (signal?.aborted) return;
      if (!res.ok || !data?.events) {
        setEvents([]);
        return;
      }
      setEvents((prev) => (append ? [...(prev ?? []), ...(data.events ?? [])] : (data.events ?? [])));
      setEvTotal(data.total ?? 0);
      setEvNext(data.nextOffset ?? null);
    } catch {
      if (!signal?.aborted) setEvents([]);
    } finally {
      if (!signal?.aborted) setEvLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void loadMembers(1, controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [loadMembers]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void loadAudit(0, false, controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [loadAudit]);

  function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: ApiReply | null }> {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(
      async (res) => ({ ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as ApiReply | null })
    );
  }

  function flashMsg(m: string) {
    setFlash(m);
    setTimeout(() => setFlash(null), 5000);
  }

  async function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    if (invBusy) return;
    setInvBusy(true);
    setInvLink(null);
    setInvMsg(null);
    setInvError(null);
    setCopied(false);
    try {
      const { ok, data } = await post("/api/owner/team/invite", { role: invRole, username: invUsername.trim(), note: invNote.trim() || undefined });
      if (ok && data?.ok && typeof data.inviteUrl === "string") {
        setInvLink(data.inviteUrl);
        setInvMsg(`أُنشئت دعوة ${ROLE_LABELS[invRole] ?? invRole} للمعرف «${data.invite?.targetUsername ?? invUsername.trim()}»`);
        setInvUsername("");
        setInvNote("");
        await loadMembers(page);
        await loadAudit(0, false);
      } else {
        setInvError(data?.error ?? "تعذر إنشاء الدعوة");
      }
    } catch {
      setInvError("تعذر الاتصال — أعد المحاولة");
    } finally {
      setInvBusy(false);
    }
  }

  async function searchCandidates(term: string) {
    if (term.trim().length < 2) return;
    setCandBusy(true);
    setCands(null);
    setCandMsg(null);
    try {
      const params = new URLSearchParams({ mode: "candidates", q: term.trim() });
      const res = await fetch(`/api/owner/team/members?${params}`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { candidates?: Candidate[]; error?: string } | null;
      if (!res.ok) {
        setCandMsg(data?.error ?? "تعذر البحث");
        return;
      }
      setCands(data?.candidates ?? []);
    } catch {
      setCandMsg("تعذر الاتصال");
    } finally {
      setCandBusy(false);
    }
  }

  async function runDialogAction(reason: string) {
    if (!dialog) return;
    setDialogBusy(true);
    try {
      const { kind, target, role } = dialog;
      let resp: { ok: boolean; status: number; data: ApiReply | null } = { ok: false, status: 0, data: null };
      const t = target as { id: string; username?: string | null; targetUsername?: string };
      const name = t.username ?? t.targetUsername ?? "";
      if (kind === "promote") {
        resp = await post("/api/owner/team/role", { userId: t.id, role, reason: reason || undefined });
      } else if (kind === "demote") {
        resp = await post("/api/owner/team/role", { userId: t.id, role: "user", reason: reason || undefined });
      } else if (kind === "suspend") {
        resp = await post("/api/owner/team/suspend", { userId: t.id, action: "suspend", reason });
      } else if (kind === "resume") {
        resp = await post("/api/owner/team/suspend", { userId: t.id, action: "resume" });
      } else if (kind === "revokeSessions") {
        resp = await post("/api/owner/team/sessions", { userId: t.id });
      } else if (kind === "cancelInvite") {
        resp = await post("/api/owner/team/invite/cancel", { inviteId: t.id });
      }
      if (resp.ok && resp.data?.ok) {
        flashMsg("تم الإجراء — حُدّث السجل وأُبطلت الجلسات ذات الصلة");
        setDialog(null);
        await loadMembers(page);
        await loadAudit(0, false);
        if (kind === "promote") {
          setCands(null);
          setCandQ("");
        }
      } else {
        flashMsg(resp.data?.error ?? `تعذر تنفيذ الإجراء (${resp.status})`);
      }
    } catch {
      flashMsg("تعذر الاتصال — أعد المحاولة");
    } finally {
      setDialogBusy(false);
    }
  }

  function dialogProps(): { title: string; body: string; confirmLabel: string; danger: boolean; requireReason: boolean } | null {
    if (!dialog) return null;
    const t = dialog.target as { id: string; username?: string | null; targetUsername?: string; role?: string };
    const name = t.username ?? t.targetUsername ?? "";
    switch (dialog.kind) {
      case "promote":
        return {
          title: `ترقية «${name}» إلى ${ROLE_LABELS[dialog.role ?? ""]}`,
          body: "سيُمنح الدور فوراً وتُبطل كل جلساته — عودته عبر الدخول تُلزمه بتهيئة التحقق بخطوتين الإلزامي قبل أي وصول إشرافي.",
          confirmLabel: "ترقية",
          danger: false,
          requireReason: false,
        };
      case "demote":
        return {
          title: `تخفيض «${name}» إلى مستخدم عادي`,
          body: "سيُسحب دوره الإشرافي نهائياً وتُبطل كل جلساته فوراً — يبقى حسابه كعضو عادي. يُوثَّق الإجراء في سجل التغييرات.",
          confirmLabel: "تخفيض الصلاحية",
          danger: true,
          requireReason: false,
        };
      case "suspend":
        return {
          title: `تعليق الوصول الإداري لـ«${name}»`,
          body: "يبقى دوره محفوظاً لكن كل وصول إشرافي يتوقف فوراً وتُبطل جلساته. السبب إلزامي ويظهر في سجل التغييرات.",
          confirmLabel: "تعليق الوصول",
          danger: true,
          requireReason: true,
        };
      case "resume":
        return {
          title: `استئناف الوصول الإداري لـ«${name}»`,
          body: "تعود حالته نشطاً فيعيد ممارسة صلاحيات دوره الحالية (مع اشتراط TOTP كما هو دائماً).",
          confirmLabel: "استئناف",
          danger: false,
          requireReason: false,
        };
      case "revokeSessions":
        return {
          title: `إبطال كل جلسات «${name}»`,
          body: "سيُخرج من كل أجهزته فوراً — يعود عبر تسجيل الدخول المعتاد بتحقق TOTP.",
          confirmLabel: "إبطال الجلسات",
          danger: true,
          requireReason: false,
        };
      case "cancelInvite":
        return {
          title: `إلغاء دعوة «${name}»`,
          body: "الرابط الحالي يصير عديم القيمة نهائياً حتى لو لم يُستهلك بعد.",
          confirmLabel: "إلغاء الدعوة",
          danger: true,
          requireReason: false,
        };
    }
    return null;
  }

  const dp = dialogProps();

  return (
    <div dir="rtl" className="space-y-6">
      {flash && (
        <p className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300" role="status">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {flash}
        </p>
      )}

      {/* ═══ دعوة عضو جديد ═══ */}
      <section className="rounded-2xl border border-primary/20 bg-card/40 p-4" aria-label="دعوة عضو جديد">
        <div className="flex items-center gap-2">
          <UserRoundPlus className="size-4 text-primary" aria-hidden />
          <h3 className="text-sm font-black text-foreground">دعوة عضو جديد</h3>
        </div>
        <p className="mt-1 text-[11px] font-bold leading-relaxed text-muted-foreground">
          دعوة وحيدة الاستخدام مرتبطة بحساب مستهدف موجود — اطلب من العضو إنشاء حسابه أولاً ثم أدخل معرفه هنا (الاسم وحده ليس إثبات هوية). رابط الدعوة يظهر لك مرة واحدة فحسب: انسخه وأرسله للعضو بنفسك — لا بريد ولا نشر في أي سجل.
        </p>
        <form onSubmit={submitInvite} className="mt-3 grid gap-2.5 sm:grid-cols-4">
          <select value={invRole} onChange={(e) => setInvRole(e.target.value)} aria-label="الدور الممنوح" className="h-11 rounded-xl border border-primary/30 bg-black/40 px-2 text-xs font-bold text-foreground focus:outline-none">
            <option value="moderator">مشرف مراجعة</option>
            <option value="admin">مدير المنصة</option>
          </select>
          <input
            type="text"
            value={invUsername}
            onChange={(e) => setInvUsername(e.target.value)}
            placeholder="المعرف المستهدف (3-32 لاتيني)"
            dir="ltr"
            aria-label="المعرف المستهدف"
            className="h-11 rounded-xl border border-primary/30 bg-black/40 px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none sm:col-span-2"
          />
          <button type="submit" disabled={invBusy || invUsername.trim().length < 3} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary/15 text-xs font-black text-primary hover:bg-primary/25 disabled:opacity-50">
            {invBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserPlus className="size-4" aria-hidden />}
            إنشاء الدعوة
          </button>
          <input
            type="text"
            value={invNote}
            onChange={(e) => setInvNote(e.target.value)}
            maxLength={140}
            placeholder="ملاحظة للمالك (اختياري) — مثال: مسؤول التوثيق"
            aria-label="ملاحظة اختيارية"
            className="h-11 rounded-xl border border-primary/30 bg-black/40 px-3 text-xs font-bold text-foreground placeholder:text-muted-foreground/50 focus:border-primary/60 focus:outline-none sm:col-span-4"
          />
        </form>
        {invError && <p role="alert" className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300">{invError}</p>}
        {invMsg && !invLink && <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300">{invMsg}</p>}
        {invLink && (
          <div className="mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-black text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
              انسخ الرابط الآن — يُعرض مرة واحدة ولن يسترجع أبداً:
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input type="text" readOnly value={invLink} dir="ltr" aria-label="رابط الدعوة" className="h-10 flex-1 rounded-xl border border-amber-500/30 bg-black/50 px-3 font-mono text-[11px] text-amber-200 focus:outline-none" />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invLink);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-xs font-black text-amber-300 hover:bg-amber-500/25"
              >
                <Copy className="size-3.5" aria-hidden />
                {copied ? "نُسخ ✓" : "نسخ"}
              </button>
            </div>
            <p className="mt-2 text-[10px] font-bold leading-relaxed text-muted-foreground">
              المدعو يفتح الرابط، يسجل الدخول بالمعرف المستهدف الذي تربط به الدعوة حصراً، ثم يقبل — بعده يُلزم بتهيئة التحقق بخطوتين عند دخوله الأول.
            </p>
          </div>
        )}
      </section>

      {/* ═══ الدعوات المعلقة ═══ */}
      {invites.length > 0 && (
        <section className="rounded-2xl border border-primary/20 bg-card/40 p-4" aria-label="الدعوات المعلقة">
          <h3 className="text-sm font-black text-foreground">الدعوات المعلقة ({new Intl.NumberFormat("ar-EG").format(invites.length)})</h3>
          <ul className="mt-3 space-y-2">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/15 bg-black/25 p-3">
                <div className="min-w-0">
                  <p className="text-xs font-black text-foreground">
                    <span className="font-mono" dir="ltr">{i.targetUsername}</span>
                    <span className={`mx-2 rounded-lg px-2 py-0.5 text-[10px] font-black bg-primary/15 text-primary`}>{ROLE_LABELS[i.role] ?? i.role}</span>
                  </p>
                  <p className="mt-1 text-[10px] font-bold text-muted-foreground">
                    أُنشئت {fmt(i.createdAt)} — تنتهي {fmt(i.expiresAt)}
                    {i.note ? ` — ${i.note}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "cancelInvite", target: i })}
                  className="flex h-9 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-[11px] font-black text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  إلغاء
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ═══ أعضاء الفريق ═══ */}
      <section className="rounded-2xl border border-primary/20 bg-card/40 p-4" aria-label="أعضاء الفريق">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-foreground">أعضاء الفريق الإشرافي ({new Intl.NumberFormat("ar-EG").format(total)})</h3>
          <button type="button" onClick={() => void loadMembers(1)} className="flex h-9 items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 text-[11px] font-black text-primary hover:bg-primary/20">
            <RefreshCw className="size-3.5" aria-hidden />
            تحديث
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void loadMembers(1)}
            placeholder="بحث بالاسم أو المعرف…"
            aria-label="بحث في الفريق"
            className="h-9 flex-1 min-w-40 rounded-xl border border-primary/30 bg-black/40 px-3 text-xs font-bold text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
          />
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label="ترشيح الدور" className="h-9 rounded-xl border border-primary/30 bg-black/40 px-2 text-xs font-bold text-foreground focus:outline-none">
            <option value="all">كل الأدوار</option>
            <option value="admin">مدير</option>
            <option value="moderator">مشرف</option>
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="ترشيح الحالة" className="h-9 rounded-xl border border-primary/30 bg-black/40 px-2 text-xs font-bold text-foreground focus:outline-none">
            <option value="all">كل الحالات</option>
            <option value="active">نشط</option>
            <option value="suspended">معلّق</option>
            <option value="banned">محظور</option>
          </select>
        </div>

        {loading && members === null ? (
          <div className="flex justify-center py-8" role="status" aria-label="جارٍ التحميل">
            <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
          </div>
        ) : error ? (
          <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-center">
            <AlertTriangle className="mx-auto size-5 text-red-400" aria-hidden />
            <p className="mt-2 text-xs font-bold text-red-300">{error}</p>
          </div>
        ) : (members ?? []).length === 0 ? (
          <p className="mt-3 rounded-xl border border-primary/15 bg-black/25 p-4 text-center text-xs font-bold text-muted-foreground">
            لا أعضاء إشرافيين بعد — استخدم «دعوة عضو جديد» أو ابحث عن مستخدم قائم للترقية أدناه.
          </p>
        ) : (
          <>
            {/* جدول الحاسوب */}
            <div className="mt-3 hidden overflow-x-auto md:block">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-primary/20 text-[10px] font-black text-muted-foreground">
                    <th className="px-2 py-2">العضو</th>
                    <th className="px-2 py-2">الدور</th>
                    <th className="px-2 py-2">الحالة</th>
                    <th className="px-2 py-2">2FA</th>
                    <th className="px-2 py-2">التعيين</th>
                    <th className="px-2 py-2">آخر نشاط</th>
                    <th className="px-2 py-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {(members ?? []).map((m) => (
                    <tr key={m.id} className="border-b border-primary/10 align-middle">
                      <td className="px-2 py-2.5">
                        <p className="font-black text-foreground">{m.name}</p>
                        <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">@{m.username ?? "—"}</p>
                      </td>
                      <td className="px-2 py-2.5"><span className={badgeCls(true)}>{ROLE_LABELS[m.role] ?? m.role}</span></td>
                      <td className="px-2 py-2.5"><span className={badgeCls(m.status === "active")}>{STATUS_LABELS[m.status] ?? m.status}</span></td>
                      <td className="px-2 py-2.5"><span className={badgeCls(m.totpEnabled)}>{m.totpEnabled ? "مفعّل" : "غير مفعّل"}</span></td>
                      <td className="px-2 py-2.5 text-[10px] font-bold text-muted-foreground">{fmt(m.promotedAt)}</td>
                      <td className="px-2 py-2.5 text-[10px] font-bold text-muted-foreground">{fmt(m.lastActivity)}</td>
                      <td className="px-2 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={() => setDialog({ kind: "demote", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2 text-[10px] font-black text-red-300 hover:bg-red-500/20">
                            <UserMinus className="size-3" aria-hidden />تخفيض
                          </button>
                          {m.status === "suspended" ? (
                            <button type="button" onClick={() => setDialog({ kind: "resume", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 text-[10px] font-black text-emerald-300 hover:bg-emerald-500/20">
                              <ShieldPlus className="size-3" aria-hidden />استئناف
                            </button>
                          ) : (
                            m.status === "active" && (
                              <button type="button" onClick={() => setDialog({ kind: "suspend", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 text-[10px] font-black text-amber-300 hover:bg-amber-500/20">
                                <ShieldOff className="size-3" aria-hidden />تعليق
                              </button>
                            )
                          )}
                          <button type="button" onClick={() => setDialog({ kind: "revokeSessions", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 text-[10px] font-black text-primary hover:bg-primary/20">
                            <X className="size-3" aria-hidden />جلسات
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* بطاقات الجوال */}
            <ul className="mt-3 space-y-2 md:hidden">
              {(members ?? []).map((m) => (
                <li key={m.id} className="rounded-xl border border-primary/15 bg-black/25 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-foreground">{m.name}</p>
                      <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">@{m.username ?? "—"}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1">
                      <span className={badgeCls(true)}>{ROLE_LABELS[m.role] ?? m.role}</span>
                      <span className={badgeCls(m.status === "active")}>{STATUS_LABELS[m.status] ?? m.status}</span>
                      <span className={badgeCls(m.totpEnabled)}>{m.totpEnabled ? "2FA" : "بلا 2FA"}</span>
                    </div>
                  </div>
                  <p className="mt-2 text-[10px] font-bold text-muted-foreground">التعيين {fmt(m.promotedAt)} — آخر نشاط {fmt(m.lastActivity)}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setDialog({ kind: "demote", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2 text-[10px] font-black text-red-300">
                      <UserMinus className="size-3" aria-hidden />تخفيض
                    </button>
                    {m.status === "suspended" ? (
                      <button type="button" onClick={() => setDialog({ kind: "resume", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 text-[10px] font-black text-emerald-300">
                        <ShieldPlus className="size-3" aria-hidden />استئناف
                      </button>
                    ) : (
                      m.status === "active" && (
                        <button type="button" onClick={() => setDialog({ kind: "suspend", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 text-[10px] font-black text-amber-300">
                          <ShieldOff className="size-3" aria-hidden />تعليق
                        </button>
                      )
                    )}
                    <button type="button" onClick={() => setDialog({ kind: "revokeSessions", target: m })} className="flex h-8 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 text-[10px] font-black text-primary">
                      <X className="size-3" aria-hidden />جلسات
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            {pages > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3">
                <button type="button" disabled={page <= 1} onClick={() => void loadMembers(page - 1)} className="h-9 rounded-xl border border-primary/40 bg-primary/10 px-4 text-xs font-black text-primary disabled:opacity-40">السابق</button>
                <span className="text-[11px] font-bold text-muted-foreground">{new Intl.NumberFormat("ar-EG").format(page)} / {new Intl.NumberFormat("ar-EG").format(pages)}</span>
                <button type="button" disabled={page >= pages} onClick={() => void loadMembers(page + 1)} className="h-9 rounded-xl border border-primary/40 bg-primary/10 px-4 text-xs font-black text-primary disabled:opacity-40">التالي</button>
              </div>
            )}
          </>
        )}
      </section>

      {/* ═══ ترقية مستخدم قائم ═══ */}
      <section className="rounded-2xl border border-primary/20 bg-card/40 p-4" aria-label="ترقية مستخدم قائم">
        <div className="flex items-center gap-2">
          <BadgeCheck className="size-4 text-primary" aria-hidden />
          <h3 className="text-sm font-black text-foreground">ترقية مستخدم قائم</h3>
        </div>
        <p className="mt-1 text-[11px] font-bold leading-relaxed text-muted-foreground">ابحث بالاسم أو المعرف بين الحسابات العادية — الترقية تتطلب تأكيداً صريحاً وتُبطل جلسات الحساب فوراً.</p>
        <div className="mt-3 flex gap-2">
          <input
            type="search"
            value={candQ}
            onChange={(e) => setCandQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void searchCandidates(candQ)}
            placeholder="اسم أو معرف المستخدم…"
            aria-label="بحث مستخدم للترقية"
            className="h-10 flex-1 rounded-xl border border-primary/30 bg-black/40 px-3 text-xs font-bold text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
          />
          <button type="button" onClick={() => void searchCandidates(candQ)} disabled={candBusy || candQ.trim().length < 2} className="flex h-10 items-center gap-1.5 rounded-xl border border-primary/50 bg-primary/15 px-4 text-xs font-black text-primary hover:bg-primary/25 disabled:opacity-50">
            {candBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
            بحث
          </button>
        </div>
        {candMsg && <p className="mt-2 text-[11px] font-bold text-amber-300">{candMsg}</p>}
        {cands && (
          <ul className="mt-3 space-y-2">
            {cands.length === 0 && <li className="rounded-xl border border-primary/15 bg-black/25 p-3 text-center text-xs font-bold text-muted-foreground">لا نتائج مطابقة</li>}
            {cands.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/15 bg-black/25 p-3">
                <div className="min-w-0">
                  <p className="text-xs font-black text-foreground">{c.name}</p>
                  <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">@{c.username ?? "—"}</p>
                </div>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => setDialog({ kind: "promote", target: c, role: "moderator" })} className="flex h-8 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[10px] font-black text-primary hover:bg-primary/20">
                    <UserPlus className="size-3" aria-hidden />مشرف
                  </button>
                  <button type="button" onClick={() => setDialog({ kind: "promote", target: c, role: "admin" })} className="flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 text-[10px] font-black text-amber-300 hover:bg-amber-500/20">
                    <UserRoundPlus className="size-3" aria-hidden />مدير
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ═══ سجل التغييرات ═══ */}
      <section className="rounded-2xl border border-primary/20 bg-card/40 p-4" aria-label="سجل تغييرات الفريق">
        <div className="flex items-center gap-2">
          <ScrollText className="size-4 text-primary" aria-hidden />
          <h3 className="text-sm font-black text-foreground">سجل التغييرات ({new Intl.NumberFormat("ar-EG").format(evTotal)})</h3>
        </div>
        <p className="mt-1 text-[11px] font-bold leading-relaxed text-muted-foreground">كل إجراءات الفريق موثقة بفاعلها والنتيجة — للقراءة فقط، ولا يعدّلها أي مسار.</p>
        <ul className="mt-3 space-y-2">
          {(events ?? []).length === 0 && (
            <li className="rounded-xl border border-primary/15 bg-black/25 p-4 text-center text-xs font-bold text-muted-foreground">لا أحداث بعد</li>
          )}
          {(events ?? []).map((e) => (
            <li key={e.id} className="rounded-xl border border-primary/15 bg-black/25 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-foreground">{EVENT_LABELS[e.action] ?? e.action}</span>
                <span className="text-[10px] font-bold text-muted-foreground/70">{fmt(e.createdAt)}</span>
              </div>
              {Object.keys(e.meta).length > 0 && (
                <p className="mt-1 break-all font-mono text-[10px] leading-relaxed text-muted-foreground/70">{JSON.stringify(e.meta)}</p>
              )}
            </li>
          ))}
        </ul>
        {evNext !== null && (
          <button type="button" onClick={() => void loadAudit(evNext, true)} disabled={evLoading} className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 text-xs font-black text-primary hover:bg-primary/20 disabled:opacity-50">
            {evLoading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ScrollText className="size-4" aria-hidden />}
            تحميل المزيد
          </button>
        )}
      </section>

      {dialog && dp && (
        <ConfirmDialog
          title={dp.title}
          body={dp.body}
          confirmLabel={dp.confirmLabel}
          danger={dp.danger}
          requireReason={dp.requireReason}
          busy={dialogBusy}
          onConfirm={(reason) => void runDialogAction(reason)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
