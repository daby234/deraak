"use client";

/**
 * مساعد درعك — الخدمة الأساسية للمنصة: محادثة عربية موجهة سؤالاً واحداً
 * في كل مرة، تفرع حسب الإجابات، تتوقف فوراً عند الخطر المباشر بتعليمات
 * أمان، ثم تقييم أولي حتمي وخطة حماية شخصية متاحة دون أي بلاغ، واختيارياً
 * تجهيز بلاغ قابل للتعديل بموافقتين منفصلتين صريحتين.
 *
 * ضمانات ثابتة: لا طلب صور حميمة أو كلمات مرور أو رموز تحقق — ولا وعد
 * بإزالة محتوى أو ملاحقة أحد — ولا إرسال لأي جهة خارجية دون موافقة صريحة.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BrainCircuit,
  CheckSquare,
  ChevronDown,
  ClipboardList,
  ExternalLink,
  LifeBuoy,
  Loader2,
  LogOut,
  MessageSquareText,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Vault,
} from "lucide-react";
import { toast } from "sonner";
import { CyberShieldLogo } from "@/components/shield-logo";
import { useShell } from "@/components/shell/shell-context";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { addStoredCred } from "@/lib/blackmail/my-reports";
import { clearSubmissionAttempt, EXPIRED_SUBMISSION_GUIDANCE, submissionAttempt, type SubmissionAttempt } from "@/lib/blackmail/submission-key";
import {
  ACCOUNTS_OPTIONS,
  acceptsFreeText,
  ackFor,
  DANGER_OPTIONS,
  FREE_TEXT_FALLBACK,
  GREETING_LINES,
  HELP_OPTIONS,
  INCIDENT_OPTIONS,
  natureQuestion,
  PLATFORM_OPTIONS,
  PUBLISHED_OPTIONS,
  STEP_META,
  STEP_ORDER,
  type AssistantAnswers,
  type StepId,
  type StepNotes,
  type TriState,
} from "./engine";
import { assessAnswers, type Assessment } from "./assessment";
import { buildPlan, URGENCY_META, type PlanStep } from "./plan";

const SESSION_KEY = "deraak-assistant-v1";
const TRACK_PREFILL_KEY = "deraak:track-prefill";
const QUICK_EXIT_URL =
  "https://www.google.com/search?q=%D8%A7%D9%84%D8%B7%D9%82%D8%B3+%D8%A7%D9%84%D9%8A%D9%88%D9%85";

type Phase = "chat" | "safety" | "assessment" | "plan" | "report" | "done";

interface Msg {
  id: string;
  from: "bot" | "user";
  text: string;
  sub?: string;
}

interface DraftState {
  category: string;
  platform: string;
  description: string;
  suspectHint: string;
  incidentDate: string;
  contactPref: "none" | "email" | "messenger" | "inapp";
  contactValue: string;
}

interface SubmittedInfo {
  reference: string;
  accessCode: string;
  deletionPin: string;
}

interface SavedSession {
  phase: Phase;
  stepIdx: number;
  answers: AssistantAnswers;
  notes: StepNotes;
  messages: Msg[];
  checked: string[];
  draft?: DraftState;
  consentStorage?: boolean;
  consentReferral?: boolean;
  submitted?: SubmittedInfo;
}

let msgSeq = 0;
function uid() {
  msgSeq += 1;
  return `m${Date.now()}-${msgSeq}`;
}

const INCIDENT_LABEL: Record<string, string> = Object.fromEntries(
  INCIDENT_OPTIONS.map((o) => [o.id, o.label])
);
const DANGER_LABEL: Record<string, string> = Object.fromEntries(
  DANGER_OPTIONS.map((o) => [o.id, o.label])
);
const PUBLISHED_LABEL: Record<string, string> = Object.fromEntries(
  PUBLISHED_OPTIONS.map((o) => [o.id, o.label])
);
const ACCOUNTS_LABEL: Record<string, string> = Object.fromEntries(
  ACCOUNTS_OPTIONS.map((o) => [o.id, o.label])
);
const HELP_LABEL: Record<string, string> = Object.fromEntries(
  HELP_OPTIONS.map((o) => [o.id, o.label])
);

const CATEGORY_MAP: Record<string, string> = {
  publish: "تهديد بنشر صور أو فيديو حميم",
  money: "ابتزاز مالي",
  hack: "اختراق حساب أو سرقة بيانات",
  impersonation: "انتحال شخصية أو ملفات مزيفة",
  harassment: "تهديدات مباشرة",
  other: "حالة أخرى",
};

const PLATFORM_MAP: Record<string, string> = {
  واتساب: "واتساب",
  إنستغرام: "إنستغرام",
  فيسبوك: "فيسبوك",
  تيليجرام: "تيليجرام",
  "تيك توك": "تيك توك",
  أخرى: "ألعاب أو تطبيقات أخرى",
};

/** مراحل الخطوات الست للشرح في الرئيسية وفي ترويسة المساعد */
export const HELP_STAGES = [
  { icon: MessageSquareText, title: "احكِ لنا ما حدث", desc: "محادثة هادئة سؤالاً واحداً في كل مرة — بكلماتك وبلا أسئلة متطفلة" },
  { icon: BrainCircuit, title: "نحلل حالتك ونساعدك", desc: "تقييم أولي شفاف بعوامل معلنة، وخطة حماية شخصية — دون أي بلاغ إن لم ترغب" },
  { icon: ShieldCheck, title: "جهّز بلاغك بأمان", desc: "مسودة تُبنى من إجاباتك، تعدّلها كما تحب، وتقرر بنفسك ما يُحفظ وما يُشارك" },
  { icon: ClipboardList, title: "تابع حالتك", desc: "رقم مرجعي ورمز خاص بك — تتابع بلاغك ورسائل المراجعة وقتما شئت" },
];

/** مفتاح الإجابة المقابل لكل خطوة — لتحديد أول سؤال مطلوب عند الاستئناف */
const ANSWER_KEY: Record<StepId, keyof AssistantAnswers> = {
  incident: "incidentType",
  danger: "danger",
  published: "published",
  platform: "platform",
  nature: "threatNature",
  accounts: "accountsControl",
  help: "helpWant",
};

