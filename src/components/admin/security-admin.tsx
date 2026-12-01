"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  ChevronLeft,
  Clock,
  Copy,
  Eye,
  Gavel,
  Loader2,
  MessageSquareQuote,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  UserCog,
} from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";

/**
 * لوحة الأمن والإشراف — v3.3 للأدوار المصرّحة (moderator/admin) حصراً:
 * المستخدمون والإجراءات المعللة، أعلام الإساءة (مراجعة بشرية)، الاعتذارات
 * وقراراتها، وسجل التدقيق. IP مقنّع في كل مكان — الكشف الخام مسار مُدقَّق
 * منفصل بعلة موثقة ولدور admin فقط. محتوى بلاغات الابتزاز الحساسة لا يظهر
 * هنا — تبقى في لوحتها الخاصة بمفتاحها المستقل.
 */

interface AdminUser {
  id: string;
  name: string;
  username: string | null;
  contactType: string;
  contactMasked: string | null;
  role: string;
  status: string;
  suspendedUntil: string | null;
  createdAt: string;
  ipPrefix: string | null;
  counts: { publicReports: number; secretReports: number; appeals: number };
}

interface UserDetail {
  user: AdminUser & { phoneVerified: boolean; contactMasked: string | null };
  events: Array<{ id: string; action: string; reason: string; evidenceRef: string | null; relatedReport: string | null; expiresAt: string | null; createdAt: string; actorUsername: string }>;
  /** v3.4.4 — آخر اتصال مرصود بمصدر موثق: ربط مباشر بمعرف المستخدم أو إرث بصمة معرف */
  lastAttempt: {
    id: string;
    createdAt: string;
    success: boolean;
    kind: string;
    linkage: "user-id" | "legacy-identifier";
    ipHash: string | null;
    recoverable: boolean;
    ipMasked: string;
  } | null;
}

/** حالة حظر IP للمستخدم — بحث خادمي بالبصمة، أقنعة فقط بلا عنوان خام */
interface UserIpStatus {
  state: "no-event" | "unknown-ip" | "not-banned" | "banned-active" | "banned-expired";
  event?: { attemptId: string; createdAt: string; success: boolean; linkage: "user-id" | "legacy-identifier"; ipMask: string | null };
  ban?: { id: string; mask: string; reason: string; bannedAt: string; expiresAt: string | null } | null;
  explain?: string;
}

interface Flag {
  id: string;
  kind: string;
  status: string;
  signals: Record<string, unknown>;
  subjectUsername: string | null;
  subjectStatus: string | null;
  ipPrefix: string | null;
  reviewNotes: string | null;
  createdAt: string;
}

interface Appeal {
  id: string;
  username: string | null;
  userStatus: string;
  message: string;
  contact: string | null;
  lastAction: { action: string; reason: string; createdAt: string } | null;
  createdAt: string;
}

interface AuditEvent {
  id: string;
  action: string;
  actorUsername: string | null;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
  meta: Record<string, unknown>;
  ipPrefix: string | null;
  createdAt: string;
}

const ACTION_LABEL: Record<string, string> = {
  warn: "تحذير",
  suspend: "تعليق",
  ban: "حظر دائم",
  unban: "رفع حظر",
  note: "ملاحظة",
};

const STATUS_CLS: Record<string, string> = {
  active: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  suspended: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  banned: "border-red-500/40 bg-red-500/10 text-red-300",
};

const STATUS_LABEL: Record<string, string> = { active: "نشط", suspended: "معلّق", banned: "محظور" };

