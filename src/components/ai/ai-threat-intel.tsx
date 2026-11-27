"use client";

/**
 * استخبارات التهديدات — تقرير تعريفي شامل عن تهديد أو برمجية خبيثة أو
 * أسلوب هجوم: وصفه، انتشار، علاماته المميزة IOCs، آلية عمله، كشفه وحمايتك منه.
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  Bug,
  Crosshair,
  Eye,
  Loader2,
  Radar,
  ShieldPlus,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { HonestNote, ModeBadge, ResultCard, type AiMode, type EngineChoice, type EngineUsedUI } from "@/components/ai/ai-shared";

import { ExternalConsentRow, LocalModeBadge } from "@/components/ai/external-consent";
interface IntelResponse {
  indicatorEnrichment?: { status: string; kind: string | null; value: string | null; providers: Array<{ id: string; label: string; configured: boolean; verdict?: string; observedAt?: string; source?: string }>; note: string } | null;
  mode: AiMode;
  engine?: EngineUsedUI;
  note?: string;
  name: string;
  aliases: string[];
  summary: string;
  spread: string[];
  indicators: string[];
  targets: string[];
  mechanism: string[];
  detection: string[];
  protection: string[];
  recent_trends: string[];
  caveats: string[];
  disclaimer: string;
}

const QUICK_THREATS = ["تصيد إلكتروني (Phishing)", "برمجية فدية (Ransomware)", "برمجية تجسس (Spyware)", "هجوم DDoS", "هندسة اجتماعية", "كيلوجر تسجيل ضغطات"];

function SectionList({ title, icon, items, ordered }: { title: string; icon: React.ReactNode; items: string[]; ordered?: boolean }) {
  if (!items.length) return null;
  const ListTag = ordered ? "ol" : "ul";
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground">
        {icon}
        {title}
      </p>
      <ListTag className="mt-1.5 space-y-1.5">
        {items.map((it, i) => (
          <li key={i} className="flex gap-2 text-xs leading-relaxed text-foreground/85">
            <span className="shrink-0 font-extrabold text-cyan-400">{ordered ? `${i + 1}.` : "•"}</span>
            {it}
          </li>
        ))}
      </ListTag>
    </div>
  );
}

export function AiThreatIntel({ engine = "auto" }: { engine?: EngineChoice }) {
  const [threatName, setThreatName] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false); // v3.4.6 — افتراضياً محلي حصراً
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IntelResponse | null>(null);
  // v3.5.0 — إثراء مؤشر عام اختياري (نطاق/IP/بصمة/رابط) بموافقة منفصلة
  const [indicator, setIndicator] = useState("");
  const [indicatorConsent, setIndicatorConsent] = useState(false);

  async function getIntel(name?: string) {
    const q = (name ?? threatName).trim();
    if (q.length < 3) {
      setError("اكتب اسم التهديد أو نوعه (3 أحرف فأكثر)");
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ai/threat-intel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threatName: q, engine, consent, indicator: indicator.trim() || undefined, indicatorConsent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "تعذر إعداد التقرير — أعد المحاولة");
        return;
      }
      setResult(data as IntelResponse);
      toast.success("تقرير الاستخبارات جاهز");
    } catch {
      setError("انقطع الاتصال — أعد المحاولة");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <Radar className="size-4 text-cyan-300" aria-hidden />
          استخبارات التهديدات — اعرف عدوّك قبل أن يضربك
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          اكتب اسم تهديد أو برمجية خبيثة أو أسلوب هجوم وستحصل على تقرير تعريفي: ما هو، كيف ينتشر، علاماته المميزة
          التي تكشفه، من يستهدف، آلية عمله خطوة بخطوة، كيف تكشفه، وكيف تحمي نفسك منه.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="تهديدات جاهزة">
          {QUICK_THREATS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => void getIntel(t)}
              disabled={loading}
              className="rounded-full border border-border bg-background/60 px-3 py-1.5 text-[11px] font-bold text-muted-foreground transition-colors hover:border-cyan-500/40 hover:text-foreground disabled:opacity-60"
            >
              {t}
            </button>
          ))}
        </div>

        <div className="mt-4">
          <Label htmlFor="ai-ti-name" className="text-sm font-bold">اسم التهديد أو نوعه</Label>
          <Input
            id="ai-ti-name"
            value={threatName}
            onChange={(e) => setThreatName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !loading) void getIntel();
            }}
            placeholder="مثال: برمجية فدية، تروجان، تصيد بنك، هندسة اجتماعية…"
            maxLength={400}
            className="mt-1.5 text-sm"
          />
        </div>

        <ExternalConsentRow id="consent-intel" checked={consent} onChange={setConsent} />

        <label className="mt-3 flex items-start gap-2.5 rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-3 py-2.5">
        <input type="checkbox" checked={indicatorConsent} onChange={(e) => setIndicatorConsent(e.target.checked)} className="mt-0.5 size-4 accent-cyan-400" />
        <span className="text-[11px] font-bold leading-relaxed text-foreground">
          أوافق على إرسال <span className="text-cyan-300">النطاق/الIP/البصمة المعقّمة فقط</span> (لا المسار ولا الرموز ولا الأرقام ولا الرسائل) لمزود سمعة خارجي مهيأ — بلا مزود مهيأ تبقى النتيجة «غير متاحة» بصدق.
        </span>
      </label>
      <Input
        value={indicator}
        onChange={(e) => setIndicator(e.target.value)}
        placeholder="مؤشر عام للاختبار (اختياري): نطاق أو IP أو بصمة SHA-256"
        className="mt-2 text-xs"
        maxLength={300}
        aria-label="مؤشر للإثراء"
        dir="ltr"
      />

      <Button
          type="button"
          onClick={() => void getIntel()}
          disabled={loading || threatName.trim().length < 3}
          className="mt-4 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {loading ? "جارٍ إعداد التقرير…" : "قدّم التقرير"}
        </Button>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm font-bold text-red-300">
            {error}
          </div>
        )}
      </div>

      <LocalModeBadge privacyLocal={(result as { privacyLocal?: boolean } | null)?.privacyLocal} />
      {result?.indicatorEnrichment && (
        <div className="mt-3 rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3 text-xs">
          <h4 className="font-black text-foreground">إثراء المؤشر — بحالة صادقة لكل مزود</h4>
          <p className="mt-1 text-muted-foreground">
            النوع المعقّم: <span className="font-mono" dir="ltr">{result.indicatorEnrichment.kind ?? "—"}</span> ·
            القيمة: <span className="font-mono" dir="ltr">{result.indicatorEnrichment.value ?? "—"}</span> ·
            الحالة: <span className="font-bold">{result.indicatorEnrichment.status}</span>
          </p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {result.indicatorEnrichment.providers.map((pr) => (
              <li key={pr.id}>
                {pr.label}: {pr.configured ? `مهيأ — ${pr.verdict ?? "بانتظار"}` : "غير مهيأ على الخادم"}
                {pr.observedAt ? ` (وقت الملاحظة: ${new Date(pr.observedAt).toLocaleString("ar")}${pr.source ? ` — ${pr.source}` : ""})` : ""}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-muted-foreground">{result.indicatorEnrichment.note}</p>
        </div>
      )}
      {result && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <ResultCard title={result.name} icon={<Bug className="size-4 text-cyan-300" aria-hidden />}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <ModeBadge mode={result.mode} engine={result.engine} />
                {result.aliases.length > 0 && (
                  <span className="rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground" dir="auto">
                    يُعرف أيضاً بـ: {result.aliases.join(" / ")}
                  </span>
                )}
              </div>
              {result.note && <HonestNote>{result.note}</HonestNote>}
              <p className="text-sm leading-relaxed text-foreground/90">{result.summary}</p>

              <SectionList title="طرق الانتشار" icon={<TrendingUp className="size-3.5 text-amber-400" aria-hidden />} items={result.spread} />
              <SectionList title="العلامات المميزة (IOCs) — كشفه" icon={<Eye className="size-3.5 text-red-400" aria-hidden />} items={result.indicators} />
              <SectionList title="الفئات الأكثر استهدافاً" icon={<Crosshair className="size-3.5 text-cyan-400" aria-hidden />} items={result.targets} />
              <SectionList title="آلية العمل خطوة بخطوة" icon={<Bug className="size-3.5 text-orange-400" aria-hidden />} items={result.mechanism} ordered />
              <SectionList title="أدوات وطرق الكشف" icon={<Radar className="size-3.5 text-cyan-400" aria-hidden />} items={result.detection} />
              <SectionList title="الحماية والاستئصال" icon={<ShieldPlus className="size-3.5 text-emerald-400" aria-hidden />} items={result.protection} ordered />
              <SectionList title="اتجاهات عامة" icon={<TrendingUp className="size-3.5 text-cyan-400" aria-hidden />} items={result.recent_trends} />
            </div>
          </ResultCard>

          {result.caveats.length > 0 && <HonestNote>{result.caveats.join(" ")}</HonestNote>}
          <HonestNote>{result.disclaimer}</HonestNote>
        </motion.div>
      )}
    </div>
  );
}
