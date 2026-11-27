"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertOctagon,
  CheckCircle2,
  Clipboard,
  Download,
  FileJson,
  Flag,
  HelpCircle,
  Loader2,
  MinusCircle,
  Radar,
  ShieldQuestion,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { VerifiedBadge } from "@/components/scanner/verified-badge";
import { MARK_META, markFromStatus, TIER_META, type ScanReport, type TestStatus } from "@/lib/security/scan-types";
import { badgeFromReport } from "@/lib/security/badges";
import { WarningCardButton } from "@/components/scanner/warning-card";

const TEST_ORDER = [
  { id: "structure", label: "تحليل بنية الرابط" },
  { id: "phishing", label: "كشف التصيّد الإلكتروني" },
  { id: "reputation", label: "فحص سمعة النطاق" },
  { id: "malware", label: "كشف البرمجيات الخبيثة" },
  { id: "impersonation", label: "كشف انتحال الهوية" },
  { id: "domain_age", label: "تحليل عمر النطاق" },
  { id: "redirects", label: "فحص إعادة التوجيه" },
  { id: "ssl", label: "تحليل شهادة SSL" },
  { id: "local_reports", label: "التحقق من بلاغات درعك" },
  { id: "threat_intel", label: "قواعد التهديدات الحية (OTX)" },
  { id: "content_scan", label: "تحليل محتوى الصفحة" },
];

const SCAN_STAGES = [
  "تحليل بنية الرابط والنطاق…",
  "استعلام قواعد التصيّد العالمية…",
  "فحص سمعة النطاق وعناوينه…",
  "البحث عن مؤشرات البرمجيات الخبيثة…",
  "مقارنة النطاق بالعلامات الرسمية…",
  "قراءة سجل تسجيل النطاق (RDAP)…",
  "تتبع سلسلة إعادة التوجيه بأمان…",
  "فحص شهادة TLS مباشرة…",
  "مطابقة بلاغات مجتمع درعك…",
  "استعلام قواعد التهديدات الحية (OTX)…",
  "تحليل محتوى الصفحة وعبارات التصيّد…",
];

const STATUS_META: Record<TestStatus, { icon: typeof CheckCircle2; cls: string; label: string; mark: string }> = {
  pass: { icon: CheckCircle2, cls: "text-emerald-400 bg-emerald-400/10 border-emerald-400/30", label: "نجح", mark: "✓" },
  warn: { icon: ShieldQuestion, cls: "text-amber-400 bg-amber-400/10 border-amber-400/30", label: "تحذير", mark: "⚠" },
  fail: { icon: XCircle, cls: "text-red-400 bg-red-400/10 border-red-400/30", label: "فشل", mark: "✕" },
  error: { icon: HelpCircle, cls: "text-slate-400 bg-slate-400/10 border-slate-400/30", label: "تعذر التحقق", mark: "؟" },
  skipped: { icon: MinusCircle, cls: "text-slate-500 bg-slate-500/10 border-slate-500/30", label: "لم يُتحقق", mark: "؟" },
};

