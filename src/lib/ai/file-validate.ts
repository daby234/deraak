/**
 * v3.4.3 — التحقق الحقيقي من الملفات قبل التحليل: التوقيع (magic bytes)،
 * المطابقة مع النوع المعلن، الحجم، وبصمة SHA-256.
 *
 * مبادئ صارمة:
 * - الامتداد والنوع المعلنان «ادعاءات» — المحكوم هو بايتات الملف الأولى.
 * - صورة متنكرة (نص أُعيد تسميته .png) تُرفض — لا تصل لنموذج الرؤية إطلاقاً.
 * - لا يُحفظ أي بايت من الملف — الفحص في الذاكرة والبصمة تُعاد للمُحلِل فقط.
 */

export type SniffedKind = "png" | "jpeg" | "webp" | "gif" | "pdf" | "text" | "json" | "unknown";

export interface ValidatedFile {
  name: string;
  declaredMime: string;
  sizeBytes: number;
  sha256: string;
  sniffed: SniffedKind;
  /** data:URI جاهز لنموذج الرؤية — يُبنى فقط بعد التحقق الناجح */
  dataUri?: string;
}

export type FileValidationResult =
  | { ok: true; meta: ValidatedFile; buffer: Buffer }
  | { ok: false; reason: string };

/** كشف النوع الفعلي من أول بايتات الملف — لا ثقة بالامتداد إطلاقاً */
export function sniffKind(buf: Buffer): SniffedKind {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length >= 6 && (buf.subarray(0, 4).toString("latin1") === "GIF8" || buf.subarray(0, 6).toString("latin1") === "GIF89a" || buf.subarray(0, 6).toString("latin1") === "GIF87a")) return "gif";
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  // نص/JSON: UTF-8 سليم بلا بايتات NULL وبلا نسبة محارف تحكم عالية
  if (buf.length > 0 && !buf.includes(0)) {
    const sample = buf.subarray(0, Math.min(buf.length, 4096)).toString("utf8");
    const control = (sample.match(/[\u0000-\u0008\u000E-\u001F]/g) ?? []).length;
    if (control === 0) {
      const trimmed = sample.trimStart();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
      return "text";
    }
  }
  return "unknown";
}

const MIME_TO_KIND: Record<string, SniffedKind> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/webp": "webp",
  "image/gif": "gif",
  "text/plain": "text",
  "application/json": "json",
};

/** الصور المقبولة لنموذج الرؤية فعلياً */
const VISION_KINDS = new Set<SniffedKind>(["png", "jpeg", "webp", "gif"]);

/**
 * تحقق شامل لملف مرفوع (base64) — بوابة واحدة تُستخدم من كل مسارات التحليل:
 * 1) فك الترميز بأمان   2) حد الحجم   3) كشف النوع الحقيقي بالتوقيع
 * 4) مطابقة النوع المعلن مع الفعلي   5) بصمة SHA-256
 */
export function validateUploadFile(
  file: { name: string; mime: string; dataBase64: string },
  opts: { maxBytes: number; purpose: "vision" | "static-text" },
): FileValidationResult {
  const cleanName = file.name.replace(/[\u0000-\u001F]/g, " ").slice(0, 120);
  let buf: Buffer;
  try {
    buf = Buffer.from(file.dataBase64, "base64");
  } catch {
    return { ok: false, reason: "تعذر فك ترميز الملف — البيانات تالفة" };
  }
  if (buf.length === 0) return { ok: false, reason: "الملف فارغ" };
  if (buf.length > opts.maxBytes) return { ok: false, reason: `حجم الملف ${Math.ceil(buf.length / 1024)}KB يتجاوز الحد المسموح` };

  const sniffed = sniffKind(buf);
  const declared = MIME_TO_KIND[file.mime.toLowerCase()] ?? undefined;

  // مطابقة النوع المعلن مع الفعلي — النوعان غير المعروفين معاً مقبولان فقط للفحص الساكن النصي
  if (declared && declared !== sniffed) {
    const kindAr = (k: SniffedKind) =>
      k === "png" ? "PNG" : k === "jpeg" ? "JPEG" : k === "webp" ? "WebP" : k === "gif" ? "GIF" : k === "pdf" ? "PDF" : k === "text" ? "نص" : k === "json" ? "JSON" : "غير معروف";
    return { ok: false, reason: `النوع المعلن لا يطابق المحتوى الفعلي (معلن: ${kindAr(declared)} — فعلي: ${kindAr(sniffed)}) — رفض أمني` };
  }

  if (opts.purpose === "vision") {
    // صورة لنموذج الرؤية: يجب أن تكون صورة موقعة فعلاً
    if (!VISION_KINDS.has(sniffed)) {
      return { ok: false, reason: "الملف ليس صورة موقعة صالحة (فحص التوقيع الرقمي فشل) — لن يُفترض أن له محتوى" };
    }
  } else {
    // فحص ساكن نصي: يُقبل نص/JSON فقط — الثنائيات لا تُفحص نصاً
    if (sniffed !== "text" && sniffed !== "json") {
      return { ok: false, reason: "الفحص الساكن يقبل الملفات النصية والإعدادات والأكواد فقط — الملفات الثنائية لا تُفك ولا تُنفذ" };
    }
  }

  return {
    ok: true,
    buffer: buf,
    meta: {
      name: cleanName,
      declaredMime: file.mime,
      sizeBytes: buf.length,
      sha256: createSha256(buf),
      sniffed,
      dataUri: opts.purpose === "vision" ? `data:${file.mime};base64,${file.dataBase64}` : undefined,
    },
  };
}

import { createHash } from "node:crypto";
export function createSha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}
