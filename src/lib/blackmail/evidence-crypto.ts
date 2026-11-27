/**
 * v3.4.6 — تشفير الأدلة في التخزين (at-rest) — AES-256-GCM أصيل.
 *
 * الخلفية: كان EvidenceFile.data يخزَّن بايتات خام (Buffer مباشرة) — أي وصول
 * لقاعدة البيانات يكشف محتوى الضحايا. الآن كل رفْع جديد يُشفَّر قبل الكتابة:
 * blob = IV(12) || ciphertext || authTag(16)، والنزول يعاد بعد تخويل مفتاح
 * الخزانة فقط (المفتاح نفسه لا يغادر جهاز صاحبه — خادمياً يُقارن hash حصراً).
 *
 * إدارة المفتاح (خادمي حصراً — لا قيم في الكود ولا السجلات ولا العميل):
 * - EVIDENCE_ENCRYPTION_KEY: مفتاح النسخة الحالية (64 محرف hex = 32 بايت).
 * - EVIDENCE_ENCRYPTION_KEY_VERSION: رقم نسخة المفتاح (افتراضي 1).
 * - التدوير: أضف نسخة جديدة (KEY+VERSION) واحتفظ بالسابقة في
 *   EVIDENCE_ENCRYPTION_KEY_PREVIOUS + EVIDENCE_ENCRYPTION_KEY_PREVIOUS_VERSION
 *   إلى أن تُهجَّر كل الصفوف القديمة — فك التشفير يجرب الحالية ثم السابقة.
 * - غياب المفتاح: الرفع الجديد يفشل مغلقاً (503) — لا رجوع لنص صريح أبداً؛
 *   فك صف مشفر بلا مفتاح نسخته يفشل برسالة صادقة بلا أي كشف.
 * - النسخ الاحتياطي: قاعدة النسخ الاحتياطي تحفظ بيانات مشفرة — استعادة تتطلب
 *   المفتاح نفسه؛ احفظ المفتاح في مدير أسرار خارج القاعدة.
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { readDeployEnvFile } from "@/lib/auth/deploy-config";

/** قراءة قيمة مفتاح من البيئة ثم من ملف النشر الخادمي الدائم (db/deploy.env) */
function keyFromSources(env: NodeJS.ProcessEnv, name: string, envFile?: string): string | undefined {
  if (env[name] && env[name].trim()) return env[name];
  const fromFile = readDeployEnvFile(envFile)[name];
  return fromFile && fromFile.trim() ? fromFile : undefined;
}

export interface EvidenceKeyRing {
  current: { version: number; key: Buffer } | null;
  previous: { version: number; key: Buffer } | null;
}

function parseHexKey(raw: string | undefined, label: string): Buffer | null {
  if (!raw || typeof raw !== "string") return null;
  const v = raw.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(v)) return null;
  const key = Buffer.from(v, "hex");
  if (key.length !== 32) return null;
  void label;
  return key;
}

/** حلقة المفاتيح: البيئة أولاً ثم ملف النشر الخادمي — null إن لم يُجهَّز مفتاح حالي */
export function evidenceKeyRing(env: NodeJS.ProcessEnv = process.env, envFile?: string): EvidenceKeyRing {
  const cur = parseHexKey(keyFromSources(env, "EVIDENCE_ENCRYPTION_KEY", envFile), "current");
  const prev = parseHexKey(keyFromSources(env, "EVIDENCE_ENCRYPTION_KEY_PREVIOUS", envFile), "previous");
  const curVer = Math.max(1, Math.floor(Number(env.EVIDENCE_ENCRYPTION_KEY_VERSION ?? "1")) || 1);
  const prevVer = Math.max(1, Math.floor(Number(env.EVIDENCE_ENCRYPTION_KEY_PREVIOUS_VERSION ?? "0")) || 0);
  return {
    current: cur ? { version: curVer, key: cur } : null,
    previous: prev && prevVer > 0 ? { version: prevVer, key: prev } : null,
  };
}

const IV_LEN = 12;
const TAG_LEN = 16;

/** تشفير دليل: blob = IV || ciphertext || tag — GCM أصيل بـ AAD ثابت للربط السياقي */
export function encryptEvidence(plaintext: Buffer, ring: EvidenceKeyRing): {
  blob: Buffer;
  encVersion: number;
} {
  if (!ring.current) throw new Error("EVIDENCE_KEY_MISSING");
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", ring.current.key, iv);
  cipher.setAAD(Buffer.from("deraak-evidence-v1"));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { blob: Buffer.concat([iv, ct, tag]), encVersion: ring.current.version };
}

