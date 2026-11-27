/**
 * v3.5.0 — الجنائية الرقمية لخزانة الأدلة: سلامة، عهدة، خط زمني، تصدير منقّى.
 *
 * حدود موثقة بصدق:
 * - SHA-256 يثبت «سلامة المادة» (لم تتغير منذ الاستلام) ولا يثبت «أصالة
 *   المصدر» — لقطة شاشة تُزوَّر وميتاداتا تُنزَع؛ كل مخرجات الميتاداتا تحمل
 *   هذا التحذير.
 * - البصمة تُحسب من البايتات الأصلية وقت الاستلام حصراً — الأدلة القديمة
 *   (v3.4.6 وما قبله) بلا بصمة تُعرض «غير محسوب وقت الاستلام» ولا تُخترع لها.
 * - الميتاداتا المستخرجة محلياً وبأمان: أبعاد صور من الترويسة، إصدار PDF،
 *   عدد أسطر النص — بلا أي محتوى ولا تعريف وجوه ولا استنتاج هوية.
 * - OCR المحلي غير متوفر في بيئة النشر الحالية (لا محرك مثبت) — القراءة
 *   البصرية للصور تمر عبر مسار الرؤية الخارجي بموافقة صريحة حصراً (مسار
 *   محلل الابتزاز القائم) — لا ادعاء OCR وهمي.
 * - التصدير استجابة للمالك فقط — لا إرسال تلقائي لأي جهة خارجية أبداً.
 */
import { createHash } from "node:crypto";

/** بصمة كاملة hex — سلامة المادة (لا أصالة المصدر) */
export function computeSha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export type SafeMeta = Record<string, string | number>;

/** استخراج ميتاداتا آمنة محلياً — بلا محتوى وبلا ادعاءات فوق الترويسة */
export function extractSafeMetadata(buf: Buffer, mimeType: string): SafeMeta {
  const meta: SafeMeta = { analyzedBytes: buf.length };
  try {
    if (mimeType === "image/png" && buf.length >= 24) {
      meta.format = "PNG";
      meta.width = buf.readUInt32BE(16);
      meta.height = buf.readUInt32BE(20);
    } else if (mimeType === "image/gif" && buf.length >= 10) {
      meta.format = "GIF";
      meta.width = buf.readUInt16LE(6);
      meta.height = buf.readUInt16LE(8);
    } else if (mimeType === "image/bmp" && buf.length >= 26) {
      meta.format = "BMP";
      meta.width = buf.readInt32LE(18);
      meta.height = buf.readInt32LE(22);
    } else if (mimeType === "image/jpeg" && buf.length > 4) {
      meta.format = "JPEG";
      const dims = jpegDimensions(buf);
      if (dims) { meta.width = dims.w; meta.height = dims.h; }
    } else if (mimeType === "application/pdf" && buf.length >= 8) {
      const head = buf.subarray(0, 16).toString("latin1");
      const m = head.match(/%PDF-(\d\.\d)/);
      if (m) { meta.format = "PDF"; meta.pdfVersion = m[1]; }
    } else if (mimeType === "text/plain") {
      meta.format = "TEXT";
      meta.lines = buf.toString("utf8").split("\n").length;
    }
  } catch {
    /* الميتاداتا تحسين — فشل قراءة ترويسة لا يرفض الدليل */
  }
  return meta;
}

/** أبعاد JPEG من مقاطع SOF — يقرأ الترويسة حصراً ولا يفك ترميز الصورة */
function jpegDimensions(buf: Buffer): { w: number; h: number } | null {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    if (len <= 0) return null;
    i += 2 + len;
  }
  return null;
}

// ═══ سلسلة العهدة — أفعال موحدة ═══

export const CUSTODY_ACTIONS = ["intake", "view", "export-victim", "export-handoff", "delete"] as const;
export type CustodyAction = (typeof CUSTODY_ACTIONS)[number];

// ═══ تنقية التصدير — إخفاء المعرفات في الملخص القابل للمشاركة ═══

