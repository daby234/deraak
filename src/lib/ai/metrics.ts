/**
 * v3.4.3 — عدادات مراقبة الذكاء الاصطناعي للمالك.
 *
 * صدق تشغيلي موثق: العدادات في الذاكرة لكل عملية — تقريب تشغيلي صادق في
 * نشر المثيل الواحد، وليست سجلاً محاسبياً دقيقاً عبر مثيلات متعددة (ذاك
 * يحتاج مخزناً مشتركاً خارج نطاق هذه النسخة — موثق في تقرير النشر).
 * لا يُسجَّل أي محتوى: أنواع الطلبات وحالاتها وأسباب الرفض العامّة فقط.
 */

export type AiMetricKind = "chat" | "detect" | "blackmail" | "filescan" | "analysis" | "incident" | "intel" | "assess" | "guide" | "lab" | "agent";

interface KindStats {
  total: number;
  ai: number;
  local: number;
  rejected: number;
  visionImages: number;
  bytesProcessed: number;
  lastAt: number | null;
}

const KINDS: AiMetricKind[] = ["chat", "detect", "blackmail", "filescan", "analysis", "incident", "intel", "assess", "guide", "lab", "agent"];
const stats = new Map<AiMetricKind, KindStats>();
const rejects = new Map<string, number>(); // سبب عام -> عدد
let startedAt = Date.now();

function bucket(kind: AiMetricKind): KindStats {
  let b = stats.get(kind);
  if (!b) {
    b = { total: 0, ai: 0, local: 0, rejected: 0, visionImages: 0, bytesProcessed: 0, lastAt: null };
    stats.set(kind, b);
  }
  return b;
}

export function recordAiCall(kind: AiMetricKind, opts: { mode: "ai" | "local"; visionImages?: number; bytes?: number }): void {
  const b = bucket(kind);
  b.total++;
  if (opts.mode === "ai") b.ai++;
  else b.local++;
  b.visionImages += opts.visionImages ?? 0;
  b.bytesProcessed += opts.bytes ?? 0;
  b.lastAt = Date.now();
}

export function recordAiReject(kind: AiMetricKind, reason: "rate-limit" | "validation" | "consent-local" | "disabled" | "auth" | "external-failed"): void {
  const b = bucket(kind);
  b.total++;
  b.rejected++;
  rejects.set(reason, (rejects.get(reason) ?? 0) + 1);
  b.lastAt = Date.now();
}

/** لقطة للمالك — أرقام حقيقية من العملية الحالية بلا أي محتوى مستخدم */
export function snapshotAiMetrics(): {
  startedAt: string;
  kinds: Array<{ kind: AiMetricKind; label: string; total: number; ai: number; local: number; rejected: number; visionImages: number }>;
  rejects: Record<string, number>;
  note: string;
} {
  const LABELS: Record<AiMetricKind, string> = {
    chat: "المساعد الذكي",
    detect: "كاشف التهديدات",
    blackmail: "محلل الابتزاز",
    filescan: "فاحص الملفات والأكواد",
    analysis: "التحليل الأمني الشامل",
    incident: "خطة الاستجابة",
    intel: "استخبارات التهديدات",
    assess: "تقييم الخطورة",
    guide: "دليل الحماية",
    lab: "المختبر الأخلاقي",
    agent: "الوكيل السيبراني",
  };
  return {
    startedAt: new Date(startedAt).toISOString(),
    kinds: KINDS.map((k) => {
      const b = stats.get(k) ?? { total: 0, ai: 0, local: 0, rejected: 0, visionImages: 0, bytesProcessed: 0, lastAt: null };
      return { kind: k, label: LABELS[k], total: b.total, ai: b.ai, local: b.local, rejected: b.rejected, visionImages: b.visionImages };
    }),
    rejects: Object.fromEntries([...rejects.entries()]),
    note: "عدادات العملية الحالية منذ آخر إقلاع — تقريب تشغيلي صادق وليس محاسبة دقيقة عبر مثيلات متعددة. لا محتوى مستخدم داخلها.",
  };
}
