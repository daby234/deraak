"use client";

/**
 * محلل الابتزاز الذكي — الصق المحادثة أو ارفع لقطة شاشة.
 *
 * خصوصية صارمة معروضة للمستخدم:
 * - الملفات تُحلل في الذاكرة لحظياً ثم تضيع — لا تخزين على الخادم إطلاقاً.
 * - الصور اختيارية بموافقة صريحة (مربع تأكيد).
 * - النتيجة مؤشرات واحتمالات + مسودة بلاغ جاهزة تنتقل بنقرة إلى نموذج
 *   البلاغ المجهول في مركز مكافحة الابتزاز.
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  FileUp,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { navigateToSection, saveReportPrefill } from "@/lib/ai/handoff";
import {
  HonestNote,
  LEVEL_COLORS,
  LEVEL_LABELS_AR,
  LevelBadge,
  ModeBadge,
  ResultCard,
  ScoreBar,
  type AiMode,
} from "@/components/ai/ai-shared";

interface AnalyzerResponse {
  mode: AiMode;
  likelihood: string;
  probability: number;
  summary: string;
  indicators: Array<{ text: string; severity: "low" | "medium" | "high" | "critical" }>;
  accounts: string[];
  links: string[];
  phones: string[];
  amounts: string[];
  demands: string[];
  urgentActions: string[];
  draftReport: { category: string; description: string; suspectHint: string };
  caveats: string[];
  imageNotes: string[];
  disclaimer: string;
}

interface PendingFile {
  file: File;
  previewUrl?: string;
}

const MAX_FILES = 3;
const MAX_FILE_BYTES = 4 * 1024 * 1024;

const SEVERITY_STYLES: Record<string, string> = {
  critical: "border-red-500/40 bg-red-500/10 text-red-200",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-200",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  low: "border-border bg-muted/40 text-muted-foreground",
};

export function AiBlackmailAnalyzer() {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzerResponse | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // إلغاء روابط المعاينة عند تفكيك المكون — نظافة ذاكرة كاملة
  useEffect(() => {
    return () => {
      for (const f of files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    };
  }, [files]);

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    const next: PendingFile[] = [...files];
    for (const f of Array.from(list)) {
      if (next.length >= MAX_FILES) {
        setError(`الحد الأقصى ${MAX_FILES} ملفات للتحليل الواحد`);
        break;
      }
      if (f.size > MAX_FILE_BYTES) {
        setError(`«${f.name}» أكبر من 4 ميجابايت`);
        continue;
      }
      const okType = f.type.startsWith("image/") || f.type === "text/plain" || f.type === "application/json";
      if (!okType) {
        setError(`«${f.name}»: نحلل حالياً الصور والنصوص فقط`);
        continue;
      }
      next.push({ file: f, previewUrl: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined });
    }
    setFiles(next);
    if (fileInput.current) fileInput.current.value = "";
  }

  function removeFile(index: number) {
    setFiles((prev) => {
      const f = prev[index];
      if (f?.previewUrl) URL.revokeObjectURL(f.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function analyze() {
    if (!text.trim() && files.length === 0) {
      setError("الصق الرسائل أو ارفع ملفاً واحداً على الأقل");
      return;
    }
    if (files.length > 0 && !consent) {
      setError("أكد موافقتك على تحليل الملفات لحظياً دون حفظها — أو أزل الملفات وحلل النص فقط");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const payloadFiles = await Promise.all(
        files.map(async (f) => ({
          name: f.file.name,
          mime: f.file.type || "application/octet-stream",
          dataBase64: await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
            reader.onerror = () => reject(new Error("read-error"));
            reader.readAsDataURL(f.file);
          }),
        })),
      );
      const res = await fetch("/api/ai/blackmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, files: payloadFiles, consent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر التحليل — أعد المحاولة");
        return;
      }
      setResult(data as AnalyzerResponse);
      toast.success("اكتمل التحليل — راجع المؤشرات والمسودة أدناه");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  function sendToReportForm() {
    if (!result) return;
    saveReportPrefill({
      category: result.draftReport.category,
      description: result.draftReport.description,
      suspectHint: result.draftReport.suspectHint || undefined,
      source: "محلل الابتزاز الذكي — CYBER AI",
    });
    navigateToSection("blackmail", "report");
    toast.success("تمت تجهيز مسودة البلاغ — أكمل المراجعة وأرسلها بلا اسم ولا رقم");
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <ShieldAlert className="size-4 text-cyan-300" aria-hidden />
          محلل الابتزاز — استخراج المؤشرات وتجهيز البلاغ
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          الصق رسائل المُبتزّ (أو انسخ أهم عباراته) وارفع لقطة شاشة إن أحببت — يحدد النظام مؤشرات الابتزاز،
          يستخرج الحسابات والأرقام والمبالغ والمطالب، ويجهز مسودة بلاغ جاهزة للتقديم المجهول.
        </p>

        {/* تنبيه خصوصية */}
        <div className="mt-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3.5 py-2.5 text-xs leading-relaxed text-cyan-100/90">
          <span className="font-extrabold">خصوصية:</span> التحليل يجري في الذاكرة لحظياً — لا تُخزَّن رسائلك أو
          صورك على الخادم إطلاقاً. لا ترفع أكثر مما يلزم، ولا ترفع صورك الشخصية الخاصة إطلاقاً.
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-bl-text" className="text-sm font-bold">
            رسائل المُبتزّ أو وصف الحالة
          </Label>
          <Textarea
            id="ai-bl-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="الصق هنا نص المحادثة أو أبرز عبارات التهديد والمطالب…"
            rows={5}
            maxLength={6000}
            className="mt-1.5 text-sm"
          />
          <p className="mt-1 text-left text-[11px] text-muted-foreground">{text.length}/6000</p>
        </div>

        {/* الملفات */}
        <div className="mt-3">
          <Label className="text-sm font-bold">لقطات شاشة أو ملفات نصية (اختياري — حتى 3)</Label>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,.txt,.json"
            multiple
            onChange={(e) => addFiles(e.target.files)}
            className="sr-only"
            aria-label="اختيار ملفات للتحليل"
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-500/40 bg-cyan-500/5 px-4 py-3 text-sm font-bold text-cyan-200 transition-colors hover:bg-cyan-500/10"
          >
            <FileUp className="size-4" aria-hidden />
            اختر لقطات شاشة (صور) أو ملفات نصية
          </button>

          {files.length > 0 && (
            <ul className="mt-3 space-y-2">
              {files.map((f, i) => (
                <li key={i} className="flex items-center gap-2.5 rounded-lg border border-border bg-background/50 p-2.5">
                  {f.previewUrl ? (
                    <img src={f.previewUrl} alt={`معاينة ${f.file.name}`} className="size-11 rounded-md border border-border object-cover" />
                  ) : (
                    <span className="flex size-11 items-center justify-center rounded-md bg-muted">
                      <ImageIcon className="size-5 text-muted-foreground" aria-hidden />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold text-foreground">{f.file.name}</p>
                    <p className="text-[11px] text-muted-foreground">{(f.file.size / 1024).toFixed(0)} كيلوبايت</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeFile(i)}
                    className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-300"
                    aria-label={`إزالة ${f.file.name}`}
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {files.length > 0 && (
            <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-border bg-background/50 p-3">
              <Checkbox
                id="ai-bl-consent"
                checked={consent}
                onCheckedChange={(v) => setConsent(v === true)}
                className="mt-0.5"
              />
              <Label htmlFor="ai-bl-consent" className="cursor-pointer text-xs font-bold leading-relaxed text-foreground">
                أوافق على معالجة هذه الملفات لحظياً في الذاكرة دون أي حفظ — بما في ذلك إرسالها لخدمة نموذج التحليل
                (الرؤية) لإتمام القراءة. بلا الموافقة تُحلل الرسائل النصية فقط محلياً وتبقى الصور دون قراءة.
              </Label>
            </div>
          )}

          {files.length === 0 && (
            <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-border bg-background/50 p-3">
              <Checkbox
                id="ai-bl-consent-text"
                checked={consent}
                onCheckedChange={(v) => setConsent(v === true)}
                className="mt-0.5"
              />
              <Label htmlFor="ai-bl-consent-text" className="cursor-pointer text-xs font-bold leading-relaxed text-foreground">
                أوافق على إرسال النص المفحوص لخدمة النموذج اللغوي الخارجي لتحليل أعمق (لا يُخزَّن ولا يُحفظ). بلا
                الموافقة يكفي المحرك المحلي — إجابة أسرع وخصوصية أقصى وبلا أي إرسال خارجي.
              </Label>
            </div>
          )}
        </div>

        <Button
          type="button"
          onClick={() => void analyze()}
          disabled={loading || (!text.trim() && files.length === 0)}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Bot className="size-4" aria-hidden />}
          {loading ? "جارٍ التحليل — قد يأخذ عدة ثوانٍ…" : "حلل المؤشرات وجهّز المسودة"}
        </Button>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* النتيجة */}
      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          {/* لافتة الاحتمال */}
          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${LEVEL_COLORS[result.likelihood]?.border ?? "border-border"} ${LEVEL_COLORS[result.likelihood]?.bg ?? "bg-card"}`}>
            <div className="flex items-center gap-3">
              {result.likelihood === "urgent" || result.likelihood === "high" ? (
                <ShieldAlert className="size-7 shrink-0 text-red-300" aria-hidden />
              ) : (
                <ShieldCheck className="size-7 shrink-0 text-emerald-300" aria-hidden />
              )}
              <div>
                <p className="text-sm font-extrabold text-foreground">
                  احتمال وجود ابتزاز: {LEVEL_LABELS_AR[result.likelihood] ?? result.likelihood}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">تقدير مبدئي — وليس تأكيداً بوقوع جريمة</p>
              </div>
            </div>
            <ModeBadge mode={result.mode} />
          </div>

          <ResultCard title="القراءة الإجمالية" icon={<Bot className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-foreground/90">{result.summary}</p>
              <ScoreBar
                score={result.probability}
                barColor={result.likelihood === "urgent" ? "bg-red-400" : result.likelihood === "high" ? "bg-orange-400" : result.likelihood === "medium" ? "bg-amber-400" : "bg-emerald-400"}
                label="مؤشر الاحتمال (تقديري)"
              />

              {/* مؤشرات التهديد */}
              {result.indicators.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">المؤشرات المكتشفة:</p>
                  <ul className="mt-2 space-y-1.5">
                    {result.indicators.map((ind, i) => (
                      <li key={i} className={`rounded-lg border px-3 py-2 text-xs font-bold leading-relaxed ${SEVERITY_STYLES[ind.severity] ?? SEVERITY_STYLES.low}`}>
                        {ind.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* المعلومات المستخرجة */}
              {(result.accounts.length > 0 || result.phones.length > 0 || result.links.length > 0 || result.amounts.length > 0) && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">معلومات مهمة للبلاغ (من النص نفسه):</p>
                  <div className="mt-2 space-y-2">
                    {result.accounts.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-extrabold text-foreground">حسابات:</span>
                        {result.accounts.map((a) => (
                          <code key={a} className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-cyan-200" dir="ltr">
                            {a}
                          </code>
                        ))}
                      </p>
                    )}
                    {result.phones.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-extrabold text-foreground">أرقام:</span>
                        {result.phones.map((p) => (
                          <code key={p} className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-cyan-200" dir="ltr">
                            {p}
                          </code>
                        ))}
                      </p>
                    )}
                    {result.links.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-extrabold text-foreground">روابط:</span>
                        {result.links.map((l) => (
                          <code key={l} className="max-w-full truncate rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-cyan-200" dir="ltr">
                            {l}
                          </code>
                        ))}
                      </p>
                    )}
                    {result.amounts.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-extrabold text-foreground">مبالغ مطلوبة:</span>
                        {result.amounts.map((a) => (
                          <code key={a} className="rounded-md border border-red-500/40 bg-red-500/10 px-1.5 py-0.5 font-mono text-[11px] text-red-200" dir="ltr">
                            {a}
                          </code>
                        ))}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {result.demands.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">المطالب الصريحة:</p>
                  <ul className="mt-1.5 space-y-1">
                    {result.demands.map((d, i) => (
                      <li key={i} className="rounded-md border border-red-500/30 bg-red-500/5 px-3 py-1.5 text-xs leading-relaxed text-red-100/90">
                        «{d}»
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.imageNotes.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-muted-foreground">قراءة الملفات المرفوعة:</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {result.imageNotes.map((n, i) => (
                      <li key={i} className="rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                        {n}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </ResultCard>

          {/* الإجراءات العاجلة */}
          <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-extrabold text-red-300">
              <ShieldAlert className="size-4" aria-hidden />
              ماذا تفعل الآن؟
            </p>
            <ul className="mt-3 space-y-2">
              {result.urgentActions.map((a, i) => (
                <li key={i} className="flex gap-2 text-sm leading-relaxed text-foreground/90">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden />
                  {a}
                </li>
              ))}
            </ul>
          </div>

          {/* مسودة البلاغ — الجسر إلى مركز مكافحة الابتزاز */}
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 sm:p-5">
            <p className="text-sm font-extrabold text-foreground">مسودة بلاغ مجهول — جاهزة للمراجعة والتقديم</p>
            <p className="mt-1 text-xs text-muted-foreground">نوع مقترح: <span className="font-bold text-violet-200">{result.draftReport.category}</span></p>
            <div className="mt-2.5 rounded-lg border border-border bg-background/60 p-3 text-sm leading-relaxed text-foreground/90">
              {result.draftReport.description}
            </div>
            {result.draftReport.suspectHint && (
              <p className="mt-2 text-xs text-muted-foreground">
                مشتبه به مقترح: <code className="font-mono text-cyan-200" dir="ltr">{result.draftReport.suspectHint}</code>
              </p>
            )}
            <Button
              type="button"
              onClick={sendToReportForm}
              className="mt-3.5 gap-2 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500"
            >
              افتح نموذج البلاغ مع تعبئة هذه البيانات
              <ArrowLeft className="size-4" aria-hidden />
            </Button>
            <p className="mt-2 text-[11px] text-muted-foreground">
              البلاغ مجهول بالكامل — لا اسم ولا رقم هاتف، ويصل فريق المراجعة مع تصنيف آلي مبدئي لخطورته.
            </p>
          </div>

          {result.caveats.length > 0 && (
            <HonestNote>
              {result.caveats.join(" ")}
            </HonestNote>
          )}
          <HonestNote>{result.disclaimer}</HonestNote>
        </motion.div>
      )}
    </div>
  );
}