export function AssistantSection() {
  const { navigate } = useShell();
  const queryClient = useQueryClient();
  // هدف التركيز عند فتح المساعد من بطاقات الرئيسية — أول عنصر تفاعلي في منطقة الإجراءات
  const actionAreaRef = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<Phase>("chat");
  const [stepIdx, setStepIdx] = useState(0);
  const [answers, setAnswers] = useState<AssistantAnswers>({});
  const [notes, setNotes] = useState<StepNotes>({});
  const [messages, setMessages] = useState<Msg[]>([]);
  const [typing, setTyping] = useState(false);
  const [composer, setComposer] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [consentStorage, setConsentStorage] = useState(false);
  const [consentReferral, setConsentReferral] = useState(false);
  const [submitted, setSubmitted] = useState<SubmittedInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [expiredReportAttempt, setExpiredReportAttempt] = useState(false);
  const reportAttemptRef = useRef<SubmissionAttempt | null>(null);
  const [savedExists, setSavedExists] = useState(false);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [planSteps, setPlanSteps] = useState<PlanStep[]>([]);
  const [hydrated, setHydrated] = useState(false);

  const timersRef = useRef<number[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const escTimes = useRef<number[]>([]);
  // v3.6.1 — تمرير الدردشة التلقائي يقتصر على صندوقها حصراً: scrollIntoView السابق
  // كان يمرّر الصفحة كلها ويكسر تمرير التنقل من بطاقات الرئيسية (عنوان الوجهة
  // يبقى تحت الشريط الثابت). scrollTo داخل الحاوية لا يلمس تمرير الصفحة أبداً.
  const chatScrollRef = useRef<HTMLDivElement>(null);

  /** تدرج رسائل المساعد بمؤشر كتابة هادئ — بلا قفزات مفاجئة */
  const sayQueue = useCallback((texts: string[], done?: () => void) => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
    let delay = 0;
    texts.forEach((t, i) => {
      setTyping(true);
      delay += 380 + Math.min(t.length * 7, 650);
      const id = window.setTimeout(() => {
        setMessages((m) => [...m, { id: uid(), from: "bot", text: t }]);
        if (i === texts.length - 1) {
          setTyping(false);
          done?.();
        }
      }, delay);
      timersRef.current.push(id);
    });
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
    setTyping(false);
  }, []);

  const resetAll = useCallback(
    (withGreeting: boolean) => {
      clearTimers();
      setPhase("chat");
      setStepIdx(0);
      setAnswers({});
      setNotes({});
      setMessages([]);
      setChecked([]);
      setDraft(null);
      setConsentStorage(false);
      setConsentReferral(false);
      setSubmitted(null);
      setSavedExists(false);
      reportAttemptRef.current = null;
      clearSubmissionAttempt("assistant");
      setExpiredReportAttempt(false);
      setAssessment(null);
      setPlanSteps([]);
      try { window.localStorage.removeItem(SESSION_KEY); } catch { /* Storage-blocked browsers still support a new conversation. */ }
      if (withGreeting) {
        sayQueue(GREETING_LINES);
      }
    },
    [clearTimers, sayQueue]
  );

  // الإقلاع: بحث عن جلسة محفوظة محلياً — استئناف أو بداية جديدة
  useEffect(() => {
    const timer = window.setTimeout(() => {
      let saved: SavedSession | null = null;
      try {
        const raw = window.localStorage.getItem(SESSION_KEY);
        if (raw) saved = JSON.parse(raw) as SavedSession;
      } catch {
        /* تخزين محجوب */
      }
      if (saved && saved.messages?.length && saved.phase !== "done" && !saved.submitted) {
        setSavedExists(true);
      }
      sayQueue(GREETING_LINES);
      setHydrated(true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, [sayQueue]);

  // استئناف جلسة محفوظة
  function resumeSession() {
    let saved: SavedSession | null = null;
    try {
      const raw = window.localStorage.getItem(SESSION_KEY);
      if (raw) saved = JSON.parse(raw) as SavedSession;
    } catch {
      /* تجاهل */
    }
    if (!saved) return;
    clearTimers();
    setSavedExists(false);
    setPhase(saved.phase);
    setStepIdx(saved.stepIdx);
    setAnswers(saved.answers ?? {});
    setNotes(saved.notes ?? {});
    setMessages(saved.messages ?? []);
    setChecked(saved.checked ?? []);
    setConsentStorage(saved.consentStorage ?? false);
    setConsentReferral(saved.consentReferral ?? false);
    if (saved.draft) setDraft(saved.draft);
    if (Object.keys(saved.answers ?? {}).length > 0) {
      const a = assessAnswers(saved.answers);
      setAssessment(a);
      setPlanSteps(buildPlan(saved.answers, a).steps);
    }
    toast.success("تم استئناف محادثتك من حيث توقفت");
  }

  // حفظ الجلسة محلياً بعد كل تغيّر (إيقاف/استئناف على الجهاز حصراً)
  useEffect(() => {
    // Leave the previous session intact until its owner chooses resume or a new conversation.
    if (!hydrated || savedExists) return;
    const payload: SavedSession = {
      phase,
      stepIdx,
      answers,
      notes,
      messages,
      checked,
      consentStorage,
      consentReferral,
      draft: draft ?? undefined,
      submitted: submitted ?? undefined,
    };
    try {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      /* تخزين محجوب */
    }
  }, [hydrated, savedExists, phase, stepIdx, answers, notes, messages, checked, consentStorage, consentReferral, draft, submitted]);

  // تمرير تلقائي لآخر الرسائل — داخل حاوية الدردشة حصراً (لا يزاحم تمرير الصفحة)
  useEffect(() => {
    const box = chatScrollRef.current;
    if (!box) return;
    box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }, [messages, typing, phase]);

  // خروج سريع: Escape ثلاث مرات خلال ثانيتين — نفس بروتوكول المركز الكلاسيكي
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const now = Date.now();
      escTimes.current = [...escTimes.current.filter((t) => now - t < 2000), now];
      if (escTimes.current.length >= 3) window.location.replace(QUICK_EXIT_URL);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** الدخول إلى خطوة سؤال — نص السؤال مع تلميحه كرسالة مساعد */
  const enterStep = useCallback(
    (idx: number, currentAnswers: AssistantAnswers) => {
      const step = STEP_ORDER[idx];
      const meta = STEP_META[step];
      if (step === "nature") {
        const nq = natureQuestion(currentAnswers.incidentType);
        sayQueue([nq.question], () => {
          setMessages((m) => [...m, { id: uid(), from: "bot", text: meta.hint, sub: "تلميح" }]);
        });
      } else {
        sayQueue([meta.question], () => {
          setMessages((m) => [...m, { id: uid(), from: "bot", text: meta.hint, sub: "تلميح" }]);
        });
      }
    },
    [sayQueue]
  );

  /** معالجة إجابة الخطوة الحالية — والانتقال أو التوقف للأمان */
  function handleChoice(step: StepId, value: string) {
    if (typing) return;
    setMessages((m) => [...m, { id: uid(), from: "user", text: value }]);

    const next: AssistantAnswers = { ...answers };
    if (step === "incident") next.incidentType = value as AssistantAnswers["incidentType"];
    if (step === "danger") next.danger = value as TriState;
    if (step === "published") next.published = value as TriState;
    if (step === "platform") next.platform = value;
    if (step === "nature") next.threatNature = value;
    if (step === "accounts") next.accountsControl = value as AssistantAnswers["accountsControl"];
    if (step === "help") next.helpWant = value as AssistantAnswers["helpWant"];
    setAnswers(next);

    const ack = ackFor(step, value);
    const isLast = step === "help";
    const dangerStop = step === "danger" && value === "yes";

    window.setTimeout(() => {
      sayQueue([ack], () => {
        if (dangerStop) {
          setPhase("safety");
          return;
        }
        if (isLast) {
          const a = assessAnswers(next);
          setAssessment(a);
          setPlanSteps(buildPlan(next, a).steps);
          setPhase("assessment");
          sayQueue(["جمعت كل ما أحتاجه. أعددت لك تقييماً أولياً مبدئياً وخطة حماية شخصية — لن تُطلب منك أية بيانات إضافية."]);
          return;
        }
        const nextIdx = stepIdx + 1;
        setStepIdx(nextIdx);
        enterStep(nextIdx, next);
      });
    }, 150);
  }

  /** نص حر في خطوة تفضّل الأزرار — يُحفظ كملاحظة دون توقّف خاطئ */
  function handleFreeText(text: string) {
    const step = STEP_ORDER[stepIdx];
    setMessages((m) => [...m, { id: uid(), from: "user", text }]);
    setNotes((n) => ({ ...n, [step]: text }));
    if (acceptsFreeText(step)) {
      const next: AssistantAnswers = { ...answers };
      if (step === "incident") next.incidentType = "other";
      if (step === "platform") next.platform = "أخرى";
      if (step === "nature") next.threatNature = text;
      setAnswers(next);
      const isLast = step === "help";
      window.setTimeout(() => {
        sayQueue([ackFor(step, "نص حر")], () => {
          if (isLast) {
            const a = assessAnswers(next);
            setAssessment(a);
            setPlanSteps(buildPlan(next, a).steps);
            setPhase("assessment");
            sayQueue(["جمعت كل ما أحتاجه. أعددت لك تقييماً أولياً مبدئياً وخطة حماية شخصية — لن تُطلب منك أية بيانات إضافية."]);
            return;
          }
          const nextIdx = stepIdx + 1;
          setStepIdx(nextIdx);
          enterStep(nextIdx, next);
        });
      }, 150);
    } else {
      window.setTimeout(() => sayQueue([FREE_TEXT_FALLBACK]), 150);
    }
  }

  /** رجوع خطوة واحدة — يحذف آخر سؤال وجوابه ويعيد السؤال السابق */
  function goBack() {
    if (phase !== "chat" || stepIdx === 0 || typing) return;
    clearTimers();
    const answeredStep = STEP_ORDER[stepIdx - 1];
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[answeredStep];
      return next;
    });
    setNotes((n) => {
      const next = { ...n };
      delete next[answeredStep];
      return next;
    });
    // إزالة الرسائل حتى آخر جواب مستخدم (تلميح + سؤال + تأكيد + جواب)
    setMessages((m) => {
      const out = [...m];
      let removed = 0;
      while (out.length > GREETING_LINES.length && removed < 6) {
        const last = out[out.length - 1];
        out.pop();
        removed++;
        if (last.from === "user") break;
      }
      return out;
    });
    const prevIdx = stepIdx - 1;
    setStepIdx(prevIdx);
    const meta = STEP_META[answeredStep];
    sayQueue([meta.question], () => {
      setMessages((m) => [...m, { id: uid(), from: "bot", text: meta.hint, sub: "تلميح" }]);
    });
  }

  /** بناء مسودة البلاغ من إجابات المحادثة حصراً — قابلة للتعديل كلياً */
  function prepareDraft(withReferralIntent: boolean) {
    const desc: string[] = [];
    desc.push(`نوع الحادث كما وصفه صاحب البلاغ: ${INCIDENT_LABEL[answers.incidentType ?? "other"]}`);
    if (answers.incidentType === undefined && notes.incident) desc.push(`الوصف الحر: ${notes.incident}`);
    if (notes.incident) desc.push(`وصف إضافي: ${notes.incident}`);
    desc.push(`خطر مباشر على السلامة: ${DANGER_LABEL[answers.danger ?? "unsure"]}`);
    desc.push(`حالة النشر: ${PUBLISHED_LABEL[answers.published ?? "unsure"]}`);
    desc.push(`المنصة: ${answers.platform ?? "غير محددة"}`);
    if (answers.threatNature) desc.push(`طبيعة التهديد: ${answers.threatNature}`);
    if (answers.accountsControl) desc.push(`التحكم بالحسابات: ${ACCOUNTS_LABEL[answers.accountsControl]}`);
    if (answers.helpWant) desc.push(`المطلوب: ${HELP_LABEL[answers.helpWant]}`);
    const otherNotes = (["danger", "published", "platform", "accounts", "help"] as StepId[])
      .map((s) => notes[s])
      .filter(Boolean);
    if (otherNotes.length) desc.push(`ملاحظات إضافية: ${otherNotes.join(" — ")}`);
    desc.push("جُمع هذا البلاغ عبر محادثة مساعد درعك.");

    setDraft({
      category: CATEGORY_MAP[answers.incidentType ?? "other"],
      platform: PLATFORM_MAP[answers.platform ?? "أخرى"],
      description: desc.join("\n"),
      suspectHint: "",
      incidentDate: "",
      contactPref: "none",
      contactValue: "",
    });
    if (withReferralIntent) {
      toast.message("طلب الإحالة", {
        description: "سنسألك عن الموافقة على الإحالة صراحة في الخطوة التالية — لن تُحال لأي جهة الآن.",
      });
    }
    setPhase("report");
  }

  /** إرسال البلاغ — لا نجاح قبل تأكيد الخادم، ولا إرسال دون الموافقة الإلزامية */
  async function submitReport() {
    if (!draft || !consentStorage || submitting) return;
    if (draft.description.trim().length < 20) {
      toast.error("الوصف قصير جداً — 20 حرفاً على الأقل ليستطيع المراجع فهم الحالة");
      return;
    }
    if ((draft.contactPref === "email" || draft.contactPref === "messenger") && !draft.contactValue.trim()) {
      toast.error("اخترت قناة تواصل — اكتب عنوانها أو غيّر الاختيار إلى «بدون تواصل»");
      return;
    }
    setSubmitting(true);
    setExpiredReportAttempt(false);
    try {
      const assistantSummary = JSON.stringify({
        incidentType: answers.incidentType ?? null,
        danger: answers.danger ?? null,
        published: answers.published ?? null,
        platform: answers.platform ?? null,
        threatNature: answers.threatNature ?? null,
        accountsControl: answers.accountsControl ?? null,
        helpWant: answers.helpWant ?? null,
        notes,
      });
      const payload = {
        category: draft.category,
        platform: draft.platform,
        description: draft.description.trim(),
        suspectHint: draft.suspectHint.trim(),
        incidentDate: draft.incidentDate || undefined,
        contactPref: draft.contactPref,
        contactValue: draft.contactPref === "none" || draft.contactPref === "inapp" ? undefined : draft.contactValue.trim() || undefined,
        source: "assistant",
        consentReferral,
        assistantJson: assistantSummary,
      };
      const attempt = await submissionAttempt(payload, reportAttemptRef.current, "assistant");
      reportAttemptRef.current = attempt;
      const res = await fetch("/api/blackmail/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, idempotencyKey: attempt.idempotencyKey }),
        signal: AbortSignal.timeout(30_000),
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.status === 410) {
        setExpiredReportAttempt(true);
        return;
      }
      if (!res.ok || !json?.reference || !json?.accessCode) {
        toast.error(json?.error ?? json?.note ?? "لم يكتمل إيصال البلاغ — أعد المحاولة بنفس المسودة");
        return;
      }
      setSubmitted({ reference: json.reference, accessCode: json.accessCode, deletionPin: json.deletionPin ?? "" });
      try {
        window.sessionStorage.setItem(
          TRACK_PREFILL_KEY,
          JSON.stringify({ reference: json.reference, accessCode: json.accessCode })
        );
        // حفظ بيانات الحذف الذاتي على هذا الجهاز — راحة استخدام فقط، والخادم يتحقق دائماً
        if (json.deletionPin) {
          addStoredCred({
            type: "blackmail",
            reference: json.reference,
            pin: json.deletionPin,
            createdAt: new Date().toISOString(),
          });
        }
        // بث حدث فوري — مشهد المتابعة مركّب دائماً فلا يكفي التخزين وحده
        window.dispatchEvent(new CustomEvent("deraak:track-prefill"));
      } catch {
        /* تجاهل */
      }
      queryClient.invalidateQueries({ queryKey: ["abuse-stats"] });
      sayQueue(["تم حفظ بلاغك بنجاح 🛡️ — احفظ الرمز في مكان آمن الآن، فهو يُعرض مرة واحدة فقط."]);
    } catch {
      toast.error("تعذر الاتصال بالخادم — تحقق من اتصالك وأعد المحاولة");
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * فتح المساعد من بطاقات الرئيسية (v3.6.1) — بثّ بعد التنقل مباشرة:
   * - chat: السؤال الحالي كما هو، والأول في جلسة جديدة (الترحيب ينتهي بالسؤال الأول)
   * - analyze: التقييم إن اكتمل؛ وإلا استئناف من أول سؤال مطلوب بملاحظة صريحة
   * - draft: المسودة إن جاهزة؛ وإلا استكمال المعلومات — لا بناء ولا إرسال هنا
   * الإجراءات كلها لا تلمس prepareDraft ولا submitReport — الإرسال لزر صريح حصراً.
   */
  useEffect(() => {
    function focusPanel(delay = 320) {
      window.setTimeout(() => {
        const area = actionAreaRef.current;
        const target = area?.querySelector<HTMLElement>(
          "input:not([type=hidden]), button, select, textarea, [tabindex]:not([tabindex='-1'])"
        );
        target?.focus({ preventScroll: true });
      }, delay);
    }
    function resumeFromFirstMissing(note: string) {
      clearTimers();
      const missing = STEP_ORDER.findIndex((st) => answers[ANSWER_KEY[st]] === undefined);
      if (missing === -1) {
        focusPanel(200);
        return;
      }
      setStepIdx(missing);
      sayQueue([note], () => enterStep(missing, answers));
      focusPanel(900);
    }
    function onAssistantFocus(e: Event) {
      const intent = (e as CustomEvent<{ intent?: "chat" | "analyze" | "draft" }>).detail?.intent;
      if (intent === "chat") {
        // الجلسة الجديدة تعرض السؤال الأول بالفعل، والجارية تعرض سؤالها الحالي —
        // والمراحل المتقدمة تُترك كما هي: ما بُني لا يُهدم بضغطة بطاقة
        focusPanel();
        return;
      }
      if (intent === "analyze") {
        if (phase === "assessment" || phase === "report" || phase === "done") {
          focusPanel();
          return;
        }
        if (phase === "plan" && assessment) {
          setPhase("assessment"); // إعادة عرض التقييم — الخطة محفوظة في الحالة ويعود إليها بزر واحد
          focusPanel(450);
          return;
        }
        if (phase === "chat") {
          resumeFromFirstMissing(
            "سأستأنف معك من أول سؤال مطلوب — إجاباتك تُستخدم لتجهيز تقييم حالتك أولياً."
          );
          return;
        }
        focusPanel(); // safety — سلامتك أولاً كما هي
        return;
      }
      if (intent === "draft") {
        if (phase === "report" || phase === "done") {
          focusPanel();
          return;
        }
        if (phase === "plan" || phase === "assessment") {
          focusPanel(); // زر تجهيز البلاغ/الخطة هو الخطوة التالية الطبيعية
          return;
        }
        if (phase === "chat") {
          resumeFromFirstMissing(
            "نكمل معك من أول سؤال ناقص — إجاباتك تُستخدم حصراً لتجهيز مسودة بلاغك، والإرسال بيدك وحدك."
          );
          return;
        }
        focusPanel();
      }
    }
    window.addEventListener("deraak:assistant-focus", onAssistantFocus);
    return () => window.removeEventListener("deraak:assistant-focus", onAssistantFocus);
    // الاعتمادات الكاملة: الحالة المستخدمة في قرارات الاستئناف
  }, [phase, assessment, answers, stepIdx, clearTimers, sayQueue, enterStep]);

  const currentStep: StepId | null = phase === "chat" ? STEP_ORDER[stepIdx] : null;
  const progress = phase === "chat" ? `${stepIdx + 1}/7` : phase === "done" || submitted ? "مكتملة" : "خطة";

  const quickReplies = useMemo(() => {
    if (phase !== "chat" || !currentStep) return [] as Array<{ value: string; label: string }>;
    switch (currentStep) {
      case "incident":
        return INCIDENT_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
      case "danger":
        return DANGER_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
      case "published":
        return PUBLISHED_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
      case "platform":
        return PLATFORM_OPTIONS.map((p) => ({ value: p, label: p }));
      case "nature":
        return natureQuestion(answers.incidentType).options.map((o) => ({ value: o, label: o }));
      case "accounts":
        return ACCOUNTS_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
      case "help":
        return HELP_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
    }
  }, [phase, currentStep, answers.incidentType]);

  function quickExit() {
    window.location.replace(QUICK_EXIT_URL);
  }

  return (
    <section id="help" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 sm:px-6" aria-labelledby="help-title">
      {/* ترويسة المساعد */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: 0.35 }}
        className="card-lux rounded-2xl border border-primary/25 bg-card/60 p-5 shadow-[0_18px_50px_-24px_rgb(0_0_0/62%)] backdrop-blur sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 shadow-[0_0_35px_-10px] shadow-primary/50">
              <CyberShieldLogo className="size-8" />
            </span>
            <div>
              <h2 id="help-title" className="text-xl font-black text-foreground sm:text-2xl">
                مساعد درعك
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                محادثة هادئة وسرّية — الإرشاد متاح أولاً دون أي بلاغ أو مشاركة هوية،
                ولا نطلب صوراً حميمة أو كلمات مرور أو رموز تحقق أبداً.
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-black text-amber-200">
            {progress}
          </span>
        </div>

        {/* أدوات التحكم — رجوع / من جديد / خروج سريع */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={goBack}
            disabled={phase !== "chat" || stepIdx === 0 || typing}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            <ChevronDown className="size-3.5 rotate-90" aria-hidden />
            رجوع خطوة
          </button>
          <button
            type="button"
            onClick={() => resetAll(true)}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            بدء من جديد
          </button>
          <button
            type="button"
            onClick={quickExit}
            className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-300 transition-colors hover:bg-red-500/20"
            title="ينقلك فوراً لصفحة محايدة — Escape ثلاث مرات يعمل نفس العمل. لا يحذف سجل التصفح تلقائياً."
          >
            <LogOut className="size-3.5" aria-hidden />
            خروج سريع
          </button>
        </div>
      </motion.div>

      {/* لافتة الاستئناف */}
      {savedExists && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/8 px-4 py-3">
          <p className="text-xs font-bold text-foreground">
            لديك محادثة محفوظة على هذا الجهاز من زيارة سابقة.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={resumeSession}
              className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-extrabold text-primary-foreground hover:bg-primary/90"
            >
              استئناف
            </button>
            <button
              type="button"
              onClick={() => resetAll(true)}
              className="rounded-lg border border-border px-3.5 py-1.5 text-xs font-bold text-muted-foreground hover:text-foreground"
            >
              بداية جديدة
            </button>
          </div>
        </div>
      )}

      {/* نافذة المحادثة */}
      <div className="mt-4 overflow-hidden rounded-2xl border border-primary/25 bg-card/50 backdrop-blur">
        <div ref={chatScrollRef} className="max-h-[52vh] min-h-[280px] space-y-3 overflow-y-auto p-4" aria-live="polite">
          {messages.map((m) =>
            m.from === "bot" ? (
              <div key={m.id} className="flex items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/35 bg-primary/10">
                  <CyberShieldLogo className="size-4.5" />
                </span>
                <div className="max-w-[85%] rounded-2xl rounded-ss-sm border border-primary/20 bg-background/70 px-3.5 py-2.5">
                  <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{m.text}</p>
                  {m.sub && <p className="mt-1 text-[10px] font-bold text-primary/60">{m.sub}</p>}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-se-sm border border-primary/35 bg-primary/15 px-3.5 py-2.5">
                  <p className="whitespace-pre-line text-sm font-bold leading-relaxed text-foreground" dir="auto">
                    {m.text}
                  </p>
                </div>
              </div>
            )
          )}
          {typing && (
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/35 bg-primary/10">
                <CyberShieldLogo className="size-4.5" />
              </span>
              <div className="flex items-center gap-1.5 rounded-2xl border border-primary/20 bg-background/70 px-4 py-3">
                <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
                <span className="text-xs text-muted-foreground">مساعد درعك يكتب…</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* منطقة الإجراءات — تتغير حسب المرحلة */}
        <div ref={actionAreaRef} className="border-t border-primary/15 p-4">
          {phase === "chat" && (
            <>
              {/* الإجابات السريعة */}
              <div className="flex flex-wrap gap-2" role="group" aria-label="إجابات سريعة">
                {quickReplies.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => handleChoice(currentStep!, o.value)}
                    disabled={typing}
                    className="rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2 text-xs font-bold text-amber-200 transition-all hover:border-primary/60 hover:bg-primary/15 disabled:opacity-50"
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {/* حقل الكتابة الحر */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = composer.trim();
                  if (!v) return;
                  setComposer("");
                  handleFreeText(v);
                }}
                className="mt-3 flex items-center gap-2"
              >
                <input
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  dir="auto"
                  maxLength={500}
                  placeholder="أو اكتب وصفك بكلماتك…"
                  aria-label="كتابة نص حر لمساعد درعك"
                  className="h-11 flex-1 rounded-xl border border-primary/25 bg-background/60 px-4 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-primary/60"
                />
                <button
                  type="submit"
                  disabled={typing || !composer.trim()}
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-opacity hover:bg-primary/90 disabled:opacity-40"
                  aria-label="إرسال"
                >
                  <Send className="size-4.5" aria-hidden />
                </button>
              </form>
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground/70">
                محادثتك محفوظة على جهازك فقط أثناء الجلسة — لا تُرسل إجاباتك لأي جهة إلا إن اخترت تجهيز بلاغ، وحينها تُحفظ ضمن البلاغ حصراً.
              </p>
            </>
          )}

          {/* توقف الأمان — خطر مباشر */}
          {phase === "safety" && (
            <div className="rounded-xl border border-red-500/45 bg-red-500/8 p-4" role="alert">
              <p className="flex items-center gap-2 text-sm font-black text-red-300">
                <AlertTriangle className="size-4.5" aria-hidden />
                سلامتك أولاً — توقفنا قليلاً
              </p>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-foreground/90">
                <li>• انتقل إن أمكن إلى مكان تشعر فيه بالأمان الآن.</li>
                <li>• شارك شخصاً تثق به ما يحدث فوراً — لا تحمل هذا وحدك.</li>
                <li>• إن شعرت بخطر حقيقي على حياتك فتواصل مع جهة الطوارئ المحلية المتاحة لك.</li>
                <li>• لا تواجه الشخص المهدد ولا تكشف مكانك أو تحركاتك.</li>
              </ul>
              <p className="mt-2 text-[10px] text-muted-foreground">
                نستطيع المتابعة معك الآن أو وقتما تكون مستعداً — ودرعك ليس جهة طوارئ رسمية ولا يقدر الاتصال بها نيابةً عنك.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPhase("chat");
                    const nextIdx = stepIdx + 1;
                    setStepIdx(nextIdx);
                    enterStep(nextIdx, answers);
                  }}
                  className="rounded-lg bg-primary px-4 py-2 text-xs font-extrabold text-primary-foreground hover:bg-primary/90"
                >
                  أنا بأمان الآن — أكمل المحادثة
                </button>
                <button
                  type="button"
                  onClick={() => navigate("dashboard")}
                  className="rounded-lg border border-border px-4 py-2 text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  احفظ وسأعود لاحقاً
                </button>
              </div>
            </div>
          )}

          {/* التقييم الأولي */}
          {phase === "assessment" && assessment && (
            <div className="rounded-xl border border-primary/30 bg-background/60 p-4">
              <p className="flex items-center gap-2 text-sm font-black text-foreground">
                <BrainCircuit className="size-4.5 text-primary" aria-hidden />
                تقييم أولي للحالة
              </p>
              <p
                className={`mt-3 inline-block rounded-full border px-3 py-1 text-xs font-black ${
                  assessment.category === "urgent"
                    ? "border-red-500/50 bg-red-500/10 text-red-300"
                    : assessment.category === "specialist"
                      ? "border-amber-400/50 bg-amber-400/10 text-amber-300"
                      : "border-emerald-400/50 bg-emerald-400/10 text-emerald-300"
                }`}
              >
                {assessment.title}
              </p>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{assessment.description}</p>
              {assessment.factors.length > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-black text-foreground">العوامل التي بُني عليها التوصية (من إجاباتك):</p>
                  <ul className="mt-1.5 space-y-1">
                    {assessment.factors.map((f) => (
                      <li key={f} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary/70" aria-hidden />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground/70">{assessment.disclaimer}</p>
              <button
                type="button"
                onClick={() => setPhase("plan")}
                className="mt-4 w-full rounded-xl bg-primary py-3 text-sm font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 hover:bg-primary/90"
              >
                اعرض خطة حمايتك
              </button>
            </div>
          )}

          {/* خطة الحماية */}
          {phase === "plan" && assessment && (
            <div className="rounded-xl border border-primary/30 bg-background/60 p-4">
              <p className="flex items-center gap-2 text-sm font-black text-foreground">
                <ShieldCheck className="size-4.5 text-primary" aria-hidden />
                خطة حمايتك
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{buildPlan(answers, assessment).intro}</p>
              <ul className="mt-3 space-y-2.5">
                {planSteps.map((s) => {
                  const done = checked.includes(s.id);
                  return (
                    <li
                      key={s.id}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        done ? "border-emerald-500/40 bg-emerald-500/8" : "border-border/70 bg-card/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() => setChecked((c) => (done ? c.filter((x) => x !== s.id) : [...c, s.id]))}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-start"
                          aria-pressed={done}
                        >
                          {done ? (
                            <CheckSquare className="mt-0.5 size-4.5 shrink-0 text-emerald-400" aria-hidden />
                          ) : (
                            <Square className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" aria-hidden />
                          )}
                          <span className="min-w-0">
                            <span className={`block text-[13px] font-extrabold ${done ? "text-emerald-300 line-through decoration-emerald-500/40" : "text-foreground"}`}>
                              {s.title}
                            </span>
                            <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">{s.detail}</span>
                          </span>
                        </button>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-black ${URGENCY_META[s.urgency].cls}`}>
                          {URGENCY_META[s.urgency].label}
                        </span>
                      </div>
                      {s.link && (
                        <a
                          href={s.link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            if (s.link!.href.startsWith("#")) {
                              e.preventDefault();
                              navigate("vault");
                            }
                          }}
                          className="mt-2 flex items-center gap-1 text-[11px] font-bold text-primary hover:text-amber-200"
                        >
                          {s.link.href.startsWith("#") ? <Vault className="size-3.5" aria-hidden /> : <ExternalLink className="size-3.5" aria-hidden />}
                          {s.link.label}
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground/70">{buildPlan(answers, assessment).note}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => prepareDraft(false)}
                  className="flex-1 rounded-xl bg-primary px-4 py-3 text-sm font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 hover:bg-primary/90"
                >
                  جهّز بلاغي الآن
                </button>
                <button
                  type="button"
                  onClick={() => prepareDraft(true)}
                  className="flex-1 rounded-xl border border-primary/40 bg-primary/8 px-4 py-3 text-sm font-extrabold text-amber-200 hover:bg-primary/15"
                >
                  أريد جهة مختصة
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhase("done");
                    sayQueue(["سعدنا بمساعدتك. الخطة تبقى محفوظة هنا، وإن احتجت تجهيز بلاغ لاحقاً فأنا موجود دائماً 🛡️"]);
                  }}
                  className="rounded-xl border border-border px-4 py-3 text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  الخطة تكفيني
                </button>
              </div>
            </div>
          )}

          {/* تجهيز البلاغ — مسودة قابلة للتعديل + موافقتان صريحتان */}
          {phase === "report" && draft && !submitted && (
            <div className="rounded-xl border border-primary/30 bg-background/60 p-4">
              <p className="flex items-center gap-2 text-sm font-black text-foreground">
                <ClipboardList className="size-4.5 text-primary" aria-hidden />
                مسودة بلاغك — عدّلها كما تحب
              </p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                بنيناها من إجابات محادثتك حصراً. كل الحقول قابلة للتعديل أو الحذف، وقرار الإرسال الأخير قرارك وحدك.
              </p>
              <div className="mt-3 space-y-3">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-black text-foreground/80">نوع الحالة</span>
                  <select
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                    className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-sm outline-none focus:border-primary/60"
                  >
                    {["تهديدات مباشرة", "ابتزاز مالي", "تهديد بنشر صور أو فيديو حميم", "اختراق حساب أو سرقة بيانات", "انتحال شخصية أو ملفات مزيفة", "حالة أخرى"].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-black text-foreground/80">المنصة</span>
                  <select
                    value={draft.platform}
                    onChange={(e) => setDraft({ ...draft, platform: e.target.value })}
                    className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-sm outline-none focus:border-primary/60"
                  >
                    {["واتساب", "تيليجرام", "إنستغرام", "فيسبوك", "X (تويتر)", "تيك توك", "سناب شات", "رسائل SMS / مكالمات", "ألعاب أو تطبيقات أخرى", "لا أعرف"].map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-black text-foreground/80">وصف الحادث (يمكنك حذف أي سطر لا تريد مشاركته)</span>
                  <textarea
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    rows={7}
                    maxLength={2000}
                    dir="auto"
                    className="w-full rounded-lg border border-primary/25 bg-background p-3 text-sm leading-relaxed outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-black text-foreground/80">حساب المشتبه به (اختياري — اسم مستخدم أو رابط)</span>
                  <input
                    value={draft.suspectHint}
                    onChange={(e) => setDraft({ ...draft, suspectHint: e.target.value })}
                    maxLength={300}
                    dir="auto"
                    className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-sm outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-black text-foreground/80">تاريخ تقريبي للحادث (اختياري)</span>
                  <input
                    type="date"
                    value={draft.incidentDate}
                    onChange={(e) => setDraft({ ...draft, incidentDate: e.target.value })}
                    className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-sm outline-none focus:border-primary/60"
                    dir="ltr"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-black text-foreground/80">قناة تواصل اختيارية</span>
                    <select
                      value={draft.contactPref}
                      onChange={(e) => setDraft({ ...draft, contactPref: e.target.value as DraftState["contactPref"] })}
                      className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-xs outline-none focus:border-primary/60"
                    >
                      <option value="none">بدون تواصل</option>
                      <option value="email">بريد إلكتروني</option>
                      <option value="messenger">تطبيق مراسلة (اسم مستخدم)</option>
                      <option value="inapp">رسالة داخل المنصة</option>
                    </select>
                  </label>
                  {(draft.contactPref === "email" || draft.contactPref === "messenger") && (
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-black text-foreground/80">عنوان القناة</span>
                      <input
                        value={draft.contactValue}
                        onChange={(e) => setDraft({ ...draft, contactValue: e.target.value })}
                        maxLength={120}
                        dir="auto"
                        className="h-10 w-full rounded-lg border border-primary/25 bg-background px-3 text-sm outline-none focus:border-primary/60"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* ما سيحدث بعد الإرسال — شفافية كاملة قبل الموافقة */}
              <div className="mt-4 rounded-lg border border-primary/25 bg-primary/5 p-3.5 text-[11px] leading-relaxed text-muted-foreground">
                <p className="font-black text-foreground">ماذا سيحدث بعد الإرسال؟</p>
                <ul className="mt-1.5 space-y-1">
                  <li>• يُحفظ بلاغك في قاعدة منصة درعك برقم مرجعي ورمز تتبع خاص بك.</li>
                  <li>• يراه فريق مراجعة درعك فقط، عبر لوحة محمية برمز إداري.</li>
                  <li>• لا يُنشر بلاغك ولا يُرسل لأي جهة رسمية أو خارجية في هذه النسخة التجريبية.</li>
                  <li>• يمكنك متابعة حالته في أي وقت بالمرجع والرمز، وطلب رسائل دعم.</li>
                </ul>
              </div>

              {/* الموافقتان المنفصلتان — لا موافقة خارجية محددة مسبقاً */}
              <div className="mt-3 space-y-2.5">
                <div className="flex items-start justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/8 px-3.5 py-3">
                  <Label htmlFor="consent-storage" className="text-[11px] font-bold leading-relaxed text-foreground">
                    أوافق على حفظ بلاغي داخل منصة درعك لغرض المراجعة (إلزامي للإرسال)
                  </Label>
                  <Switch id="consent-storage" checked={consentStorage} onCheckedChange={setConsentStorage} />
                </div>
                <div className="flex items-start justify-between gap-3 rounded-lg border border-border px-3.5 py-3">
                  <Label htmlFor="consent-referral" className="text-[11px] font-bold leading-relaxed text-muted-foreground">
                    أوافق مبدئياً على إحالة بلاغي مستقبلاً لجهة مختصة بعد تفعيل التعاون الرسمي — اختياري وغير محدد مسبقاً، ولن تُحال لأي جهة الآن
                  </Label>
                  <Switch id="consent-referral" checked={consentReferral} onCheckedChange={setConsentReferral} />
                </div>
              </div>

              {expiredReportAttempt && (
                <div role="alert" className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
                  <p>{EXPIRED_SUBMISSION_GUIDANCE}</p>
                  <button
                    type="button"
                    disabled={submitting}
                    className="mt-3 rounded-lg border border-amber-400/40 px-3 py-2 font-bold hover:bg-amber-500/10 disabled:opacity-45"
                    onClick={() => {
                      clearSubmissionAttempt("assistant");
                      reportAttemptRef.current = null;
                      setExpiredReportAttempt(false);
                    }}
                  >
                    بدء بلاغ جديد بهذه البيانات
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={submitReport}
                disabled={!consentStorage || submitting}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 text-sm font-extrabold text-primary-foreground shadow-[0_8px_30px_-10px] shadow-primary/60 transition-all hover:bg-primary/90 disabled:opacity-45"
              >
                {submitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {submitting ? "جارٍ حفظ البلاغ…" : "إرسال البلاغ"}
              </button>
              <button
                type="button"
                onClick={() => setPhase("plan")}
                className="mt-2 w-full rounded-xl border border-border py-2.5 text-xs font-bold text-muted-foreground hover:text-foreground"
              >
                رجوع إلى الخطة — لم أقرر بعد
              </button>
            </div>
          )}

          {/* نجاح الإرسال — بعد تأكيد الخادم حصراً */}
          {phase === "report" && submitted && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/8 p-4">
              <p className="flex items-center gap-2 text-sm font-black text-emerald-300">
                <ShieldCheck className="size-4.5" aria-hidden />
                تم استلام بلاغك وتأكيده من الخادم
              </p>
              <div className="mt-3 space-y-2" dir="ltr">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-background/70 px-3 py-2.5">
                  <div>
                    <p className="text-[10px] font-bold text-muted-foreground">الرقم المرجعي</p>
                    <p className="font-mono text-lg font-black tracking-wider text-amber-200">{submitted.reference}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(submitted.reference).then(() => toast.success("تم نسخ الرقم المرجعي"));
                    }}
                    className="rounded-lg border border-primary/30 px-3 py-1.5 text-[11px] font-bold text-primary hover:bg-primary/10"
                  >
                    نسخ
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-background/70 px-3 py-2.5">
                  <div>
                    <p className="text-[10px] font-bold text-muted-foreground">رمز التتبع الخاص بك — يُعرض مرة واحدة فقط</p>
                    <p className="font-mono text-lg font-black tracking-wider text-amber-200">{submitted.accessCode}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(submitted.accessCode).then(() => toast.success("تم نسخ رمز التتبع"));
                    }}
                    className="rounded-lg border border-primary/30 px-3 py-1.5 text-[11px] font-bold text-primary hover:bg-primary/10"
                  >
                    نسخ
                  </button>
                </div>
                {submitted.deletionPin && (
                  <div className="rounded-lg border border-red-500/40 bg-red-500/8 px-3 py-2.5">
                    <p className="text-[10px] font-bold text-red-200">رمز الحذف الذاتي — يُعرض مرة واحدة فقط</p>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p className="font-mono text-lg font-black tracking-widest text-red-300" dir="ltr">{submitted.deletionPin}</p>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(submitted.deletionPin).then(() => toast.success("تم نسخ رمز الحذف"));
                        }}
                        className="rounded-lg border border-red-500/40 px-3 py-1.5 text-[11px] font-bold text-red-300 hover:bg-red-500/10"
                      >
                        نسخ
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] leading-relaxed text-red-200/80">
                      يتيح حذف بلاغك ذاتياً من «إدارة / حذف بلاغاتي» — متاحاً فقط قبل بدء الجهة المختصة معالجته رسمياً.
                    </p>
                  </div>
                )}
              </div>
              <ul className="mt-3 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
                <li>• احفظ الرموز في مكان آمن الآن — لا نستطيع استعادتها لأنها لا تُخزَّن نصاً في الخادم إطلاقاً.</li>
                <li>• رموزك محفوظة أيضاً على هذا الجهاز في «إدارة / حذف بلاغاتي» — امسحها على الأجهزة المشتركة.</li>
                <li>• بلاغك لم يُرسل لأي جهة خارجية، ولن يُحال إلا بموافقتك الصريحة عند تفعيل التعاون الرسمي.</li>
                <li>• لا تدفع ولا ترسل أي محتوى إضافي للمُبتزّ مهما حدث.</li>
              </ul>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => navigate("track")}
                  className="rounded-xl bg-primary py-3 text-sm font-extrabold text-primary-foreground hover:bg-primary/90"
                >
                  متابعة بلاغك
                </button>
                <button
                  type="button"
                  onClick={() => navigate("vault")}
                  className="rounded-xl border border-primary/40 bg-primary/8 py-3 text-sm font-extrabold text-amber-200 hover:bg-primary/15"
                >
                  خزانة الأدلة
                </button>
              </div>
            </div>
          )}

          {/* الختام */}
          {phase === "done" && (
            <div className="rounded-xl border border-primary/30 bg-background/60 p-4 text-center">
              <LifeBuoy className="mx-auto size-8 text-primary" aria-hidden />
              <p className="mt-2 text-sm font-extrabold text-foreground">في خدمتك دائماً 🛡️</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                خطتك محفوظة على جهازك. يمكنك العودة لهذه المحادثة في أي وقت، أو فتح متابعة بلاغ أو خزانة الأدلة من التنقل.
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => navigate("track")} className="rounded-lg border border-primary/30 px-3.5 py-2 text-xs font-bold text-amber-200 hover:bg-primary/10">
                  متابعة بلاغ
                </button>
                <button type="button" onClick={() => navigate("vault")} className="rounded-lg border border-primary/30 px-3.5 py-2 text-xs font-bold text-amber-200 hover:bg-primary/10">
                  خزانة الأدلة
                </button>
                <button type="button" onClick={() => navigate("tips")} className="rounded-lg border border-primary/30 px-3.5 py-2 text-xs font-bold text-amber-200 hover:bg-primary/10">
                  التوعية الرقمية
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
        <AlertTriangle className="size-3.5 text-amber-400" aria-hidden />
        درعك منصة تجريبية مساندة — ليست جهة طوارئ ولا إنفاذ قانون، ولا تضمن إزالة محتوى أو ملاحقة أحد.
      </p>
    </section>
  );
}