/** قناع بريد/هاتف داخل نص حر — للملخص المشترك حصراً */
export function maskIdentifiers(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "•••@•••")
    .replace(/(?:\+?\d[\d\s-]{7,}\d)/g, (m) => `••••${m.replace(/\D/g, "").slice(-4)}`);
}

export interface ExportInput {
  items: Array<{
    fileName: string; mimeType: string; sizeBytes: number; category: string;
    sha256: string | null; encVersion: number; uploadedAt: Date; note: string | null;
  }>;
  timeline: Array<{
    label: string;
    incidentAtClaimed: Date; // v3.6.1 — تاريخ الحادثة ادعاء صاحب الخزانة
    source: string;
    evidenceId: string | null;
    receiptDocumented: { receivedAt: Date; sha256: string | null } | null; // الموثق: استلام الدليل
  }>
  custody: Array<{ action: string; reason: string | null; createdAt: Date }>;
}

/** ملخص الضحية القابل للمشاركة — معرفات مقنّعة، بلا أي محتوى ملف */
export function victimSummary(input: ExportInput): Record<string, unknown> {
  return {
    kind: "victim-evidence-summary",
    generatedAt: new Date().toISOString(),
    warning: "هذا ملخص تنفيذي منقّى — البصمة تثبت سلامة المادة لا أصالة المصدر؛ لقطات الشاشة قابلة للتزوير.",
    evidence: input.items.map((e) => ({
      name: e.fileName,
      type: e.mimeType,
      sizeBytes: e.sizeBytes,
      category: e.category,
      sha256: e.sha256 ?? "غير محسوب وقت الاستلام (دليل سابق)",
      receivedAt: e.uploadedAt.toISOString(),
      note: e.note ? maskIdentifiers(e.note) : null,
    })),
    timeline: input.timeline.map((t) => ({
      label: maskIdentifiers(t.label),
      incidentAtClaimed: t.incidentAtClaimed.toISOString(),
      at: t.incidentAtClaimed.toISOString(), // توافق خلفي مع مستهلكي الحزمة — ادعاء لا توثيق
      source: t.source === "evidence" ? "مقيد بدليل — الموثق: استلام الدليل وبصمته، وتاريخ الحادثة ادعاء" : "ادعاء صاحب الخزانة (غير موثق مستقلاً)",
      evidenceRef: t.evidenceId ?? null,
      receiptDocumented: t.receiptDocumented
        ? { receivedAt: t.receiptDocumented.receivedAt.toISOString(), sha256: t.receiptDocumented.sha256 }
        : null,
    })),
    custodyTrail: input.custody.map((c) => ({ action: c.action, at: c.createdAt.toISOString(), reason: c.reason ?? null })),
  };
}

/** حزمة التسليم لجهة تحقيق مصرحة — بموافقة صريحة وسبب موثق؛ تشمل الملاحظات كما دخلت (إدخال صاحب الخزانة) */
export function handoffExport(input: ExportInput, reason: string): Record<string, unknown> {
  const v = victimSummary(input) as Record<string, unknown>;
  return {
    ...v,
    kind: "restricted-investigator-handoff",
    consentedHandoff: true,
    declaredReason: reason,
    disclosure: "حزمة مقيدة لجهة تحقيق مصرحة بموافقة صريحة من صاحب الخزانة — لا نشر عام ولا إحالة تلقائية لأي جهة.",
    evidence: input.items.map((e) => ({
      name: e.fileName, type: e.mimeType, sizeBytes: e.sizeBytes, category: e.category,
      sha256: e.sha256 ?? "غير محسوب وقت الاستلام", receivedAt: e.uploadedAt.toISOString(), note: e.note,
    })),
    timeline: input.timeline.map((t) => ({
      label: t.label,
      incidentAtClaimed: t.incidentAtClaimed.toISOString(),
      source: t.source,
      evidenceRef: t.evidenceId ?? null,
      receiptDocumented: t.receiptDocumented
        ? { receivedAt: t.receiptDocumented.receivedAt.toISOString(), sha256: t.receiptDocumented.sha256 }
        : null, // الموثق بالبصمة: استلام الدليل حصراً — لا تاريخ الحادثة
    })),
  };
}