/** فك التشفير — يجرب النسخة الحالية ثم السابقة؛ أي تلاعب يفشل بالـauthTag */
export function decryptEvidence(blob: Buffer, encVersion: number, ring: EvidenceKeyRing): Buffer {
  const candidates: Array<Buffer> = [];
  if (ring.current && ring.current.version === encVersion) candidates.push(ring.current.key);
  else if (ring.previous && ring.previous.version === encVersion) candidates.push(ring.previous.key);
  else {
    // ترتيب آمن: النسخة الحالية ثم السابقة — أيهما تطابق الرقم أو نجح التحقق
    if (ring.current) candidates.push(ring.current.key);
    if (ring.previous) candidates.push(ring.previous.key);
  }
  if (candidates.length === 0) throw new Error("EVIDENCE_KEY_VERSION_MISSING");
  if (blob.length < IV_LEN + TAG_LEN) throw new Error("EVIDENCE_BLOB_TRUNCATED");
  const iv = blob.subarray(0, IV_LEN);
  const tag = blob.subarray(blob.length - TAG_LEN);
  const ct = blob.subarray(IV_LEN, blob.length - TAG_LEN);
  let lastErr: unknown = null;
  for (const key of candidates) {
    try {
      const d = createDecipheriv("aes-256-gcm", key, iv);
      d.setAAD(Buffer.from("deraak-evidence-v1"));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("EVIDENCE_DECRYPT_FAILED");
}

// ═══ التحقق بالتوقيع الحقيقي (magic bytes) — file.type وحده لا يكفي ═══

/** عائلات التوقيع المسموحة — مطابقة مع ALLOWED_MIME */
export type EvidenceSniff =
  | "jpeg" | "png" | "webp" | "gif" | "heic" | "pdf" | "ole" | "zip" | "text" | "unknown";

export function sniffEvidence(buf: Buffer): EvidenceSniff {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "png";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("latin1") === "GIF87a" || buf.subarray(0, 6).toString("latin1") === "GIF89a")) return "gif";
  if (buf.length >= 12 && buf.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("latin1").toLowerCase();
    if (brand.startsWith("hei") || brand.startsWith("mif") || brand.startsWith("msf") || brand === "hevc" || brand === "hevx") return "heic";
    return "unknown"; // ftyp بلا علامة heic معروفة → عائلة غير مسموحة
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf.length >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return "ole"; // doc قديم
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return "zip"; // docx
  // نص: نسبة عالية من بايتات قابلة للطباعة/مسافات دون بايت تحكم شاذ
  if (buf.length > 0) {
    let printable = 0;
    const sample = buf.subarray(0, Math.min(buf.length, 2048));
    for (const b of sample) {
      if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b < 0x7f) || b >= 0x80) printable++;
    }
    if (printable / sample.length > 0.95) return "text";
  }
  return "unknown";
}

/**
 * مطابقة MIME المعلن مع التوقيع الحقيقي — غير متطابق يُرفض (انتحال نوع).
 * يعيد null عند التوافق، ورسالة رفض عند التضارب.
 */
export function mimeSignatureMismatch(claimed: string, sniff: EvidenceSniff): string | null {
  const family = claimed.split("/")[0];
  switch (sniff) {
    case "jpeg": case "png": case "webp": case "gif": case "heic":
      return family === "image" ? null : `المحتوى توقيعه ${sniff} بينما النوع المعلن ${claimed} — رفض (انتحال نوع)`;
    case "pdf":
      return claimed === "application/pdf" ? null : `المحتوى PDF بينما النوع المعلن ${claimed} — رفض (انتحال نوع)`;
    case "ole":
      return claimed === "application/msword" ? null : `المحتوى مستند OLE بينما النوع المعلن ${claimed} — رفض (انتحال نوع)`;
    case "zip":
      return claimed === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ? null
        : `المحتوى حاوية OOXML بينما النوع المعلن ${claimed} — رفض (انتحال نوع)`;
    case "text":
      return claimed === "text/plain" ? null : `المحتوى نصي بينما النوع المعلن ${claimed} — رفض (انتحال نوع)`;
    default:
      return "توقيع الملف غير معروف أو غير مسموح — رفض";
  }
}

/** بصمة مادة الدليل للتحقق من حفظ البايتات في الهجرة (بلا أي محتوى في السجلات) */
export function evidenceFingerprint(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex").slice(0, 16);
}