export function SecurityAdminView() {
  const { user, status } = useAuth();
  const [tab, setTab] = useState<"users" | "flags" | "appeals" | "audit" | "ipbans">("users");
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [appeals, setAppeals] = useState<Appeal[] | null>(null);
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [ipBans, setIpBans] = useState<Array<{ id: string; mask: string; reason: string; bannedAt: string; expiresAt: string | null; active: boolean }> | null>(null);
  const [banIpInput, setBanIpInput] = useState("");
  const [banReasonInput, setBanReasonInput] = useState("");
  const [banExpiry, setBanExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(7);
  const [confirmBan, setConfirmBan] = useState(false);
  const [flagNotes, setFlagNotes] = useState<Record<string, string>>({});
  const [appealReason, setAppealReason] = useState<Record<string, string>>({});

  // ═══ v3.4.4 — لوحة IP داخل نافذة المستخدم: كل شيء يُصفَّر عند تغيير السياق ═══
  const [ipStatus, setIpStatus] = useState<UserIpStatus | null>(null);
  const [revealJustification, setRevealJustification] = useState("");
  const [revealed, setRevealed] = useState<{ ip: string; linkage: string; masked: string } | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [ipBanBusy, setIpBanBusy] = useState(false);
  const [unbanBusy, setUnbanBusy] = useState(false);
  const [ipError, setIpError] = useState<string | null>(null);
  const [clearIn, setClearIn] = useState(0); // عدّاد المسح التلقائي للعنوان المكشوف
  const [banDialog, setBanDialog] = useState<{
    open: boolean;
    reason: string;
    duration: "1h" | "24h" | "7d" | "custom" | "permanent";
    customDays: number;
    humanReview: boolean;
    evidenceRef: string;
  } | null>(null);
  const ipSeq = useRef(0); // حماية السباقات: رد متأخر لمستخدم آخر يُهمل
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // v3.3.9 — دور الجلسة من الخادم (/api/me/role): يعترف بجلسة المالك (بلا حساب
  // مستخدم) فتشتغل اللوحة داخل بوابة /owner — الإذن الحقيقي يظل خادمياً في كل مسار.
  const [serverRole, setServerRole] = useState<string | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);

  useEffect(() => {
    fetch("/api/me/role", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        setServerRole(d?.role ?? null);
        setRoleLoaded(true);
      })
      .catch(() => setRoleLoaded(true));
  }, []);

  const isOwner = serverRole === "owner";
  const isAdmin = user?.role === "admin" || isOwner;
  const isMod = isAdmin || user?.role === "moderator";

  const loadUsers = useCallback(async () => {
    const res = await fetch(`/api/admin/users?q=${encodeURIComponent(q)}`, { cache: "no-store" });
    if (res.ok) setUsers((await res.json()).users ?? []);
    else setUsers([]);
  }, [q]);

  const loadFlags = useCallback(async () => {
    const res = await fetch("/api/admin/flags", { cache: "no-store" });
    if (res.ok) setFlags((await res.json()).flags ?? []);
    else setFlags([]);
  }, []);

  const loadAppeals = useCallback(async () => {
    const res = await fetch("/api/admin/appeals", { cache: "no-store" });
    if (res.ok) setAppeals((await res.json()).appeals ?? []);
    else setAppeals([]);
  }, []);

  const loadAudit = useCallback(async () => {
    const res = await fetch("/api/admin/audit?limit=80", { cache: "no-store" });
    if (res.ok) setAudit((await res.json()).events ?? []);
    else setAudit([]);
  }, []);

  const loadIpBans = useCallback(async () => {
    const res = await fetch("/api/admin/ip-bans", { cache: "no-store" });
    if (res.ok) setIpBans((await res.json()).bans ?? []);
    else setIpBans([]);
  }, []);

  useEffect(() => {
    if (user ? (status !== "authed" || !isMod) : !isOwner || !roleLoaded) return;
    const timer = setTimeout(() => void loadUsers().catch(() => setUsers([])), 200);
    return () => clearTimeout(timer);
  }, [status, user, isOwner, roleLoaded, isMod, loadUsers]);

  useEffect(() => {
    const timer = setTimeout(() => {
    if (tab === "flags" && flags === null && isMod) void loadFlags();
    if (tab === "appeals" && appeals === null && isMod) void loadAppeals();
    if (tab === "audit" && audit === null && isMod) void loadAudit();
    if (tab === "ipbans" && ipBans === null && isMod) void loadIpBans();
    }, 0);
    return () => clearTimeout(timer);
  }, [tab, flags, appeals, audit, ipBans, isMod, loadFlags, loadAppeals, loadAudit, loadIpBans]);

  const detailSeq = useRef(0); // تسلسل فتح التفاصيل — الرد الأقدم يُهمل

  async function openDetail(id: string) {
    resetIpPanel();
    const seq = ++detailSeq.current;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${id}`, { cache: "no-store" });
      const json = res.ok ? await res.json() : null;
      if (seq !== detailSeq.current) return; // فُتح مستخدم آخر أثناء الانتظار — لا عرض قديم
      if (json) setDetail(json);
      else toast.error("تعذر جلب التفاصيل");
    } finally {
      if (seq === detailSeq.current) setBusy(false);
    }
  }

  /** جلب حالة حظر IP للمستخدم خادمياً — أقنعة فقط، بلا عنوان خام في الرابط أو الرد */
  const loadIpStatus = useCallback(async (userId: string) => {
    const seq = ++ipSeq.current;
    try {
      const res = await fetch(`/api/admin/users/${userId}/ip-ban-status`, { cache: "no-store" });
      const json = res.ok ? ((await res.json()) as UserIpStatus) : ({ state: "no-event", explain: "تعذر جلب حالة الحظر — أعد فتح النافذة" } as UserIpStatus);
      if (seq !== ipSeq.current) return; // المستخدم تغيّر أثناء الانتظار — يُهمل
      setIpStatus(json);
    } catch {
      if (seq === ipSeq.current) setIpStatus({ state: "no-event", explain: "تعذر الاتصال — أعد المحاولة" });
    }
  }, []);

  /** تصفير كامل للوحة IP — يُستدعى عند أي تغيير سياق (مستخدم/تبويب/إغلاق/خروج) */
  const resetIpPanel = useCallback(() => {
    if (clearTimer.current) {
      clearTimeout(clearTimer.current);
      clearTimer.current = null;
    }
    setIpStatus(null);
    setRevealed(null);
    setRevealJustification("");
    setIpError(null);
    setBanDialog(null);
    setClearIn(0);
  }, []);

  // التصفير عند: تغيير المستخدم المعروض، الإغلاق، تبديل التبويب، تغيّر الدور/انتهاء الجلسة
  useEffect(() => {
    const timer = setTimeout(() => {
      resetIpPanel();
      if (detail?.user.id && isAdmin) void loadIpStatus(detail.user.id);
    }, 0);
    return () => { clearTimeout(timer); ipSeq.current++; };
  }, [detail?.user.id, detail === null, tab, isAdmin, status, serverRole, resetIpPanel, loadIpStatus]);

  // المسح التلقائي للعنوان المكشوف — العرض مؤقت ولا يبقى في الحالة أو التخزين
  useEffect(() => {
    if (!revealed) return;
    const tick = setInterval(() => setClearIn((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(tick);
  }, [revealed]);

  function scheduleRevealClear() {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    setClearIn(60);
    clearTimer.current = setTimeout(() => {
      setRevealed(null);
      setClearIn(0);
      clearTimer.current = null;
    }, 60_000);
  }

  async function userAction(id: string, action: "warn" | "suspend" | "ban" | "unban") {
    if (!reason.trim() || reason.trim().length < 15) {
      toast.error("المبرر إلزامي — 15 محرفاً على الأقل");
      return;
    }
    if (action === "ban" && !confirmBan) {
      toast.error("الحظر الدائم يحتاج تأكيدك الصريح بعد المراجعة البشرية");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason: reason.trim(), days: action === "suspend" ? days : undefined, confirm: action === "ban" ? confirmBan : undefined }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر تنفيذ الإجراء");
        return;
      }
      toast.success(json?.note ?? "تم");
      setReason("");
      setConfirmBan(false);
      setDetail(null);
      await loadUsers();
    } finally {
      setBusy(false);
    }
  }

  async function decideFlag(flagId: string, decision: "dismissed" | "actioned") {
    const notes = (flagNotes[flagId] ?? "").trim();
    if (notes.length < 5) {
      toast.error("ملاحظات المراجعة إلزامية");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/flags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flagId, decision, notes }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر تسجيل القرار");
        return;
      }
      toast.success(json?.note ?? "سُجل القرار");
      await loadFlags();
    } finally {
      setBusy(false);
    }
  }

  async function decideAppeal(appealId: string, decision: "approved" | "rejected") {
    const r = (appealReason[appealId] ?? "").trim();
    if (r.length < 10) {
      toast.error("قرار الاعتذار معلل — 10 محارف على الأقل");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/appeals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appealId, decision, decisionReason: r }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر تسجيل القرار");
        return;
      }
      toast.success(json?.note ?? "سُجل القرار");
      await loadAppeals();
    } finally {
      setBusy(false);
    }
  }

  /** كشف IP المحدود بالمستخدم — المسار الضيق المُدقَّق (ضد IDOR خادمياً) */
  async function revealIpScoped(attemptId: string, userId: string) {
    if (revealJustification.trim().length < 15) {
      toast.error("وثّق علة الكشف — 15 محرفاً على الأقل لنافذة المستخدم");
      return;
    }
    setRevealBusy(true);
    setIpError(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/ip-reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attemptId, justification: revealJustification.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setIpError(json?.error ?? "تعذر الكشف — راجع الرسالة");
        toast.error("رُفض الكشف — السبب معروض في اللوحة");
        return;
      }
      setRevealed({ ip: json.ip, linkage: json.linkage ?? "", masked: json.masked ?? "" });
      setRevealJustification(""); // العلة استُهلكت ولا تبقى معروضة
      scheduleRevealClear();
      toast.success("كُشف العنوان مؤقتاً (60 ثانية) — الكشف موثق في سجل التدقيق");
    } catch {
      setIpError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setRevealBusy(false);
    }
  }

  /** حظر العنوان من حدث الاتصال — الخادم يفك ويحظر، العميل لا يرى العنوان الخام */
  async function banFromEvent(userId: string, attemptId: string) {
    const dlg = banDialog;
    if (!dlg?.open) return;
    if (dlg.reason.trim().length < 15) {
      toast.error("سبب الحظر إلزامي — 15 محرفاً على الأقل");
      return;
    }
    if (!dlg.humanReview) {
      toast.error("أكّد أنك راجعت الحالة بشرياً قبل التنفيذ");
      return;
    }
    if (dlg.duration === "custom" && (!dlg.customDays || dlg.customDays < 1 || dlg.customDays > 365)) {
      toast.error("المدة المخصصة بين يوم واحد و365 يوماً");
      return;
    }
    const minutes = dlg.duration === "1h" ? 60 : dlg.duration === "24h" ? 1440 : dlg.duration === "7d" ? 10080 : dlg.duration === "custom" ? dlg.customDays * 1440 : null;
    const expiresAt = minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
    setIpBanBusy(true);
    setIpError(null);
    try {
      const res = await fetch("/api/admin/ip-bans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromEvent: { id: attemptId },
          targetUserId: userId,
          reason: dlg.reason.trim(),
          evidenceRef: dlg.evidenceRef.trim() || undefined,
          expiresAt,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setIpError(json?.error ?? "تعذر تنفيذ الحظر");
        toast.error("فشل الحظر — السبب معروض في اللوحة");
        return;
      }
      toast.success(json?.note ?? "حُظر العنوان");
      setBanDialog(null);
      await loadIpStatus(userId);
      await loadIpBans();
    } catch {
      setIpError("انقطع الاتصال — الحالة الحقيقية من الخادم عند إعادة الفتح");
    } finally {
      setIpBanBusy(false);
    }
  }

  /** رفع حظر IP بنفس النافذة — بمعرف الحظر الفعلي من الحالة الخادمية حصراً */
  async function unbanFromDrawer(banId: string, userId: string | null) {
    setUnbanBusy(true);
    setIpError(null);
    try {
      const res = await fetch(`/api/admin/ip-bans/${banId}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setIpError(json?.error ?? "تعذر رفع الحظر");
        return;
      }
      toast.success(json?.note ?? "رُفع حظر العنوان");
      if (userId) await loadIpStatus(userId);
      await loadIpBans();
    } catch {
      setIpError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setUnbanBusy(false);
    }
  }

  function copyRevealed() {
    if (!revealed) return;
    // نسخ بنقرة صريحة حصراً — بلا نسخ تلقائي ولا تخزين في أي مكان آخر
    navigator.clipboard
      .writeText(revealed.ip)
      .then(() => toast.success("نُسخ العنوان إلى الحافظة — ستُمسح من اللوحة تلقائياً"))
      .catch(() => toast.error("تعذر النسخ — انسخه يدوياً قبل انتهاء المهلة"));
  }

  async function submitIpBan() {
    if (banIpInput.trim().length < 3) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/ip-bans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ip: banIpInput.trim(),
          reason: banReasonInput.trim() || undefined,
          expiresAt: banExpiry ? new Date(banExpiry).toISOString() : null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر تنفيذ الحظر");
        return;
      }
      toast.success(json?.note ?? "الحظر مفروض");
      setBanIpInput("");
      setBanReasonInput("");
      setBanExpiry("");
      await loadIpBans();
    } finally {
      setBusy(false);
    }
  }

  async function submitIpUnban(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/ip-bans/${id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "تعذر رفع الحظر");
        return;
      }
      toast.success(json?.note ?? "رُفع الحظر");
      await loadIpBans();
    } finally {
      setBusy(false);
    }
  }

  // ===== حرّاس الوصول في الواجهة (الخادم حارس الحقيقة) =====
  if (status === "loading") {
    return (
      <section id="security-admin" className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
        <Loader2 className="mx-auto size-6 animate-spin text-primary" aria-hidden />
      </section>
    );
  }
  if (!user ? !roleLoaded || !isOwner : !isMod) {
    return (
      <section id="security-admin" className="mx-auto w-full max-w-3xl px-4 py-14 sm:px-6" aria-labelledby="sec-admin-title">
        <div className="rounded-3xl border border-red-500/30 bg-red-500/6 p-7 text-center">
          <ShieldAlert className="mx-auto size-10 text-red-400/80" aria-hidden />
          <h2 id="sec-admin-title" className="mt-3 text-lg font-black text-foreground">لوحة الأمن والإشراف</h2>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
            هذه اللوحة للمشرفين المدربين بأدوار مصرّحة من الخادم حصراً —
            سجّل الدخول بحساب يحمل دور admin أو moderator لعرضها.
          </p>
        </div>
      </section>
    );
  }

  const TABS: Array<["users" | "flags" | "appeals" | "audit" | "ipbans", string, typeof UserCog]> = [
    ["users", "المستخدمون", UserCog],
    ["flags", "أعلام الإساءة", AlertTriangle],
    ["appeals", "الاعتذارات", Gavel],
    ["audit", "التدقيق", ScrollText],
    // حظر IP — إجراء admin حصراً؛ التبويب لا يظهر بغير الدور
    ...(isAdmin ? ([["ipbans", "حظر IP", Ban]] as Array<["users" | "flags" | "appeals" | "audit" | "ipbans", string, typeof UserCog]>) : []),
  ];

  return (
    <section id="security-admin" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="sec-admin-title">
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_30px_-10px] shadow-primary/50">
          <ShieldAlert className="size-7 text-primary" aria-hidden />
        </span>
        <div>
          <h2 id="sec-admin-title" className="text-xl font-black text-foreground sm:text-2xl">لوحة الأمن والإشراف</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            قرارات بشرية معللة بأثر مُدقَّق كامل — IP مقنّع افتراضياً والكشف الخام موثق بعلة.
          </p>
        </div>
      </div>

      {/* التبويبات */}
      <div className="grid grid-cols-5 gap-1 rounded-xl border border-primary/25 bg-background/50 p-1" role="tablist">
        {TABS.map(([t, label, Icon]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => { resetIpPanel(); setTab(t); }}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-[11px] font-extrabold transition-all ${
              tab === t ? "bg-primary/15 text-primary ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      {/* ===== المستخدمون ===== */}
      {tab === "users" && (
        <div className="mt-5 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/50" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void loadUsers()}
                placeholder="ابحث بالمعرف أو الاسم أو التواصل…"
                className="h-11 w-full rounded-xl border border-primary/25 bg-background/60 pe-10 ps-4 text-sm outline-none focus:border-primary/60"
              />
            </div>
            <button type="button" onClick={() => void loadUsers()} className="rounded-xl border border-primary/30 p-2.5 text-primary hover:bg-primary/10" aria-label="تحديث">
              <RefreshCw className="size-4" aria-hidden />
            </button>
          </div>

          {users?.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => void openDetail(u.id)}
              className="group flex w-full items-center gap-3 rounded-2xl border border-primary/20 bg-card/60 p-3.5 text-start transition-all hover:border-primary/50"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/25">
                <UserCog className="size-5 text-primary" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-extrabold text-foreground">{u.username ?? u.name}</span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_CLS[u.status] ?? ""}`}>
                    {STATUS_LABEL[u.status] ?? u.status}
                  </span>
                  {u.role !== "user" && (
                    <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                      {u.role === "admin" ? "مدير" : "مشرف"}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {u.counts.publicReports} مجتمعي • {u.counts.secretReports} سرّي • {u.counts.appeals} اعتذار
                  {u.ipPrefix ? ` • بصمة اتصال ${u.ipPrefix}…` : ""}
                </span>
              </span>
              <ChevronLeft className="size-4 shrink-0 text-primary/60" aria-hidden />
            </button>
          ))}
        </div>
      )}

      {/* تفاصيل مستخدم + الإجراءات */}
      {detail && (
        <div className="mt-4 rounded-2xl border border-primary/35 bg-card/70 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-black text-foreground">{detail.user.name} <span dir="ltr" className="text-xs text-muted-foreground">@{detail.user.username}</span></p>
            <button type="button" onClick={() => { resetIpPanel(); setDetail(null); }} className="text-[11px] font-bold text-primary hover:text-amber-200">إغلاق</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold">
            <span className={`rounded-full border px-2.5 py-1 ${STATUS_CLS[detail.user.status] ?? ""}`}>{STATUS_LABEL[detail.user.status] ?? detail.user.status}</span>
            {detail.user.phoneVerified && <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">هاتف موثق</span>}
            {detail.lastAttempt && (
              <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-muted-foreground">
                آخر اتصال ({detail.lastAttempt.kind === "login" ? "دخول" : detail.lastAttempt.kind === "register" ? "تسجيل" : detail.lastAttempt.kind === "reset" ? "استعادة" : detail.lastAttempt.kind}) —{" "}
                {detail.lastAttempt.success ? "ناجح" : "فاشل"} • {new Date(detail.lastAttempt.createdAt).toLocaleString("ar")}
              </span>
            )}
          </div>

          {/* ═══ لوحة الاتصال وحظر IP — v3.4.4: مقنّع افتراضياً، كشف مُدقَّق، حظر/رفع بنفس النافذة ═══ */}
          <div className="mt-3 space-y-2.5 rounded-xl border border-primary/20 bg-background/40 p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-black text-foreground">
              <Eye className="size-3.5 text-primary" aria-hidden />
              أحدث اتصال مرصود وحالة حظره
            </p>

            {ipStatus === null ? (
              <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                جارٍ جلب حالة الاتصال…
              </p>
            ) : ipStatus.state === "no-event" || ipStatus.state === "unknown-ip" ? (
              <p className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                {ipStatus.explain ?? "لا يوجد عنوان معروف — لا يُختلق ولا يُقدَّم"}
              </p>
            ) : (
              <>
                {/* بيانات الاتصال — مقنّعة + مصدر موثق */}
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
                  <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-muted-foreground" dir="ltr">
                    IP: {ipStatus.event?.ipMask ?? "غير معروف"}
                  </span>
                  <span className={`rounded-full border px-2.5 py-1 ${ipStatus.event?.success ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300"}`}>
                    {ipStatus.event?.success ? "اتصال ناجح" : "اتصال فاشل"}
                  </span>
                  {ipStatus.event?.linkage === "legacy-identifier" && (
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-amber-300" title="الحدث قديم (قبل v3.4.4) ومرتبط ببصمة المعرف فقط">
                      ربط قديم غير مؤكد
                    </span>
                  )}
                  {ipStatus.event?.linkage === "user-id" && (
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">ربط مباشر بالحساب</span>
                  )}
                  <span className="text-muted-foreground">{ipStatus.event ? new Date(ipStatus.event.createdAt).toLocaleString("ar") : ""}</span>
                </div>
                {ipStatus.explain && <p className="text-[10px] leading-relaxed text-muted-foreground/80">{ipStatus.explain}</p>}
                <p className="text-[10px] leading-relaxed text-muted-foreground/70">
                  العنوان لا يعرّف شخصاً بعينها — يشاركه آخرون عبر NAT وشبكات الجوال، وقد يتغير لصاحب الحساب نفسه.
                </p>

                {/* حالة الحظر — من الخادم حصراً */}
                <div className="flex flex-wrap items-center gap-2">
                  {ipStatus.state === "banned-active" && ipStatus.ban && (
                    <>
                      <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[10px] font-black text-red-300">
                        العنوان محظور (نشط) — {ipStatus.ban.mask}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {ipStatus.ban.expiresAt ? `ينتهي: ${new Date(ipStatus.ban.expiresAt).toLocaleString("ar")}` : "حظر دائم"} — {ipStatus.ban.reason}
                      </span>
                      <button
                        type="button"
                        onClick={() => void unbanFromDrawer(ipStatus.ban!.id, detail.user.id)}
                        disabled={unbanBusy}
                        className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-extrabold text-emerald-300 disabled:opacity-50"
                      >
                        {unbanBusy ? "جارٍ الرفع…" : "رفع حظر هذا العنوان"}
                      </button>
                    </>
                  )}
                  {ipStatus.state === "banned-expired" && ipStatus.ban && (
                    <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-[10px] font-black text-muted-foreground">
                      حظر سابق منتهي تلقائياً — {ipStatus.ban.mask} (انتهى {ipStatus.ban.expiresAt ? new Date(ipStatus.ban.expiresAt).toLocaleString("ar") : ""})
                    </span>
                  )}
                  {ipStatus.state === "not-banned" && (
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-black text-emerald-300">العنوان غير محظور</span>
                  )}
                  {isAdmin && ipStatus.state !== "banned-active" && ipStatus.event && (
                    <button
                      type="button"
                      onClick={() => setBanDialog({ open: true, reason: "", duration: "24h", customDays: 7, humanReview: false, evidenceRef: "" })}
                      disabled={ipBanBusy}
                      className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] font-extrabold text-red-300 disabled:opacity-50"
                    >
                      حظر هذا العنوان…
                    </button>
                  )}
                </div>

                {/* الكشف المُدقَّق — admin حصراً، بعلة ≥ 15، وعرض مؤقت يُمسح ذاتياً */}
                {isAdmin && ipStatus.event && (
                  <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5">
                    <p className="text-[11px] font-bold text-amber-300">
                      كشف العنوان الخام — استثنائي مُدقَّق بعلة تحقيق موثقة (admin فقط، يُسجل باسمك)
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        value={revealJustification}
                        onChange={(e) => setRevealJustification(e.target.value)}
                        placeholder="علة التحقيق… (≥ 15 محرفاً، تُسجل في التدقيق)"
                        maxLength={500}
                        className="h-9 flex-1 rounded-lg border border-amber-500/30 bg-background/60 px-3 text-xs outline-none focus:border-amber-500/60"
                        aria-label="علة كشف عنوان IP"
                      />
                      <button
                        type="button"
                        onClick={() => void revealIpScoped(ipStatus.event!.attemptId, detail.user.id)}
                        disabled={revealBusy || revealJustification.trim().length < 15}
                        className="h-9 shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-[11px] font-extrabold text-amber-300 disabled:opacity-50"
                      >
                        {revealBusy ? "جارٍ…" : "طلب كشف العنوان"}
                      </button>
                    </div>
                    {revealed && (
                      <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5">
                        <p className="font-mono text-sm font-black text-amber-200" dir="ltr">{revealed.ip}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={copyRevealed} className="flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-1 text-[10px] font-extrabold text-amber-300">
                            <Copy className="size-3" aria-hidden />
                            نسخ
                          </button>
                          <span className="flex items-center gap-1 text-[10px] font-bold text-amber-200/70">
                            <Clock className="size-3" aria-hidden />
                            يُمسح من اللوحة تلقائياً بعد {clearIn} ثانية
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {ipError && (
              <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] font-bold leading-relaxed text-red-300">
                {ipError}
              </p>
            )}
          </div>

          {/* ═══ حوار تأكيد حظر العنوان — v3.4.4 ═══ */}
          {banDialog?.open && ipStatus?.event && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="تأكيد حظر عنوان IP" onKeyDown={(e) => e.key === "Escape" && setBanDialog(null)}>
              <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-red-500/35 bg-card p-4 shadow-2xl">
                <p className="text-sm font-black text-foreground">تأكيد حظر عنوان IP</p>
                <div className="mt-2 space-y-1 rounded-xl border border-border bg-background/50 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  <p>العنوان (مقنّع): <span className="font-mono font-bold text-foreground" dir="ltr">{ipStatus.ban?.mask ?? ipStatus.event.ipMask ?? "غير معروف"}</span></p>
                  <p>المستخدم المتأثر: <span className="font-bold text-foreground">@{detail.user.username ?? detail.user.name}</span></p>
                  <p>حدث المصدر: {ipStatus.event.success ? "اتصال ناجح" : "اتصال فاشل"} — {new Date(ipStatus.event.createdAt).toLocaleString("ar")}</p>
                </div>
                <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[10px] font-bold leading-relaxed text-amber-300">
                  تحذير مهم: عنوان IP يشاركه آخرون (NAT/واي-فاي مشترك/شبكات جوال) — الحظر قد يمس مستخدمين بريئين لا صلة لهم بالحالة. لا يُحظر عنوان تلقائياً من إشارات أو تحليل آلي أبداً.
                </p>
                <textarea
                  autoFocus
                  value={banDialog.reason}
                  onChange={(e) => setBanDialog({ ...banDialog, reason: e.target.value })}
                  rows={2}
                  maxLength={300}
                  placeholder="سبب الحظر المحدد — إلزامي (≥ 15 محرفاً) ويوثق في التدقيق…"
                  className="mt-2 w-full rounded-xl border border-primary/25 bg-background/60 p-3 text-xs outline-none focus:border-primary/60"
                  aria-label="سبب حظر العنوان"
                />
                <input
                  value={banDialog.evidenceRef}
                  onChange={(e) => setBanDialog({ ...banDialog, evidenceRef: e.target.value })}
                  maxLength={200}
                  placeholder="مرجع تحقيق اختياري (رقم بلاغ/مرجع داخلي — لا أدلة حساسة)…"
                  className="mt-2 h-9 w-full rounded-xl border border-primary/25 bg-background/60 px-3 text-xs outline-none"
                  aria-label="مرجع التحقيق"
                />
                <div className="mt-2">
                  <p className="text-[11px] font-extrabold text-muted-foreground">مدة الحظر:</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {([
                      ["1h", "ساعة"],
                      ["24h", "24 ساعة"],
                      ["7d", "7 أيام"],
                      ["custom", "مخصص (أيام)"],
                      ["permanent", "دائم"],
                    ] as Array<[typeof banDialog.duration, string]>).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setBanDialog({ ...banDialog, duration: id })}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition-colors ${
                          banDialog.duration === id ? "border-red-500/50 bg-red-500/15 text-red-300" : "border-border text-muted-foreground hover:bg-primary/10"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {banDialog.duration === "custom" && (
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={banDialog.customDays}
                      onChange={(e) => setBanDialog({ ...banDialog, customDays: Number(e.target.value) || 1 })}
                      className="mt-1.5 h-9 w-24 rounded-lg border border-primary/25 bg-background/60 px-2 text-center text-xs"
                      aria-label="عدد الأيام"
                    />
                  )}
                  {banDialog.duration === "permanent" && (
                    <p className="mt-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[10px] font-extrabold text-red-300">
                      الحظر الدائم إجراء جسيم — تأكد من المراجعة البشرية وأمكنة الاعتذار قبل التنفيذ.
                    </p>
                  )}
                </div>
                <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
                  <input type="checkbox" checked={banDialog.humanReview} onChange={(e) => setBanDialog({ ...banDialog, humanReview: e.target.checked })} className="mt-0.5 size-3.5 accent-[#d4af5f]" />
                  <span className="text-[10px] font-bold leading-relaxed text-foreground">أؤكد أنني راجعت هذه الحالة بشرياً وأتحمل مسؤولية القرار المعلَّل</span>
                </label>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <button type="button" onClick={() => setBanDialog(null)} className="rounded-lg border border-border px-3 py-2 text-[11px] font-extrabold text-muted-foreground">
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => void banFromEvent(detail.user.id, ipStatus.event!.attemptId)}
                    disabled={ipBanBusy || banDialog.reason.trim().length < 15 || !banDialog.humanReview}
                    className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-[11px] font-extrabold text-red-300 disabled:opacity-50"
                  >
                    {ipBanBusy ? "جارٍ التنفيذ…" : "تأكيد الحظر"}
                  </button>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground/70">
                  التنفيذ من الخادم عبر مرجع الحدث — لا يمر العنوان الخام عبر واجهتك إطلاقاً. حظر الحساب منفصل عن حظر العنوان ولا يحدث أحدهما تلقائياً بسببهما.
                </p>
              </div>
            </div>
          )}

          {/* الإجراءات */}
          <div className="mt-3 space-y-2">
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="مبرر القرار — إلزامي ويوثق في سجل الإشراف والتدقيق…"
              className="w-full rounded-xl border border-primary/25 bg-background/60 p-3 text-xs outline-none focus:border-primary/60"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void userAction(detail.user.id, "warn")} disabled={busy} className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-extrabold text-amber-300 disabled:opacity-50">تحذير موثق</button>
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                تعليق
                <input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value) || 7)} className="h-8 w-14 rounded-lg border border-primary/25 bg-background/60 px-2 text-center text-xs" aria-label="أيام التعليق" />
                يوم
              </span>
              <button type="button" onClick={() => void userAction(detail.user.id, "suspend")} disabled={busy} className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-[11px] font-extrabold text-orange-300 disabled:opacity-50">تعليق مؤقت</button>
              {isAdmin && detail.user.status === "banned" ? (
                <button type="button" onClick={() => void userAction(detail.user.id, "unban")} disabled={busy} className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-extrabold text-emerald-300 disabled:opacity-50">رفع الحظر</button>
              ) : (
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input type="checkbox" checked={confirmBan} onChange={(e) => setConfirmBan(e.target.checked)} className="size-3.5 accent-[#d4af5f]" />
                  أؤكد المراجعة البشرية للحظر الدائم
                  <button type="button" onClick={() => void userAction(detail.user.id, "ban")} disabled={busy || !isAdmin || !confirmBan} className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 font-extrabold text-red-300 disabled:opacity-50">حظر دائم</button>
                </span>
              )}
            </div>
          </div>

          {/* التاريخ الإشرافي */}
          {detail.events.length > 0 && (
            <div className="mt-4 border-t border-primary/15 pt-3">
              <p className="text-[11px] font-extrabold text-muted-foreground">التاريخ الإشرافي</p>
              <ul className="mt-2 space-y-1.5">
                {detail.events.map((e) => (
                  <li key={e.id} className="rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-[11px]">
                    <span className="font-black text-foreground">{ACTION_LABEL[e.action] ?? e.action}</span>
                    <span className="text-muted-foreground"> — {e.reason}</span>
                    <span className="block text-[10px] text-muted-foreground/60">بواسطة @{e.actorUsername} • {new Date(e.createdAt).toLocaleString("ar")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ===== الأعلام ===== */}
      {tab === "flags" && (
        <div className="mt-5 space-y-3">
          {flags?.length === 0 && <p className="text-center text-xs text-muted-foreground">لا أعلام إساءة معلّقة — كل شيء نظيف.</p>}
          {flags?.map((f) => (
            <div key={f.id} className="rounded-2xl border border-primary/25 bg-card/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-black text-foreground">
                  {f.kind === "spam" ? "تكرار محتوى" : "نمط تقديم مرتفع"} — {f.subjectUsername ? `@${f.subjectUsername}` : `بصمة ${f.ipPrefix ?? "?"}…`}
                </p>
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">بانتظار المراجعة</span>
              </div>
              <pre className="mt-2 overflow-x-auto rounded-lg border border-border/60 bg-background/50 p-2.5 text-[10px] leading-relaxed text-muted-foreground" dir="ltr">{JSON.stringify(f.signals, null, 1)}</pre>
              <input
                value={flagNotes[f.id] ?? ""}
                onChange={(e) => setFlagNotes((m) => ({ ...m, [f.id]: e.target.value }))}
                placeholder="ملاحظات المراجعة — توثق أساس القرار البشري…"
                className="mt-2 h-9 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-xs outline-none"
              />
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => void decideFlag(f.id, "dismissed")} disabled={busy} className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-extrabold text-emerald-300 disabled:opacity-50">إشارة ضعيفة — إغلاق</button>
                <button type="button" onClick={() => void decideFlag(f.id, "actioned")} disabled={busy} className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] font-extrabold text-red-300 disabled:opacity-50">إجراء مُتَّخذ</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===== الاعتذارات ===== */}
      {tab === "appeals" && (
        <div className="mt-5 space-y-3">
          {appeals?.length === 0 && <p className="text-center text-xs text-muted-foreground">لا اعتذارات مفتوحة.</p>}
          {appeals?.map((a) => (
            <div key={a.id} className="rounded-2xl border border-primary/25 bg-card/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-black text-foreground">@{a.username ?? "؟"} — {a.userStatus}</p>
                <span className="text-[10px] text-muted-foreground">{new Date(a.createdAt).toLocaleDateString("ar")}</span>
              </div>
              {a.lastAction && (
                <p className="mt-1 rounded-lg border border-red-500/25 bg-red-500/6 px-3 py-1.5 text-[10px] text-red-200/90">
                  آخر إجراء: {ACTION_LABEL[a.lastAction.action] ?? a.lastAction.action} — {a.lastAction.reason}
                </p>
              )}
              <p className="mt-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">{a.message}</p>
              {a.contact && <p className="mt-1 text-[10px] text-muted-foreground/70">تواصل: {a.contact}</p>}
              <input
                value={appealReason[a.id] ?? ""}
                onChange={(e) => setAppealReason((m) => ({ ...m, [a.id]: e.target.value }))}
                placeholder="قرار معلل يظهر لصاحب الاعتذار…"
                className="mt-2 h-9 w-full rounded-lg border border-primary/25 bg-background/60 px-3 text-xs outline-none"
              />
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => void decideAppeal(a.id, "approved")} disabled={busy} className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-extrabold text-emerald-300 disabled:opacity-50">قبول واستعادة</button>
                <button type="button" onClick={() => void decideAppeal(a.id, "rejected")} disabled={busy} className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] font-extrabold text-red-300 disabled:opacity-50">رفض مع بيان السبب</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===== التدقيق ===== */}
      {tab === "audit" && (
        <div className="mt-5 space-y-2">
          {audit?.map((e) => (
            <div key={e.id} className="rounded-xl border border-border/60 bg-card/50 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-black text-foreground">{e.action}</p>
                <span className="text-[10px] text-muted-foreground/70">{new Date(e.createdAt).toLocaleString("ar")}</span>
              </div>
              <p className="mt-0.5 text-[10px] text-muted-foreground" dir="auto">
                بواسطة @{e.actorUsername ?? "نظام"}{e.actorRole ? ` (${e.actorRole})` : ""}
                {e.targetType ? ` → ${e.targetType}:${e.targetId ?? ""}` : ""}
                {e.ipPrefix ? ` • بصمة ${e.ipPrefix}…` : ""}
              </p>
              {Object.keys(e.meta ?? {}).length > 0 && (
                <pre className="mt-1 overflow-x-auto text-[10px] text-muted-foreground/70" dir="ltr">{JSON.stringify(e.meta)}</pre>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ===== حظر IP ===== */}
      {tab === "ipbans" && (
        <div className="mt-5 space-y-3">
          <p className="rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
            قرار بشري معلَّل موثق في التدقيق — الحظر يمس كل من يشارك العنوان (NAT/شبكات مشتركة)، والفرض فوري
            على التسجيل والدخول والبلاغات. الحظر المؤقت ينتهي تلقائياً بوقته. العنوان لا يُخزَّن نصاً — بصمة
            HMAC + نسخة مشفرة + قناع عرض فقط.
          </p>
          <div className="rounded-2xl border border-primary/25 bg-card/60 p-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={banIpInput}
                onChange={(e) => setBanIpInput(e.target.value)}
                placeholder="عنوان IP صريح — مثل 41.23.9.9"
                dir="ltr"
                className="h-10 flex-1 rounded-xl border border-primary/25 bg-background/60 px-3 text-sm outline-none focus:border-primary/60"
              />
              <input
                value={banReasonInput}
                onChange={(e) => setBanReasonInput(e.target.value)}
                placeholder="سبب الحظر…"
                className="h-10 flex-1 rounded-xl border border-primary/25 bg-background/60 px-3 text-sm outline-none focus:border-primary/60"
              />
              <input
                type="datetime-local"
                value={banExpiry}
                onChange={(e) => setBanExpiry(e.target.value)}
                aria-label="انتهاء اختياري — فارغ يعني حظر دائم"
                className="h-10 rounded-xl border border-primary/25 bg-background/60 px-3 text-xs text-muted-foreground"
              />
              <button
                type="button"
                onClick={() => void submitIpBan()}
                disabled={busy || banIpInput.trim().length < 3}
                className="h-10 shrink-0 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-[11px] font-extrabold text-red-300 disabled:opacity-50"
              >
                حظر العنوان
              </button>
            </div>
          </div>
          {ipBans?.length === 0 && <p className="text-center text-xs text-muted-foreground">لا حظر عناوين قائم.</p>}
          {ipBans?.map((b) => (
            <div key={b.id} className="flex items-center gap-3 rounded-2xl border border-primary/25 bg-card/60 p-3.5">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="font-mono text-sm font-black text-foreground" dir="ltr">{b.mask}</span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${b.active ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-border bg-background/60 text-muted-foreground"}`}>
                    {b.active ? "مفروض" : "منتهي"}
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {b.reason} • حُظر {new Date(b.bannedAt).toLocaleString("ar")}{b.expiresAt ? ` • ينتهي ${new Date(b.expiresAt).toLocaleString("ar")}` : " • دائم"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void submitIpUnban(b.id)}
                disabled={busy}
                className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-extrabold text-emerald-300 disabled:opacity-50"
              >
                رفع
              </button>
            </div>
          ))}
        </div>
      )}

      {/* رسالة ثابتة: بوابة الجهة تجريبية */}
      <p className="mt-5 flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-[10px] leading-relaxed text-muted-foreground">
        <MessageSquareQuote className="size-3.5 shrink-0 text-primary/70" aria-hidden />
        بوابة الجهة الأمنية تبقى وضعه تجريبي معلَّم بوضوح حتى تعقد الشراكة الرسمية — ولا تُكشف هويات الضحايا أو بلاغاتهم الحساسة لأي مسؤول دون دور مبرَّر.
      </p>
    </section>
  );
}
