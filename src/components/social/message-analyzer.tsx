"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck, ExternalLink, Loader2, ShieldAlert } from "lucide-react";
import { getClientId } from "@/lib/client-id";
import { pushHistory } from "@/components/scanner/check-history";
import { VERDICT_META } from "@/lib/constants";
import {
  PLATFORM_META,
  type AccountVerdict,
  type MessageAnalysis,
  type SocialPlatform,
} from "@/lib/social-verification";
import "./message-analyzer.css";

export interface MessageAnalyzerProps {
  /** النص المراد تحليله — يُعرض داخل المكوّن عند showMessage */
  messageText: string;
  /** وضع مدمج ذاتي التشغيل: زر داخلي يستدعي API (افتراضي) */
  selfTriggered?: boolean;
  /** تسمية زر الفحص */
  buttonLabel?: string;
  /** عرض نص الرسالة داخل المكوّن — افتراضي: false */
  showMessage?: boolean;
  /** عرض شريط الحكم الإجمالي — افتراضي: true */
  showSummary?: boolean;
  /** عرض الروابط غير الاجتماعية — افتراضي: true */
  showOtherUrls?: boolean;
  /** عرض مصغّر (داخل بطاقات البلاغات) */
  compact?: boolean;
  /** وضع مُتحكَّم: النتائج تُمرَّر من المكوّن الأب بدل الطلب الذاتي */
  analysis?: MessageAnalysis | null;
  /** حالة التحميل في الوضع المُتحكَّم */
  loading?: boolean;
}

/**
 * شارة حالة الحساب — من كود المستخدم المرسل (getStatusBadge + MessageAnalyzer.css):
 * ✓ حساب رسمي موثّق (أزرق إنستغرام الرسمي) | ⚠️ حساب غير موثق (رمادي هادئ)
 */
function StatusBadge({ status }: { status: AccountVerdict["status"] }) {
  if (status === "official") {
    return (
      <span className="verified-badge shrink-0">
        <BadgeCheck className="size-3.5" aria-hidden />
        ✓ مدرج بدليل درعك
      </span>
    );
  }
  return (
    <span className="unverified-badge shrink-0">
      <ShieldAlert className="size-3.5" aria-hidden />
      ⚠️ الهوية غير مؤكدة
    </span>
  );
}

/**
 * بطاقة نتيجة حساب واحد — من تصميم المستخدم المرسل (link-card):
 * اسم المستخدم + المنصة، الرابط الأصلي قابل للنقر، الشارة، وآخر تحقق
 */
