import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

/**
 * رموز التحقق قصيرة العمر — توثيق ملكية الهاتف واستعادة كلمة المرور.
 * الضمانات:
 * - 6 أرقام CSPRNG (randomInt بلا modulo-bias)، تُخزَّن مجزّأة (sha256 بسر خادم) فقط.
 * - عمر 10 دقائق، حد 5 محاولات لكل رمز، استهلاك بنجاح واحد، وكل رمز جديد يُلغي السابق.
 * - التسليم عبر موفر SMS/بريد قابل للتهيئة: افتراضياً «console» — يطبع الخادم الرمز
 *   في سجل الخادم فقط (وضع عرض/تشغيل). لا يُعاد الرمز في استجابة HTTP أبداً.
 * - لا تعداد: رسالة الفشل موحدة مهما كان السبب.
 */

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

let codeSecret: Buffer | null = null;
async function secret(): Promise<Buffer> {
  if (codeSecret) return codeSecret;
  const fromEnv = process.env.VERIFICATION_CODE_SECRET;
  if (fromEnv && fromEnv.length >= 16) {
    codeSecret = Buffer.from(fromEnv, "utf8");
    return codeSecret;
  }
  const row = await db.serverSecret.findUnique({ where: { key: "verification-code-secret" } });
  if (row) {
    codeSecret = Buffer.from(row.value, "hex");
    return codeSecret;
  }
  const value = randomBytes(16).toString("hex"); // عشوائية CSPRNG — randomInt محدود بـ 2^48
  const hex = createHash("sha256").update(value).digest("hex");
  await db.serverSecret.upsert({ where: { key: "verification-code-secret" }, update: {}, create: { key: "verification-code-secret", value: hex } });
  codeSecret = Buffer.from(hex, "utf8");
  return codeSecret;
}

async function hashCode(purpose: string, identifier: string, code: string): Promise<string> {
  const s = await secret();
  return createHash("sha256").update(`${purpose}:${identifier}:${code}:${s.toString("hex")}`).digest("hex");
}

export type CodePurpose = "phone-verify" | "password-reset";

/**
 * إصدار رمز وإرساله عبر الموفر المهيأ. يعيد تلميح العرض الأخير فقط
 * (الرقم المسنود) — الرمز نفسه لا يعود للعميل أبداً.
 */
export async function issueCode(
  purpose: CodePurpose,
  identifier: string,
  destination: string,
  destinationType: "phone" | "email",
  ownerUserId?: string // v3.6.1 — مالك الطلب: الرمز مرتبط بحسابه
): Promise<{ sentHint: string }> {
  // v3.6.1 — إلغاء الرموز السابقة لنفس الغرض والمعرّف و**نفس المالك** حصراً:
  // طلب مستخدم ثانٍ لنفس الرقم لا يُلغي الرمز الصحيح لمستخدم أول.
  await db.verificationCode.updateMany({
    where: { purpose, identifier, consumedAt: null, ...(ownerUserId ? { userId: ownerUserId } : {}) },
    data: { consumedAt: new Date() },
  });
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.verificationCode.create({
    data: {
      purpose,
      identifier,
      codeHash: await hashCode(purpose, identifier, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
      userId: ownerUserId ?? null,
    },
  });
  const message =
    purpose === "phone-verify"
      ? `رمز توثيق درعك: ${code} — صالح 10 دقائق. لا تشاركه مع أي شخص، ولا يطلبك مساعد درعك أو أي جهة به أبداً.`
      : `رمز استعادة حساب درعك: ${code} — صالح 10 دقائق. لا تشاركه مع أي شخص.`;
  await deliver(destination, destinationType, message);
  const digitsOnly = destination.replace(/\D/g, "");
  return { sentHint: digitsOnly.length >= 4 ? `••••${digitsOnly.slice(-4)}` : "تم الإرسال" };
}

/** موفر التسليم — «console» افتراضياً للعرض. ربط مزود حقيقي موثق في دليل الإعداد */
async function deliver(destination: string, type: "phone" | "email", message: string): Promise<void> {
  const provider = (process.env.SMS_PROVIDER ?? "console").toLowerCase();
  if (type === "email" && provider === "console") {
    console.log(`[EMAIL-DEMO] إلى ${destination}: ${message}`);
    return;
  }
  if (provider === "twilio" || provider === "smtp") {
    // لم يُنفَّذ ربط مزود حقيقي بعد — لا نتصور أنه يعمل (انظر دليل الإعداد)
    throw new Error("sms-provider-not-configured");
  }
  console.log(`[SMS:${provider}] إلى ${destination}: ${message}`);
}

export interface VerifyResult {
  ok: boolean;
  /** expired = انتهى الرمز، attempts = تجاوز حد المحاولات، missing/notfound = لا رمز */
  reason?: "notfound" | "expired" | "attempts" | "mismatch";
}

/** تحقق واستهلاك الرمز — رسالة فشل موحدة عند المستدعِ (لا تعداد) */
export async function verifyAndConsumeCode(
  purpose: CodePurpose,
  identifier: string,
  code: string,
  ownerUserId?: string // v3.6.1 — التحقق لا ينظر إلا لرموز هذا المالك
): Promise<VerifyResult> {
  const record = await db.verificationCode.findFirst({
    where: { purpose, identifier, consumedAt: null, ...(ownerUserId ? { userId: ownerUserId } : {}) },
    orderBy: { createdAt: "desc" },
  });
  if (!record) return { ok: false, reason: "notfound" };
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  if (record.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "attempts" };
  const computed = await hashCode(purpose, identifier, code.trim());
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(record.codeHash, "hex");
  const match = a.length === b.length && timingSafeEqual(a, b);
  if (!match) {
    await db.verificationCode.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, reason: "mismatch" };
  }
  // v3.6.1 — الاستهلاك الذري: تحديث مشروط بـconsumedAt:null؛ في الطلبات المتزامنة
  // ينجح واحد حصراً (count=1) والآخر يرى رمزاً مفقوداً — لا استهلاك مزدوج ولا تحديث حسابين.
  const consumed = await db.verificationCode.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count === 0) return { ok: false, reason: "notfound" };
  return { ok: true };
}
