"use client";

/**
 * زر «تصدير بطاقة التحذير» + نافذة معاينة البطاقة.
 * يولّد صورة PNG من تقرير الفحص الفعلي (بلا بيانات مختلقة) ويوفر:
 *   - تحميل الصورة مباشرة
 *   - مشاركة عبر Web Share API (ملفات) مع سقوط آمن: حافظة ← تحميل
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ImageDown, Loader2, Share2, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { generateWarningCard, type WarningCardData } from "@/lib/warning-card";

export function WarningCardButton({
  data,
  className,
  label = "تصدير بطاقة التحذير",
}: {
  data: WarningCardData;
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const openRef = useRef(false);
  const previewRef = useRef<string | null>(null);
  const generationRef = useRef(0);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const revoke = useCallback(() => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    setPreviewUrl(null);
    setBlob(null);
  }, []);

  // إلغاء رابط المعاينة عند الإغلاق أو إلغاء تحميل المكون — لا تسريب ذاكرة
  useEffect(() => () => {
    generationRef.current++;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
  }, []);

  function changeOpen(next: boolean) {
    openRef.current = next;
    setOpen(next);
    if (!next) { generationRef.current++; revoke(); setBusy(false); }
  }

  async function generate() {
    const generation = ++generationRef.current;
    setBusy(true);
    try {
      const b = await generateWarningCard(data);
      // أُغلقت النافذة أثناء التوليد؟ لا نطبّق النتيجة ولا نُنشئ رابطاً يتيمة
      if (!openRef.current || generation !== generationRef.current) return;
      setBlob(b);
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      previewRef.current = URL.createObjectURL(b);
      setPreviewUrl(previewRef.current);
    } catch (e) {
      console.error("warning-card:", e);
      toast.error("تعذر توليد البطاقة — جرب مجدداً");
      changeOpen(false);
    } finally {
      if (generation === generationRef.current) setBusy(false);
    }
  }

  function download() {
    if (!previewUrl) return;
    const a = document.createElement("a");
    a.href = previewUrl;
    a.download = `deraak-warning-card-${Date.now()}.png`;
    a.click();
    toast.success("تم تحميل بطاقة التحذير 🖼️");
  }

  async function share() {
    if (!blob) return;
    const file = new File([blob], "deraak-warning-card.png", { type: "image/png" });
    const canShareFiles =
      typeof navigator !== "undefined" &&
      "share" in navigator &&
      "canShare" in navigator &&
      navigator.canShare?.({ files: [file] });
    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: "تحذير من درعك 🛡️",
          text: `⚠️ ${data.verdictLabel} — درجة الخطر ${data.score}/100\n${data.value}`,
        });
        return; // تمت المشاركة (أو ألغى المستخدم)
      } catch {
        return; // إلغاء المستخدم — لا رسالة خطأ
      }
    }
    // سقوط آمن: نسخ الصورة للحافظة ثم التحميل إن فشل النسخ أو تعلّق الطلب —
    // مهلة 3.5 ثانية تضمن حصول المستخدم على ردّ دائماً (نسخ أو تحميل)
    try {
      const item = new ClipboardItem({ "image/png": blob });
      await Promise.race([
        navigator.clipboard.write([item]),
        new Promise((_, reject) => setTimeout(() => reject(new Error("clipboard-timeout")), 3500)),
      ]);
      toast.success("الصورة في الحافظة — الصقها في أي محادثة 📋");
    } catch {
      download();
    }
  }

  return (
    <>
      <Button
        type="button"
        onClick={() => {
          changeOpen(true);
          void generate();
        }}
        className={
          className ??
          "gap-2 border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20"
        }
        aria-label={`${label} — الحكم: ${data.verdictLabel}`}
      >
        <ImageDown className="size-4" aria-hidden />
        {label}
      </Button>

      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ImageDown className="size-5 text-red-400" aria-hidden />
              بطاقة التحذير
            </DialogTitle>
            <DialogDescription>
              صورة جاهزة للمشاركة — حمّلها وأرسلها لتحمي من حولك من هذا العنصر الخطير
            </DialogDescription>
          </DialogHeader>

          {busy ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12" role="status" aria-live="polite">
              <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
              <p className="text-sm font-bold text-muted-foreground">جارٍ توليد البطاقة…</p>
            </div>
          ) : previewUrl ? (
            <>
              <img
                src={previewUrl}
                alt={`بطاقة تحذير من درعك: ${data.verdictLabel} — درجة الخطر ${data.score} من 100 — ${data.kindLabel}: ${data.value}`}
                className="w-full rounded-xl border border-border"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={share}
                  className="flex-1 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
                >
                  <Share2 className="size-4" aria-hidden />
                  مشاركة
                </Button>
                <Button type="button" onClick={download} variant="outline" className="flex-1 gap-2">
                  <Download className="size-4" aria-hidden />
                  تحميل الصورة
                </Button>
              </div>
              <button
                type="button"
                onClick={generate}
                className="text-center text-[11px] text-muted-foreground underline-offset-2 hover:underline"
              >
                إعادة توليد البطاقة
              </button>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