function LinkCard({ item, compact }: { item: AccountVerdict; compact?: boolean }) {
  const meta = PLATFORM_META[item.platform as SocialPlatform];
  return (
    <div
      className={`link-card ${item.isVerified ? "success" : "neutral"} ${compact ? "mt-2! p-2.5!" : "p-3!"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={compact ? "text-lg" : "text-xl"} aria-hidden>
            {meta.emoji}
          </span>
          <div className="min-w-0">
            <p className={`truncate font-extrabold text-foreground ${compact ? "text-xs" : "text-sm"}`} dir="ltr">
              @{item.username}
            </p>
            <p className={`truncate text-muted-foreground ${compact ? "text-[11px]" : "text-xs"}`}>
              {meta.label}
            </p>
          </div>
        </div>
        <StatusBadge status={item.status} />
      </div>

      {/* الرابط الأصلي — قابل للنقر كما في كود المستخدم */}
      <a
        href={/^(https?:\/\/|www\.)/i.test(item.original_url) ? (/^www\./i.test(item.original_url) ? "https://" + item.original_url : item.original_url) : "https://" + item.original_url}
        target="_blank"
        rel="noopener noreferrer"
        dir="ltr"
        className={`mt-2 flex items-center gap-1 break-all text-left font-semibold text-primary/80 underline decoration-primary/30 underline-offset-2 transition-colors hover:text-primary ${compact ? "text-[11px]" : "text-xs"}`}
        onClick={(e) => {
          // تحذير قبل فتح رابط مشبوه من حساب غير موثق
          if (!item.isVerified && !window.confirm("لا يمكن تأكيد هوية هذا الحساب من دليل درعك. هل تريد فتحه؟")) {
            e.preventDefault();
          }
        }}
      >
        <ExternalLink className="size-3 shrink-0" aria-hidden />
        {item.original_url}
      </a>

      {item.warning && (
        <p className={`mt-2 rounded-lg bg-amber-500/10 px-3 py-1.5 font-bold text-amber-400 ${compact ? "text-[11px]" : "text-xs"}`}>
          ⚠ {item.warning}
        </p>
      )}

      <small className={`meta-info ${compact ? "text-[10px]!" : ""}`}>
        آخر تحقق: {new Date(item.lastChecked).toLocaleDateString("ar")} · المصدر: {item.source}
      </small>
    </div>
  );
}

/**
 * مكوّن تحليل الرسائل «MessageAnalyzer» — من كود المستخدم المرسل، محوَّل
 * إلى معمارية درعك: Tailwind بدل ملف CSS منفصل، استدعاء نسبي للـ API
 * (/api/analyze-message) بدل localhost، تسجيل في سجل الفحوصات المتزامن،
 * وبطاقة نتيجة لكل حساب مع شارة التوثيق.
 *
 * وضعا التشغيل:
 *  - selfTriggered (افتراضي): زر «فحص الروابط» يستدعي API مباشرة — يُستخدم داخل البلاغات
 *  - مُتحكَّم: تمرير analysis/loading من الأب — يُستخدم في قسم الفاحص المستقل
 */
export function MessageAnalyzer({
  messageText,
  selfTriggered = true,
  buttonLabel = "فحص الروابط",
  showMessage = false,
  showSummary = true,
  showOtherUrls = true,
  compact = false,
  analysis: analysisProp,
  loading: loadingProp,
}: MessageAnalyzerProps) {
  const [analysisState, setAnalysisState] = useState<MessageAnalysis | null>(null);
  const [loadingState, setLoadingState] = useState(false);
  const queryClient = useQueryClient();

  const controlled = analysisProp !== undefined || loadingProp !== undefined;
  const analysis = controlled ? analysisProp : analysisState;
  const loading = controlled ? Boolean(loadingProp) : loadingState;

  async function analyzeMessage() {
    const text = messageText.trim();
    if (text.length < 3) {
      toast.error("النص قصير جداً — الصق رسالة تحتوي روابط");
      return;
    }
    setLoadingState(true);
    try {
      const response = await fetch("/api/analyze-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, clientId: getClientId() }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error ?? "تعذر تحليل الرسالة");
      }
      const result = data as MessageAnalysis;
      setAnalysisState(result);

      // إظهار التحليل في «آخر فحوصاتك» — الخادم سجّله تلقائياً
      if (!compact) {
        pushHistory({
          kind: "message",
          value: text.length > 120 ? text.slice(0, 120) + "…" : text,
          verdict: result.summary.verdict,
          score: result.summary.score,
          at: Date.now(),
        });
      }
      queryClient.invalidateQueries({ queryKey: ["stats"] });

      if (result.social_found > 0) {
        toast.success(`تم تحليل ${result.social_found} حساب اجتماعي`);
      } else {
        toast.info("لم يُعثر على روابط حسابات اجتماعية في النص");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحليل الرسالة");
    } finally {
      setLoadingState(false);
    }
  }

  const summaryMeta = analysis ? VERDICT_META[analysis.summary.verdict] : null;
  const hasDetails = Boolean(analysis?.details?.length);
  const showOtherBlock = showOtherUrls && Boolean(analysis?.other_urls?.length);

  return (
    <div className={compact ? "mt-2" : ""}>
      {/* نص الرسالة المعروض — كما في كود المستخدم */}
      {showMessage && messageText.trim() && (
        <p dir="auto" className="rounded-lg bg-background/40 px-3 py-2 text-sm leading-relaxed text-foreground/80">
          {messageText}
        </p>
      )}

      {/* حالة التحميل — «جاري التحقق من المصدر...» من كود المستخدم */}
      {loading && (
        <div className="flex items-center justify-center gap-2 py-4 text-sm font-bold text-primary">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          جاري التحقق من المصدر...
        </div>
      )}

      {/* النتائج — بطاقة لكل حساب، كما في كود المستخدم */}
      {!loading && analysis?.details && (
        <div className={compact ? "verification-results space-y-2" : "verification-results space-y-3"}>
          {/* الحكم الإجمالي */}
          {!compact && showSummary && summaryMeta && (
            <div className={`rounded-xl border p-4 ${summaryMeta.className}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-black">
                  {summaryMeta.emoji} {analysis.summary.note}
                </p>
                <span className="rounded-lg bg-background/40 px-2.5 py-1 text-xs font-extrabold" dir="ltr">
                  {analysis.summary.score}/100
                </span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-background/40">
                <div
                  className={`h-full rounded-full transition-all ${summaryMeta.barClassName}`}
                  style={{ width: `${Math.max(analysis.summary.score, 4)}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                وُجدت {analysis.links_found} رابط — منها {analysis.social_found} حسابات اجتماعية مُحلَّلة
              </p>
            </div>
          )}

          {hasDetails ? (
            analysis.details.map((item, index) => (
              <LinkCard key={`${item.platform}-${item.username}-${index}`} item={item} compact={compact} />
            ))
          ) : (
            !loading && (
              <p className={`py-2 text-center text-muted-foreground ${compact ? "text-[11px]" : "text-xs"}`}>
                لا توجد روابط حسابات اجتماعية قابلة للتحقق في هذا النص
              </p>
            )
          )}

          {/* روابط أخرى غير اجتماعية */}
          {showOtherBlock && (
            <div className="rounded-xl border border-border bg-card/70 p-4">
              <p className="text-sm font-bold text-foreground">🌐 روابط أخرى ليست حسابات اجتماعية</p>
              <ul className="mt-2 space-y-1">
                {analysis.other_urls.map((u) => (
                  <li key={u} dir="ltr" className="truncate rounded-lg bg-background/40 px-3 py-1.5 text-xs text-muted-foreground">
                    {u}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                🔎 افحصها بأمان من تبويب «رابط أو صفحة» أعلى الصفحة — أو الفحص الشامل من قسم «المسح المتقدم»
              </p>
            </div>
          )}
        </div>
      )}

      {/* زر الفحص — من كود المستخدم، في الوضع الذاتي فقط */}
      {selfTriggered && !controlled && (
        <button
          type="button"
          onClick={analyzeMessage}
          disabled={loading || messageText.trim().length < 3}
          className={`mt-3 inline-flex items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 ${
            compact ? "h-9 px-4 text-xs" : "h-11 px-5 text-sm"
          }`}
        >
          {loading ? "تحليل..." : buttonLabel}
        </button>
      )}
    </div>
  );
}

