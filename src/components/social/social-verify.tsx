"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BadgeCheck,
  ClipboardPaste,
  Loader2,
  MessageSquareText,
  ScanSearch,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getClientId } from "@/lib/client-id";
import { pushHistory } from "@/components/scanner/check-history";
import { MessageAnalyzer } from "@/components/social/message-analyzer";
import type { MessageAnalysis } from "@/lib/social-verification";

/** رسالة تجريبية تحتوي حساباً رسمياً موثقاً وآخر منتحلاً — لأغراض التجربة */
const SAMPLE_MESSAGE =
  "مبروك! فزت بجائزة أسبوعية 🎁 تابع حسابنا الرسمي https://www.instagram.com/netflix ثم راسلنا من حساب الجوائز https://instagram.com/netflix.gifts.win لتستلم جائزتك خلال 24 ساعة";

/**
 * قسم «فاحص الحسابات الرسمية» — محرك أوسرة وورم.
 * الإدخال هنا (صندوق النص + زر التحليل الكبير)، وعرض النتائج عبر
 * المكوّن المشترك MessageAnalyzer (وضع مُتحكَّم: النتائج تمرَّر من الأب)
 * — نفس عارض النتائج المستخدم داخل بلاغات المجتمع.
 */
export function SocialVerifySection() {
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<MessageAnalysis | null>(null);
  const queryClient = useQueryClient();

  async function handleAnalyze() {
    const text = message.trim();
    if (text.length < 3) {
      toast.error("الصق رسالة تحتوي روابط أولاً");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/analyze-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, clientId: getClientId() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error ?? "تعذر تحليل الرسالة");
      }
      const result = data as MessageAnalysis;
      setAnalysis(result);

      // إظهار التحليل فوراً في «آخر فحوصاتك» + مزامنة الخادم تمت تلقائياً في نقطة النهاية
      pushHistory({
        kind: "message",
        value: text.length > 120 ? text.slice(0, 120) + "…" : text,
        verdict: result.summary.verdict,
        score: result.summary.score,
        at: Date.now(),
      });
      queryClient.invalidateQueries({ queryKey: ["stats"] });

      if (result.social_found > 0) {
        toast.success(`تم تحليل ${result.social_found} حساب اجتماعي`);
      } else {
        toast.info("لم يُعثر على روابط حسابات اجتماعية في الرسالة");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تحليل الرسالة");
    } finally {
      setLoading(false);
    }
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || text.trim().length === 0) {
        toast.error("الحافظة فارغة");
        return;
      }
      setMessage(text.trim());
      setAnalysis(null);
      toast.success("تم اللصق من الحافظة ✅");
    } catch {
      toast.error("تعذر الوصول للحافظة — الصق يدوياً بالضغط المطول");
    }
  }

  return (
    <section id="social-verify" className="mx-auto w-full max-w-4xl scroll-mt-24 px-4">
      {/* الترويسة */}
      <div className="mb-5 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/30">
          <BadgeCheck className="size-7 text-primary" aria-hidden />
        </span>
        <h2 className="mt-3 text-2xl font-black text-foreground sm:text-3xl">
          فاحص الحسابات الرسمية
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          استلمت رسالة فيها رابط انستقرام أو إكس أو تيك توك أو يوتيوب؟ الصقها هنا
          وسيخبرك محرك <span className="font-bold text-foreground">أوسرة وورم</span> فوراً:
          هل الحساب <span className="font-bold text-emerald-400">مدرج في دليل درعك ✓</span> أم{" "}
          <span className="font-bold text-amber-400">غير مدرج ⚠</span>؟ الإدراج لا يثبت التوثيق المباشر، وعدم الإدراج لا يثبت الانتحال.
        </p>
      </div>

      {/* بطاقة الإدخال */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-bold text-foreground">
            <MessageSquareText className="size-4 text-primary" aria-hidden />
            نص الرسالة كاملاً
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={pasteFromClipboard}
              className="flex items-center gap-1 rounded-full border border-border bg-background/60 px-3 py-1 text-xs font-bold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              <ClipboardPaste className="size-3.5" aria-hidden />
              لصق
            </button>
            <button
              type="button"
              onClick={() => {
                setMessage(SAMPLE_MESSAGE);
                setAnalysis(null);
              }}
              className="flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-bold text-primary transition-colors hover:bg-primary/20"
            >
              <Sparkles className="size-3.5" aria-hidden />
              جرّب مثالاً
            </button>
          </div>
        </div>

        <Textarea
          id="social-message-input"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="الصق الرسالة كاملة (واتساب / تيليجرام / SMS) حتى لو كانت تحتوي عدة روابط…"
          rows={5}
          className="mt-3 resize-none bg-background/60 text-sm leading-relaxed"
        />

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            📸 انستقرام · 🐦 إكس · 🎵 تيك توك · ▶️ يوتيوب — يدعم عدة روابط في رسالة واحدة
          </p>
          <Button
            onClick={handleAnalyze}
            disabled={loading || message.trim().length < 3}
            size="lg"
            className="h-12 min-w-40 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
          >
            {loading ? (
              <Loader2 className="size-5 animate-spin" aria-hidden />
            ) : (
              <>
                <ScanSearch className="size-5" aria-hidden />
                حلّل الرسالة
              </>
            )}
          </Button>
        </div>
      </div>

      {/* النتائج — عبر المكوّن المشترك MessageAnalyzer (نفس العارض داخل البلاغات) */}
      {(loading || analysis) && (
        <div className="mt-4">
          <MessageAnalyzer
            messageText={message}
            selfTriggered={false}
            analysis={analysis}
            loading={loading}
          />
        </div>
      )}
    </section>
  );
}