function buildTextReport(r: ScanReport): string {
  const lines: string[] = [
    "🛡️ تقرير الفحص الشامل للروابط — منصة درعك",
    "═══════════════════════════════════════",
    `الرابط المفحوص: ${r.url}`,
    `وقت الفحص: ${new Date(r.scannedAt).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" })} (استغرق ${(r.durationMs / 1000).toFixed(1)} ثانية)`,
    "",
    `التقييم الأمني: ${r.score} من 100`,
    `مستوى الخطورة: ${TIER_META[r.tier].label}`,
    `الحالة الأمنية العامة: ${r.overall}`,
    r.badge ? `علامة التوثيق: ${badgeFromReport(r)?.label ?? ""}` : "علامة التوثيق: لا توجد",
    "",
    "── نتائج الاختبارات ──",
  ];
  const statusText: Record<string, string> = { pass: "✓ نجح", warn: "⚠ تحذير", fail: "✕ فشل", error: "؟ تعذر التحقق", skipped: "؟ لم يُتحقق" };
  // تفصيل الخطورة على الأبعاد الثلاثة (من get_final_verdict في محرك المستخدم)
  if (r.dimensions?.length) {
    lines.push("", "── تفصيل الخطورة على الأبعاد الثلاثة ──");
    for (const d of r.dimensions) {
      const coverageText = d.executed === d.total ? `${d.executed}/${d.total} اختبارات منفذة` : `${d.executed}/${d.total} منفذة — تغطية جزئية`;
      lines.push(`• ${d.label}: ${d.score}/${d.max} نقطة (${coverageText})`);
    }
  }
  for (const t of r.tests) {
    lines.push(`• ${t.label}: ${statusText[t.status]} (وزنه ${t.weight}/${t.maxWeight})`);
    lines.push(`  ${t.detail}`);
    if (t.evidence) lines.push(`  الأدلة: ${t.evidence}`);
    if (t.recheckAfter) lines.push(`  إعادة المراجعة: ${new Date(t.recheckAfter).toLocaleDateString("ar")}`);
    if (t.sources.length) lines.push(`  المصادر: ${t.sources.join("، ")}`);
  }
  if (r.reasons.length) {
    lines.push("", "── أسباب الاشتباه ──");
    r.reasons.forEach((x, i) => lines.push(`${i + 1}. ${x}`));
  }
  lines.push("", "── مصادر المعلومات ──");
  for (const s of r.sources) lines.push(`• ${s.name} — ${s.count.toLocaleString("ar")} سجل (تحديث ${new Date(s.fetchedAt).toLocaleString("ar", { dateStyle: "short" })})`);
  lines.push("", "── التوصية النهائية ──", r.recommendation);
  lines.push("", "— أُنتج هذا التقرير آلياً بواسطة محرك الفحص الشامل في منصة درعك —");
  return lines.join("\n");
}

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function AdvancedScanSection() {
  const [input, setInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [stage, setStage] = useState(0);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const badge = useMemo(() => (report ? badgeFromReport(report) : null), [report]);

  async function runScan() {
    const value = input.trim();
    if (value.length < 3) {
      toast.error("أدخل رابطاً صالحاً أولاً");
      return;
    }
    setScanning(true);
    setError(null);
    setReport(null);
    setStage(0);
    const timer = setInterval(() => setStage((s) => Math.min(s + 1, SCAN_STAGES.length - 1)), 2400);
    try {
      const res = await fetch("/api/scan/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "فشل الفحص");
      setReport(data.report as ScanReport);
      toast.success("اكتمل الفحص الشامل");
    } catch (err) {
      setError(err instanceof Error ? err.message : "فشل الفحص الشامل");
    } finally {
      clearInterval(timer);
      setScanning(false);
    }
  }

  async function shareReport() {
    if (!report) return;
    const text = buildTextReport(report);
    try {
      if (navigator.share) {
        await navigator.share({ title: "تقرير فحص شامل — درعك", text });
        return;
      }
      await navigator.clipboard.writeText(text);
      toast.success("التقرير منسوخ للحافظة");
    } catch {
      /* المستخدم ألغى المشاركة */
    }
  }

  function reportThisLink() {
    if (!report) return;
    sessionStorage.setItem("deraak-report-prefill", JSON.stringify({ kind: "url", value: report.url }));
    // حدث الجسر الداخلي: يبدّل المشاة إلى البلاغات ثم يمرّ إليها (متوافق مع الطرز السابقة)
    window.dispatchEvent(new CustomEvent("deraak:nav", { detail: { section: "reports" } }));
    document.getElementById("reports")?.scrollIntoView({ behavior: "smooth" });
    toast.info("نقلنا الرابط إلى نموذج البلاغ — أكمل وأرسل");
  }

  return (
    <section id="advanced" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/12 shadow-[0_0_30px_-10px] shadow-primary/50 ring-1 ring-primary/30">
          <Radar className="size-6 text-primary" aria-hidden />
        </span>
        <h2 className="text-2xl font-extrabold text-foreground sm:text-3xl">
          الفحص الشامل للروابط
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          أحد عشر اختباراً حقيقياً تعمل على الخادم: بنية الرابط، قواعد التصيّد العالمية، سمعة النطاق وعناوينه، انتحال العلامات، عمر النطاق، الشهادة، التحويلات، قواعد التهديدات الحية (OTX)، تحليل محتوى الصفحة، وبلاغات المجتمع
        </p>
      </div>

      {/* حقل الإدخال — عمودي مباشر بلا بطاقة */}
      <div className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !scanning && runScan()}
            dir="ltr"
            disabled={scanning}
            className="h-12 flex-1 bg-card/70 text-left text-sm"
            placeholder="الصق أي رابط — مثال: https://example.com/login"
            aria-label="الرابط المطلوب فحصه شاملاً"
          />
          <Button
            onClick={runScan}
            disabled={scanning || input.trim().length < 3}
            className="h-12 gap-2 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
          >
            {scanning ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Radar className="size-5" aria-hidden />}
            فحص شامل
          </Button>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          🔒 الفحص يجري بالكامل على الخادم — لا يفتح الموقع ولا يحمّل محتواه، مع حماية SSRF كاملة وحدود معدل (8 فحوصات/دقيقة). المصادر المجانية تعمل فوراً، ومفاتيح URLhaus/GSB اختيارية للمصادر الإضافية.
        </p>

        {/* حالة الفحص الجاري — قائمة عمودية */}
        {scanning && (
          <div className="space-y-2 rounded-xl border border-primary/20 bg-background/40 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-primary">
              <Zap className="size-4 animate-pulse" aria-hidden />
              {SCAN_STAGES[stage]}
            </div>
            <div className="space-y-1.5">
              {TEST_ORDER.map((t, i) => (
                <div
                  key={t.id}
                  className={`flex items-center gap-2 text-xs ${i <= stage ? "text-foreground" : "text-muted-foreground/50"}`}
                >
                  {i < stage ? (
                    <CheckCircle2 className="size-3.5 text-emerald-400" aria-hidden />
                  ) : i === stage ? (
                    <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
                  ) : (
                    <span className="inline-block size-3.5 rounded-full border border-border" aria-hidden />
                  )}
                  {t.label}
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            ⚠️ {error}
          </div>
        )}
      </div>

      {/* التقرير النهائي */}
      {report && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mt-6 space-y-4"
        >
          {/* رأس التقرير — شريط حكم نحيف بلا بطاقة ضخمة */}
          <div className={`rounded-xl border ${report.verdict === "dangerous" ? "border-red-500/40" : report.verdict === "suspicious" ? "border-amber-500/40" : "border-emerald-500/40"} bg-card/60 p-4 sm:p-5`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-muted-foreground">الرابط المفحوص</p>
                  <p dir="ltr" className="break-all text-left font-mono text-sm font-bold text-foreground">
                    {report.url}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(report.scannedAt).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" })} • استغرق الفحص {(report.durationMs / 1000).toFixed(1)} ثانية
                    {report.cacheHit ? " • من المخزن المؤقت" : ""}
                  </p>
                </div>
                <div className="text-center">
                  <p className={`text-5xl font-black tabular-nums ${report.score >= 80 ? "text-red-400" : report.score >= 60 ? "text-orange-400" : report.score >= 40 ? "text-amber-400" : report.score >= 20 ? "text-yellow-300" : "text-emerald-400"}`}>
                    {report.score}
                    <span className="text-lg font-bold text-muted-foreground">/100</span>
                  </p>
                  <Badge className={`mt-1 border ${report.score >= 80 ? "border-red-500/50 bg-red-500/15 text-red-300" : report.score >= 60 ? "border-orange-500/50 bg-orange-500/15 text-orange-300" : report.score >= 40 ? "border-amber-500/50 bg-amber-500/15 text-amber-300" : report.score >= 20 ? "border-yellow-500/50 bg-yellow-500/15 text-yellow-200" : "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"}`}>
                    {TIER_META[report.tier].label}
                  </Badge>
                </div>
              </div>

              {/* مقياس الدرجة */}
              <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${report.score}%` }}
                  transition={{ duration: 0.8, ease: "easeOut" }}
                  className="h-full rounded-full"
                  style={{ background: TIER_META[report.tier].hex }}
                />
              </div>

              {/* تفصيل الخطورة على الأبعاد الثلاثة — من get_final_verdict في محرك المستخدم */}
              {report.dimensions?.length ? (
                <div className="rounded-xl border border-border bg-background/40 p-3">
                  <p className="mb-2 text-xs font-extrabold text-foreground">
                    من أين جاءت الدرجة؟ — تفصيل الخطورة على ثلاثة أبعاد
                  </p>
                  <div className="space-y-2.5">
                    {report.dimensions.map((d) => {
                      const pct = d.max > 0 ? Math.min(100, Math.round((d.score / d.max) * 100)) : 0;
                      const dimColor =
                        d.score >= Math.ceil(d.max * 0.5) ? "bg-red-400"
                        : d.score > 0 ? "bg-amber-400"
                        : "bg-emerald-400";
                      const full = d.executed === d.total;
                      return (
                        <div key={d.id}>
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-xs font-bold text-foreground">{d.label}</span>
                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground" dir="ltr">
                              {d.score}/{d.max}
                            </span>
                          </div>
                          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-muted">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${Math.max(pct, 2)}%` }}
                              transition={{ duration: 0.7, ease: "easeOut" }}
                              className={`h-full rounded-full ${d.score === 0 ? "bg-emerald-400/70" : dimColor}`}
                            />
                          </div>
                          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                            {d.description}
                            <span className="mx-1.5">•</span>
                            {full
                              ? `أُنفذت كل اختبارات البعد (${d.total}/${d.total})`
                              : `تغطية جزئية: ${d.executed}/${d.total} اختبارات منفذة فقط`}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Badge className="border border-border bg-background/60 text-foreground">{report.overall}</Badge>
                {badge && <VerifiedBadge badge={badge} />}
              </div>
              {badge && (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  ⚖️ علامة التوثيق تعني أن العنصر اجتاز عملية تحقق موثقة من الخادم — وهي ليست ضماناً مطلقاً للأمان
                  {badge.recheckAfter ? ` • يُعاد التحقق بعد ${new Date(badge.recheckAfter).toLocaleDateString("ar")}` : ""}
                </p>
              )}

              <div className="rounded-xl border border-border bg-background/40 p-3 text-sm leading-relaxed text-foreground">
                💡 <span className="font-bold">التوصية: </span>{report.recommendation}
              </div>

              {/* أزرار التقرير */}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={() => {
                    download(`deraak-report-${report.host}.txt`, buildTextReport(report), "text/plain;charset=utf-8");
                    toast.success("حمّلنا التقرير النصي");
                  }}
                >
                  <Download className="size-4" aria-hidden /> تحميل التقرير
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={() => {
                    download(`deraak-report-${report.host}.json`, JSON.stringify(report, null, 2), "application/json");
                    toast.success("حمّلنا التقرير بصيغة JSON");
                  }}
                >
                  <FileJson className="size-4" aria-hidden /> JSON
                </Button>
                <Button variant="outline" size="sm" className="gap-2" onClick={shareReport}>
                  <Clipboard className="size-4" aria-hidden /> مشاركة
                </Button>
                {/* بطاقة التحذير — للحكم الخطر فقط (ميزة البطاقات القابلة للمشاركة) */}
                {report.verdict === "dangerous" && (
                  <WarningCardButton
                    label="بطاقة تحذير (صورة)"
                    data={{
                      kindLabel: "رابط (فحص شامل)",
                      value: report.url,
                      verdictLabel: "خطر",
                      verdictEmoji: "🚨",
                      hex: "#e5484d",
                      score: report.score,
                      reasons: report.reasons.slice(0, 3),
                      advice: report.recommendation,
                      scannedAt: new Date(report.scannedAt),
                    }}
                    className="gap-2 border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20"
                  />
                )}
                <Button variant="destructive" size="sm" className="gap-2" onClick={reportThisLink}>
                  <Flag className="size-4" aria-hidden /> إبلاغ عن هذا الرابط
                </Button>
              </div>
          </div>

          {/* نتائج الاختبارات — قائمة عمودية بفواصل شعرية */}
          <div className="rounded-2xl border border-border/70 bg-card/60 px-4 sm:px-5">
            {report.tests.map((t, i) => {
              const meta = STATUS_META[t.status];
              const Icon = meta.icon;
              return (
                <div key={t.id} className={`space-y-2 py-4 ${i > 0 ? "border-t border-border/50" : ""}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`flex size-8 items-center justify-center rounded-lg border ${meta.cls}`}>
                          <Icon className="size-4" aria-hidden />
                        </span>
                        <span className="text-sm font-bold text-foreground">{t.label}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge variant="outline" className={`border ${meta.cls} text-[10px]`}>
                          {meta.label}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {t.weight}/{t.maxWeight}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{t.detail}</p>
                    {/* سجل التوثيق — سبب العلامة والأدلة وموعد إعادة المراجعة */}
                    <div className="space-y-1 rounded-lg border border-border/50 bg-background/30 p-2 text-[11px] leading-relaxed">
                      <p className="flex items-center gap-1.5 font-bold text-foreground">
                        <span aria-hidden className="text-sm">{meta.mark}</span>
                        {MARK_META[markFromStatus(t.status)].label}
                      </p>
                      {t.evidence && (
                        <p className="text-muted-foreground">
                          <span className="font-bold text-foreground/80">الأدلة: </span>{t.evidence}
                        </p>
                      )}
                      <p className="text-muted-foreground">
                        <span className="font-bold text-foreground/80">وقت التوثيق: </span>
                        {new Date(report.scannedAt).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" })}
                        {t.recheckAfter ? (
                          <>
                            <span className="mx-1.5">•</span>
                            <span className="font-bold text-foreground/80">إعادة المراجعة: </span>
                            {new Date(t.recheckAfter).toLocaleDateString("ar")}
                          </>
                        ) : (
                          <span className="mx-1.5 text-muted-foreground/70">• يُعاد التحقق مع كل فحص جديد</span>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {t.sources.map((s) => (
                        <span key={s} className="rounded-full border border-border/60 bg-background/50 px-2 py-0.5 text-[10px] text-muted-foreground">
                          {s}
                        </span>
                      ))}
                      <span className="text-[10px] text-muted-foreground/70">{t.durationMs}ms</span>
                    </div>
                </div>
              );
            })}
          </div>

          {/* الأسباب والمصادر — مقطعة عمودياً بلا شبكة */}
          <div className="space-y-4">
            {report.reasons.length > 0 && (
              <div className="rounded-xl border border-red-500/25 bg-card/60 p-4">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-red-300">
                  <AlertOctagon className="size-4" aria-hidden /> أسباب الاشتباه ({report.reasons.length})
                </h3>
                <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
                  {report.reasons.map((x, i) => (
                    <li key={i} className="border-r-2 border-red-500/40 pr-2">{x}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="rounded-xl border border-border/70 bg-card/60 p-4">
              <h3 className="mb-2 text-sm font-extrabold text-foreground">📚 مصادر المعلومات المستخدمة</h3>
                <ul className="space-y-2 text-xs text-muted-foreground">
                  {report.sources.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-1">
                      <a href={s.url} target="_blank" rel="noreferrer" className="font-bold text-foreground hover:text-primary">
                        {s.name} ↗
                      </a>
                      <span>{s.count.toLocaleString("ar")} سجل</span>
                    </li>
                  ))}
                  {report.sources.length === 0 && <li>لا مصادر خارجية — الفحص اعتمد على التحليل المحلي فقط</li>}
                </ul>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground/70">
                  التغطية: {report.coverage.executed}/{report.coverage.total} اختباراً منفذاً
                  {report.coverage.skipped > 0 ? ` • ${report.coverage.skipped} متجاوز (لا يُحسب دليلاً)` : ""}
                  {report.coverage.errored > 0 ? ` • ${report.coverage.errored} فشل` : ""}
                </p>
            </div>
          </div>
        </motion.div>
      )}
    </section>
  );
}
