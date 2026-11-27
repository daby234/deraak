/**
 * أدوات تشفيرية من جانب الخادم لمركز مكافحة الابتزاز — v3.3.6.
 *
 * إصلاح أمني (نتيجة تدقيق): أُزيل الملح الثابت البرمجي نهائياً.
 * - BLACKMAIL_SALT من البيئة حصراً، إلزامي، والقصير/الغائب يفشل بصدق (fail-closed)
 *   — لا يعمل أي هاش أو بحث بلا سر مضبوط.
 * - الهاشات الجديدة مُعنونة: "v2:" + sha256(BLACKMAIL_SALT:input).
 * - الهاشات القديمة (بلا عنوان، من نسخ ما قبل الترقية) لا يمكن إعادة توليدها
 *   لأن المدخل الأصلي (رمز التتبع/مفتاح الخزانة) غير مخزن أصلاً — لذا مسار
 *   التوافق: BLACKMAIL_LEGACY_SALT من البيئة (انتقالي اختياري) يُفعّل بحثاً
 *   مزدوجاً في كل مواضع المطابقة — لا تُبطَل رموز تتبع أو خزائن حية أبداً.
 *   يُحذف هذا المتغير بعد تقاعد آخر صف قديم؛ لا قيمة صلبة في المصدر إطلاقاً.
 * - النسخة الرسمية تستبدل sha256 بـKDF (Argon2id/scrypt) وملح لكل سجل،
 *   وتشفير تخزيني كامل للأدلة (AES-256-GCM).
 */
import { createHash, randomBytes } from "node:crypto";

const V2_PREFIX = "v2:";

/** سر الهاش الحالي — إلزامي من البيئة، غيابه يمنع كل العملية (لا fallback) */
function requiredSalt(): string {
  const s = process.env.BLACKMAIL_SALT;
  if (!s || s.length < 16) {
    throw new Error("BLACKMAIL_SALT غير مضبوط أو قصير جداً — اضبطه في البيئة قبل التشغيل (32+ حرفاً عشوائياً)");
  }
  return s;
}

/** ملح التوافق الانتقالي للصفوف القديمة — من البيئة فقط، ولا شيء هنا */
function legacySalt(): string | null {
  const s = process.env.BLACKMAIL_LEGACY_SALT;
  return s && s.length >= 8 ? s : null;
}

/** هاش الإصدار الحالي — يُكتب في كل صفوف جديدة، معنون v2 */
export function sha256Hex(input: string): string {
  return `${V2_PREFIX}${createHash("sha256").update(`${requiredSalt()}:${input}`).digest("hex")}`;
}

/** هاش الإصدار القديم للتوافق — null إن لم يضبط BLACKMAIL_LEGACY_SALT */
export function legacySha256Hex(input: string): string | null {
  const ls = legacySalt();
  return ls ? createHash("sha256").update(`${ls}:${input}`).digest("hex") : null;
}

/**
 * قائمة الهاشات المطابقة لمدخل في مواضع البحث — الإصدار الحالي + القديم إن
 * ضُبط ملح التوافق. تُستخدم في كل where يطابق accessHash/vaultKeyHash، فلا
 * يفقد صاحب بلاغ قديم تتبعه ولا خزانه مفتاحها عند الترقية.
 * v3.4.0 — جسر استعادة: إن ضُبط BLACKMAIL_LEGACY_SALT بقيمة الملح القديم
 * الحقيقي يُضاف أيضاً متغير v2-بعنوان بنفس الملح، فتستعيد صفوف v2 القديمة
 * (التي أُنشئت بملح سبق فقده من بيئة تشغيل قديمة) مطابقتها دون أي إعادة
 * كتابة بيانات — إضافة مرشّحات مطابقة حصراً، لا تلمس الصفوف ولا الصيغ.
 */
export function lookupHashes(input: string): string[] {
  const hashes = [sha256Hex(input)];
  const ls = legacySalt();
  if (ls) {
    hashes.push(legacySha256Hex(input)!);
    hashes.push(`${V2_PREFIX}${createHash("sha256").update(`${ls}:${input}`).digest("hex")}`);
  }
  return hashes;
}

/** هل القيمة المخزنة بصيغة الإصدار الحالي v2؟ */
export function isCurrentVersionHash(stored: string): boolean {
  return stored.startsWith(V2_PREFIX);
}

/** أبجدية بلا أحرف متشابهة (I O 0 1 لـ ...) لتفادي أخطاء النسخ اليدوي */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** مرجع عام قصير مثل AB-4F7K2Q */
export function generateReference(): string {
  const bytes = randomBytes(6);
  let code = "";
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return `AB-${code}`;
}

/** رمز تتبع سري مثل 7K2M-QP4R — يُعرض مرة واحدة فقط */
export function generateAccessCode(): string {
  const bytes = randomBytes(8);
  let code = "";
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** قراءة مفتاح الخزانة من ترويسة الطلب والتحقق من صيغته — أو null إن كان غير صالح */
export function vaultKeyFrom(request: Request): string | null {
  const key = request.headers.get("x-vault-key") ?? "";
  return /^[a-f0-9]{64}$/i.test(key) ? key : null;
}
