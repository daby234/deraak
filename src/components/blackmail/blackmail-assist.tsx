"use client";

/**
 * طلب مساندة سرّي — استشارة أمنية، دعم نفسي، إرشاد.
 * نفس مبدأ البلاغ: بلا اسم أو رقم إلزامي، وقناة تواصل اختيارية بحتة.
 */
import { useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Copy, HeartHandshake, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ASSISTANCE_TOPICS, CONTACT_PREFS } from "@/lib/blackmail/constants";

import { clearSubmissionAttempt, EXPIRED_SUBMISSION_GUIDANCE, submissionAttempt, type SubmissionAttempt } from "@/lib/blackmail/submission-key";

interface SubmitResult {
  reference: string;
  accessCode: string;
}

export function BlackmailAssist() {
  const attemptRef = useRef<SubmissionAttempt | null>(null);
  const [topic, setTopic] = useState<string>("");
  const [message, setMessage] = useState("");
  const [contactPref, setContactPref] = useState<"none" | "email" | "messenger" | "inapp">("none");
  const [contactValue, setContactValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expiredAttempt, setExpiredAttempt] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  function validate(): string | null {
    if (!topic) return "اختر موضوع المساندة";
    if (message.trim().length < 15) return "اكتب 15 حرفاً على الأقل حتى نفهم ما تحتاج";
    if ((contactPref === "email" || contactPref === "messenger") && !contactValue.trim()) return "اخترت قناة تواصل — اكتب عنوانها أو غيّر الاختيار";
    if (contactPref === "email" && contactValue.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactValue.trim())) {
      return "صيغة البريد الإلكتروني غير صحيحة";
    }
    return null;
  }

  async function submit() {
    const v = validate();
    if (submitting) return;
    if (v) {
      setError(v);
      return;
    }
    setError(null);
    setExpiredAttempt(false);
    setSubmitting(true);
    try {
      const payload = { topic, message: message.trim(), contactPref,
        contactValue: contactPref === "email" || contactPref === "messenger" ? contactValue.trim() : "" };
      attemptRef.current = await submissionAttempt(payload, attemptRef.current, "assistance");
      const res = await fetch("/api/blackmail/assistance", {
        signal: AbortSignal.timeout(25_000),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, idempotencyKey: attemptRef.current.idempotencyKey }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 410) {
        setExpiredAttempt(true);
        setError(EXPIRED_SUBMISSION_GUIDANCE);
        return;
      }
      if (!res.ok || typeof data?.reference !== "string" || typeof data?.accessCode !== "string") {
        setError(data?.error ?? "تعذر إرسال الطلب — أعد المحاولة");
        return;
      }
      setResult({ reference: data.reference, accessCode: data.accessCode });
      toast.success("وصلنا طلبك 🤝");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
        <Alert className="border-emerald-500/40 bg-emerald-500/10">
          <CheckCircle2 className="size-5 text-emerald-400" aria-hidden />
          <AlertTitle className="text-emerald-200">طلبك مسجّل بأمان</AlertTitle>
          <AlertDescription className="text-sm leading-relaxed text-emerald-100/90">
            احفظ الرقم المرجعي ورمز التتبع لتتابع الحالة:
            <span className="mx-2 mt-2 inline-flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-1.5 font-mono text-sm font-extrabold" dir="ltr">
              {result.reference} / {result.accessCode}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard
                    .writeText(`${result.reference} / ${result.accessCode}`)
                    .then(() => toast.success("نُسخ المرجع والرمز 📋"))
                    .catch(() => toast.error("تعذر النسخ"));
                }}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label="نسخ المرجع والرمز"
              >
                <Copy className="size-3.5" aria-hidden />
              </button>
            </span>
            <span className="mt-2 block text-xs text-amber-300">
              ⚠️ رمز التتبع يُعرض مرة واحدة — احفظه الآن في مكان آمن.
            </span>
          </AlertDescription>
        </Alert>
        <Button
          variant="outline"
          onClick={() => {
            attemptRef.current = null;
            clearSubmissionAttempt("assistance");
            setExpiredAttempt(false);
            setResult(null);
            setTopic("");
            setMessage("");
            setContactPref("none");
            setContactValue("");
          }}
        >
          إرسال طلب آخر
        </Button>
      </motion.div>
    );
  }

  return (
    <div className="space-y-4">
      <Alert className="border-violet-500/30 bg-violet-500/5">
        <HeartHandshake className="size-5 text-violet-300" aria-hidden />
        <AlertTitle className="text-violet-200">مساندة بلا حكم ولا أسئلة محرجة</AlertTitle>
        <AlertDescription className="text-sm leading-relaxed text-muted-foreground">
          اطلب استشارة أمنية أو دعماً نفسياً أو إرشاداً — ما تكتبه يبقى في قاعدة المنصة المحمية ولا يظهر لأي مستخدم آخر.
        </AlertDescription>
      </Alert>

      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div>
          <Label htmlFor="ab-assist-topic" className="text-sm font-bold">ما تحتاجه *</Label>
          <Select value={topic} onValueChange={setTopic}>
            <SelectTrigger id="ab-assist-topic" className="mt-1.5" aria-label="موضوع المساندة">
              <SelectValue placeholder="اختر الموضوع…" />
            </SelectTrigger>
            <SelectContent>
              {ASSISTANCE_TOPICS.map((t) => (
                <SelectItem key={t} value={t}>{t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <Label htmlFor="ab-assist-msg" className="text-sm font-bold">اكتب طلبك *</Label>
            <span className="text-[11px] text-muted-foreground">{message.length}/2000</span>
          </div>
          <Textarea
            id="ab-assist-msg"
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 2000))}
            placeholder="مثال: أريد تأمين حساب واتساب لأن شخصاً يحاول دخوله، ولا أعرف من أين أبدأ…"
            className="mt-1.5 min-h-28 resize-y leading-relaxed"
            aria-required="true"
          />
        </div>

        <fieldset className="mt-5 rounded-lg border border-border bg-background/40 p-4">
          <legend className="px-1 text-sm font-extrabold text-foreground">قناة التواصل المفضّلة (اختيارية كلياً)</legend>
          <RadioGroup value={contactPref} onValueChange={(v) => setContactPref(v as typeof contactPref)} className="mt-3 space-y-2.5">
            {(Object.entries(CONTACT_PREFS) as Array<[typeof contactPref, string]>).map(([id, label]) => (
              <div key={id} className="flex items-start gap-2.5">
                <RadioGroupItem id={`ab-assist-contact-${id}`} value={id} className="mt-0.5" />
                <Label htmlFor={`ab-assist-contact-${id}`} className="cursor-pointer text-sm font-semibold leading-relaxed text-foreground/90">
                  {label}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {(contactPref === "email" || contactPref === "messenger") && (
            <div className="mt-3">
              <Label htmlFor="ab-assist-contact" className="text-sm font-bold">عنوان القناة</Label>
              <Input
                id="ab-assist-contact"
                value={contactValue}
                onChange={(e) => setContactValue(e.target.value.slice(0, 120))}
                placeholder="name@proton.me أو @username"
                className="mt-1.5"
                dir="auto"
              />
            </div>
          )}
        </fieldset>

        {/* تعليمات تواصل آمن */}
        <div className="mt-4 rounded-lg border border-primary/25 bg-primary/5 p-4">
          <p className="flex items-center gap-2 text-sm font-extrabold text-primary">
            <Lock className="size-4" aria-hidden />
            تعليمات التواصل الآمن
          </p>
          <ul className="mt-2 list-inside space-y-1.5 text-xs leading-relaxed text-foreground/85">
            <li>• استخدم جهازاً ومتصفحاً تثق بهما — ويفضَّل جهازاً غير الذي يراقبه المُبتزّ.</li>
            <li>• البريد المؤقت أو حساب مراسلة جديد جيد للتواصل، لكن أنشئه بعيداً عن حساباتك المعتادة.</li>
            <li>• لا تشارك موقعك الجغرافي أو صورك الشخصية مع أي شخص يزعم أنه من «فريق الدعم» إلا عبر قنوات المنصة نفسها.</li>
            <li>• لن نطلب منك أبداً كلمات مرور أو رموز تحقق أو تحويل مالي — من يطلب ذلك هو محتال آخر.</li>
          </ul>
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
              clearSubmissionAttempt("assistance");
              attemptRef.current = null;
              setExpiredAttempt(false);
              setError(null);
            }}
          >
            بدء طلب جديد بهذه البيانات
          </Button>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="gap-2 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500"
          >
            {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <HeartHandshake className="size-4" aria-hidden />}
            {submitting ? "جارٍ الإرسال…" : "إرسال طلب المساندة"}
          </Button>
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <AlertTriangle className="size-3.5" aria-hidden />
            نسخة العرض تحفظ الطلب محلياً — لا يتصل بأي جهة خارجية.
          </p>
        </div>
      </div>
    </div>
  );
}
