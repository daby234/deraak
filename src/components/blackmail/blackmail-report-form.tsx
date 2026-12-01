"use client";

/**
 * نموذج البلاغ المجهول — بلا اسم ولا رقم هاتف إلزامياً (الحقول غير موجودة أصلاً).
 * تحقق كامل، حالة تحميل، أخطاء مضمنة، ولوحة نجاح تعرض المرجع + رمز التتبع مرة واحدة.
 * المرفقات الاختيارية تُرفع إلى خزانة الأدلة بعد إنشاء البلاغ وترتبط بمرجعه.
 */
import { useRef, useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileUp,
  Loader2,
  Route,
  Send,
  ShieldCheck,
  UserX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  BLACKMAIL_CATEGORIES,
  BLACKMAIL_PLATFORMS,
  CONTACT_PREFS,
  REPORT_MAX_ATTACHMENTS,
  VAULT_MAX_FILE_BYTES,
} from "@/lib/blackmail/constants";
import { consumeReportPrefill } from "@/lib/ai/handoff";
import { getVaultKey } from "@/lib/blackmail/vault-key";
import { clearSubmissionAttempt, EXPIRED_SUBMISSION_GUIDANCE, submissionAttempt, type SubmissionAttempt } from "@/lib/blackmail/submission-key";
import { addStoredCred } from "@/lib/blackmail/my-reports";
import type { BlackmailTab } from "@/components/blackmail/blackmail-section";

interface Attachment {
  file: File;
  category: string;
}

interface SubmitResult {
  reference: string;
  accessCode: string;
  deletionPin: string;
}

function fileCategory(f: File): string {
  if (f.type.startsWith("image/")) return "صورة";
  if (f.type === "application/pdf" || f.type.includes("document") || f.type.includes("word")) return "مستند";
  return "أخرى";
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

export function BlackmailReportForm({ onNavigate }: { onNavigate: (t: BlackmailTab) => void }) {
  const [category, setCategory] = useState<string>("");
  const [platform, setPlatform] = useState<string>("");
  const [description, setDescription] = useState("");
  const [suspectHint, setSuspectHint] = useState("");
  const [incidentDate, setIncidentDate] = useState("");
  const [contactPref, setContactPref] = useState<"none" | "email" | "messenger" | "inapp">("none");
  const [contactValue, setContactValue] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(0); // عدد المرفقات المرفوعة حتى الآن
  const [error, setError] = useState<string | null>(null);
  const [expiredAttempt, setExpiredAttempt] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const attemptRef = useRef<SubmissionAttempt | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  // تعبئة مسبقة من محلل الابتزاز (CYBER AI) إن وُجدت مسودة محفوظة محلياً — إضافة لا تغيّر أي سلوك قائم
  useEffect(() => {
    // Consume external storage only after mount; a cancelled mount must not lose the handoff.
    const timer = window.setTimeout(() => {
      const prefill = consumeReportPrefill();
      if (!prefill) return;
      if (prefill.category && BLACKMAIL_CATEGORIES.some((c) => c === prefill.category)) setCategory(prefill.category);
      if (prefill.platform && BLACKMAIL_PLATFORMS.some((p) => p === prefill.platform)) setPlatform(prefill.platform);
      if (prefill.description && prefill.description.length >= 20) setDescription(prefill.description.slice(0, 2000));
      if (prefill.suspectHint) setSuspectHint(prefill.suspectHint.slice(0, 300));
      toast.info(prefill.source ? `مسودة بلاغ من ${prefill.source} — راجعها وعدّلها قبل الإرسال` : "مسودة بلاغ جاهزة — راجعها وعدّلها قبل الإرسال");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    const next: Attachment[] = [...attachments];
    for (const f of Array.from(list)) {
      if (next.length >= REPORT_MAX_ATTACHMENTS) {
        setError(`الحد الأقصى ${REPORT_MAX_ATTACHMENTS} مرفقات للبلاغ الواحد`);
        break;
      }
      if (f.size > VAULT_MAX_FILE_BYTES) {
        setError(`«${f.name}» أكبر من 5 ميجابايت — اختر ملفاً أصغر أو ارفعه لاحقاً من الخزانة`);
        continue;
      }
      next.push({ file: f, category: fileCategory(f) });
    }
    setAttachments(next);
    if (fileInput.current) fileInput.current.value = "";
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  }

  function validate(): string | null {
    if (!category) return "اختر نوع الحالة من القائمة";
    if (!platform) return "اختر المنصة التي حدثت عبرها";
    if (description.trim().length < 20) return "الوصف قصير جداً — اكتب 20 حرفاً على الأقل";
    if (description.length > 2000) return "الوصف طويل جداً — الحد 2000 حرف";
    if ((contactPref === "email" || contactPref === "messenger") && !contactValue.trim()) return "اخترت قناة تواصل — اكتب عنوانها أو غيّر الاختيار إلى «بدون تواصل»";
    if (contactPref === "email" && contactValue.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactValue.trim())) {
      return "صيغة البريد الإلكتروني غير صحيحة";
    }
    return null;
  }

  async function submit() {
    if (submitting) return;
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError(null);
    setExpiredAttempt(false);
    setSubmitting(true);
    setUploading(0);
    try {
      const payload = {
        category,
        platform,
        description: description.trim(),
        suspectHint: suspectHint.trim(),
        incidentDate,
        contactPref,
        contactValue: contactPref === "none" || contactPref === "inapp" ? "" : contactValue.trim(),
      };
      const attempt = await submissionAttempt(payload, attemptRef.current, "report-form");
      attemptRef.current = attempt;
      const res = await fetch("/api/blackmail/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, idempotencyKey: attempt.idempotencyKey }),
        signal: AbortSignal.timeout(30_000),
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (res.status === 410) {
        setExpiredAttempt(true);
        setError(EXPIRED_SUBMISSION_GUIDANCE);
        return;
      }
      if (!res.ok || typeof data?.reference !== "string" || typeof data?.accessCode !== "string") {
        setError(data?.error ?? data?.note ?? "لم يكتمل إيصال البلاغ — أعد المحاولة بنفس النموذج");
        return;
      }

      // رفع المرفقات الاختيارية إلى الخزانة وربطها بمرجع البلاغ
      const saved: SubmitResult = {
        reference: data.reference,
        accessCode: data.accessCode,
        deletionPin: data.deletionPin ?? "",
      };
      // Show the durable receipt before optional uploads; their failure must never hide its secrets.
      setResult(saved);
      toast.success("تم استلام بلاغك بنجاح 🛡️");
      try {
        window.sessionStorage.setItem("deraak:track-prefill", JSON.stringify({ reference: saved.reference, accessCode: saved.accessCode }));
        window.dispatchEvent(new CustomEvent("deraak:track-prefill"));
      } catch { /* The visible receipt remains available when storage is blocked. */ }
      // حفظ بيانات الحذف الذاتي على هذا الجهاز — راحة استخدام فقط، والخادم يتحقق دائماً
      if (saved.deletionPin) {
        addStoredCred({ type: "blackmail", reference: saved.reference, pin: saved.deletionPin, createdAt: new Date().toISOString() });
      }
      if (attachments.length > 0) {
        for (let i = 0; i < attachments.length; i++) {
          try {
            const fd = new FormData();
            fd.append("file", attachments[i].file);
            fd.append("category", attachments[i].category);
            fd.append("reportRef", saved.reference);
            const up = await fetch("/api/blackmail/evidence", {
              method: "POST",
              headers: { "x-vault-key": getVaultKey(), "x-report-code": saved.accessCode },
              body: fd,
              signal: AbortSignal.timeout(30_000),
            });
            if (!up.ok) {
              const upData = await up.json().catch(() => ({}));
              toast.warning(`بلاغك محفوظ، لكن تعذر رفع «${attachments[i].file.name}» — ${upData.error ?? "أعد رفعه من الخزانة"}`);
            }
          } catch {
            toast.warning(`بلاغك محفوظ ورموزه ظاهرة. تعذر رفع «${attachments[i].file.name}» — يمكنك رفعه لاحقاً من الخزانة`);
          } finally {
            setUploading(i + 1);
          }
        }
      }
    } catch {
      setError("انقطع الاتصال — تحقق من الشبكة وأعد المحاولة");
    } finally {
      setSubmitting(false);
    }
  }

  function copy(text: string, label: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success(`${label} في الحافظة 📋`))
      .catch(() => toast.error("تعذر النسخ — انسخه يدوياً"));
  }

  // ---------- لوحة النجاح ----------
  if (result) {
    return (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
        <Alert className="border-emerald-500/40 bg-emerald-500/10">
          <CheckCircle2 className="size-5 text-emerald-400" aria-hidden />
          <AlertTitle className="text-emerald-200">تم استلام بلاغك — شجّاك على هذه الخطوة</AlertTitle>
          <AlertDescription className="text-sm leading-relaxed text-emerald-100/90">
            بلاغك الآن في قاعدة المنصة بانتظار المراجعة. لم يُنشر ولا أُرسل لأي جهة.
          </AlertDescription>
        </Alert>
        {submitting && attachments.length > 0 && <p role="status" className="text-xs text-muted-foreground">بلاغك محفوظ. جارٍ إكمال المرفقات: {uploading} من {attachments.length}</p>}

        <div className="rounded-xl border border-violet-500/40 bg-violet-500/5 p-4 sm:p-5">
          <p className="text-sm font-bold text-foreground">احفظ هذين الرمزين الآن — لن نستطيع استعادتهما لاحقاً:</p>
          <div className="mt-3 space-y-3">
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-[11px] font-bold text-muted-foreground">الرقم المرجعي — Reference</p>
              <div className="mt-1 flex items-center justify-between gap-2" dir="ltr">
                <span className="font-mono text-lg font-extrabold text-foreground">{result.reference}</span>
                <Button variant="outline" size="sm" onClick={() => copy(result.reference, "الرقم المرجعي")} aria-label="نسخ الرقم المرجعي">
                  <Copy className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-[11px] font-bold text-muted-foreground">رمز التتبع السري — Access Code</p>
              <div className="mt-1 flex items-center justify-between gap-2" dir="ltr">
                <span className="font-mono text-lg font-extrabold text-foreground">{result.accessCode}</span>
                <Button variant="outline" size="sm" onClick={() => copy(result.accessCode, "رمز التتبع")} aria-label="نسخ رمز التتبع">
                  <Copy className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
            {result.deletionPin && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/8 p-3">
                <p className="text-[11px] font-bold text-red-200">رمز الحذف الذاتي — Deletion PIN</p>
                <div className="mt-1 flex items-center justify-between gap-2" dir="ltr">
                  <span className="font-mono text-lg font-extrabold tracking-widest text-red-300">{result.deletionPin}</span>
                  <Button variant="outline" size="sm" onClick={() => copy(result.deletionPin, "رمز الحذف")} aria-label="نسخ رمز الحذف">
                    <Copy className="size-4" aria-hidden />
                  </Button>
                </div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-red-200/80">
                  يتيح لك حذف البلاغ ذاتياً من تبويب «إدارة / حذف بلاغاتي» — متاحاً فقط قبل أن تبدأ
                  الجهة المختصة معالجة البلاغ رسمياً. مستقل عن رمز التتبع، ولا يُخزَّن لدينا نصاً.
                </p>
              </div>
            )}
          </div>
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-amber-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            رمزا التتبع والحذف يُعرضان هذه المرة فقط ولا يُحفظان نصاً — اكتبهما في ورقة آمنة أو مدير كلمات مرور.
            قد يُحفظ رمز الحذف على هذا الجهاز في «إدارة بلاغاتي» إذا سمح المتصفح؛ احفظ كلا الرمزين بنفسك وامسح بياناتك من الأجهزة المشتركة.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button className="gap-2 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500" onClick={() => onNavigate("track")}>
            <Route className="size-4" aria-hidden />
            تتبع البلاغ الآن
          </Button>
          <Button
            variant="outline"
            className="gap-2"
            disabled={submitting}
            onClick={() => {
              attemptRef.current = null;
              clearSubmissionAttempt("report-form");
              setExpiredAttempt(false);
              setResult(null);
              setCategory("");
              setPlatform("");
              setDescription("");
              setSuspectHint("");
              setIncidentDate("");
              setContactPref("none");
              setContactValue("");
              setAttachments([]);
            }}
          >
            <Send className="size-4" aria-hidden />
            تقديم بلاغ آخر
          </Button>
        </div>
      </motion.div>
    );
  }

  // ---------- النموذج ----------
  return (
    <div className="space-y-4">
      <Alert className="border-violet-500/30 bg-violet-500/5">
        <UserX className="size-5 text-violet-300" aria-hidden />
        <AlertTitle className="text-violet-200">بلاغ مجهول فعلياً</AlertTitle>
        <AlertDescription className="text-sm leading-relaxed text-muted-foreground">
          لا يوجد في هذا النموذج أي حقل للاسم أو رقم الهاتف أو العنوان — لأننا لا نجمعها أصلاً.
          وإن أردت أن نتواصل معك، فعنوان التواصل اختياري كلياً وتحدده أنت.
        </AlertDescription>
      </Alert>

      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="space-y-4">
          <div>
            <Label htmlFor="ab-category" className="text-sm font-bold">نوع الحالة *</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="ab-category" className="mt-1.5" aria-label="نوع الحالة">
                <SelectValue placeholder="اختر النوع…" />
              </SelectTrigger>
              <SelectContent>
                {BLACKMAIL_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="ab-platform" className="text-sm font-bold">المنصة المستخدمة *</Label>
            <Select value={platform} onValueChange={setPlatform}>
              <SelectTrigger id="ab-platform" className="mt-1.5" aria-label="المنصة المستخدمة">
                <SelectValue placeholder="اختر المنصة…" />
              </SelectTrigger>
              <SelectContent>
                {BLACKMAIL_PLATFORMS.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <Label htmlFor="ab-desc" className="text-sm font-bold">وصف ما يحدث *</Label>
            <span className="text-[11px] text-muted-foreground">{description.length}/2000</span>
          </div>
          <Textarea
            id="ab-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
            placeholder="اشرح الحالة بأمانة: ماذا يطلب منك؟ منذ متى؟ هل أرسل شيئاً مُخيفاً؟ اكتب الحقائق دون أي بيانات تعرّفك إن لم ترغب."
            className="mt-1.5 min-h-32 resize-y leading-relaxed"
            aria-required="true"
          />
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <Label htmlFor="ab-suspect" className="text-sm font-bold">
              حساب المشتبه به / الرابط <span className="text-muted-foreground">(اختياري)</span>
            </Label>
            <Input
              id="ab-suspect"
              value={suspectHint}
              onChange={(e) => setSuspectHint(e.target.value.slice(0, 300))}
              placeholder="مثال: @username أو رابط ملف — اتركه فارغاً إن لم تعرفه"
              className="mt-1.5"
              dir="auto"
            />
          </div>
          <div>
            <Label htmlFor="ab-date" className="text-sm font-bold">
              تاريخ الحادث <span className="text-muted-foreground">(اختياري)</span>
            </Label>
            <Input
              id="ab-date"
              type="date"
              value={incidentDate}
              max={today}
              onChange={(e) => setIncidentDate(e.target.value)}
              className="mt-1.5"
            />
          </div>
        </div>

        {/* قناة التواصل الاختيارية */}
        <fieldset className="mt-5 rounded-lg border border-border bg-background/40 p-4">
          <legend className="px-1 text-sm font-extrabold text-foreground">كيف تفضّل أن نتواصل معك إن احتجنا؟</legend>
          <RadioGroup value={contactPref} onValueChange={(v) => setContactPref(v as typeof contactPref)} className="mt-3 space-y-2.5">
            {(Object.entries(CONTACT_PREFS) as Array<[typeof contactPref, string]>).map(([id, label]) => (
              <div key={id} className="flex items-start gap-2.5">
                <RadioGroupItem id={`ab-contact-${id}`} value={id} className="mt-0.5" />
                <Label htmlFor={`ab-contact-${id}`} className="cursor-pointer text-sm font-semibold leading-relaxed text-foreground/90">
                  {label}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {(contactPref === "email" || contactPref === "messenger") && (
            <div className="mt-3">
              <Label htmlFor="ab-contact-value" className="text-sm font-bold">عنوان القناة (اسم مستخدم أو بريد — بلا أرقام هواتف)</Label>
              <Input
                id="ab-contact-value"
                value={contactValue}
                onChange={(e) => setContactValue(e.target.value.slice(0, 120))}
                placeholder="مثال: name@proton.me أو @username"
                className="mt-1.5"
                dir="auto"
              />
            </div>
          )}
        </fieldset>

        {/* المرفقات الاختيارية */}
        <div className="mt-5 rounded-lg border border-dashed border-border bg-background/40 p-4">
          <p className="text-sm font-extrabold text-foreground">
            أدلة مرفقة <span className="text-muted-foreground">(اختياري — حتى {REPORT_MAX_ATTACHMENTS} ملفات، 5MB للملف)</span>
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            تُحفظ في خزانة أدلة جهازك بلا عناوين عامة وترتبط بمرجع البلاغ. لا ترسل صوراً حميمة هنا — الوصف يكفي للمراجعة.
          </p>
          {attachments.length > 0 && (
            <ul className="mt-3 space-y-2">
              {attachments.map((a, i) => (
                <li key={`${a.file.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <FileUp className="size-4 shrink-0 text-violet-300" aria-hidden />
                    <span className="truncate text-xs font-bold text-foreground" dir="auto">{a.file.name}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{fmtSize(a.file.size)} • {a.category}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(i)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-red-300"
                    aria-label={`إزالة ${a.file.name}`}
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {attachments.length < REPORT_MAX_ATTACHMENTS && (
            <label
              className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-background/50 px-3 py-2.5 text-xs font-bold text-muted-foreground transition-colors hover:border-violet-500/40 hover:text-foreground"
              htmlFor="ab-files"
            >
              <FileUp className="size-4" aria-hidden />
              إضافة ملفات أدلة
            </label>
          )}
          <input ref={fileInput} id="ab-files" type="file" multiple accept="image/*,.pdf,.txt,.doc,.docx" className="sr-only" onChange={(e) => addFiles(e.target.files)} aria-label="اختيار ملفات الأدلة" />
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
        {expiredAttempt && (
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            className="mt-3"
            onClick={() => {
              clearSubmissionAttempt("report-form");
              attemptRef.current = null;
              setExpiredAttempt(false);
              setError(null);
              // Keep the draft, attachments, and any saved tracking/deletion codes.
            }}
          >
            بدء بلاغ جديد بهذه البيانات
          </Button>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="gap-2 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500"
          >
            {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
            {submitting
              ? uploading > 0
                ? `جارٍ رفع الأدلة (${uploading}/${attachments.length})…`
                : "جارٍ الإرسال بأمان…"
              : "إرسال البلاغ بشكل مجهول"}
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            بالإرسال أنت توافق ألا نستخدم بياناتك لأي غرض خارج معالجة هذه الحالة.
          </p>
        </div>
      </div>
    </div>
  );
}
