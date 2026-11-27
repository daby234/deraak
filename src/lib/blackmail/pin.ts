/**
 * رمز الحذف الذاتي — إصدار وتحقق من جانب الخادم حصراً.
 *
 * الضمانات:
 * - 6 أحرف/أرقام من أبجدية بلا متشابهات (I O 0 1 L مستبعدة) عبر CSPRNG (randomInt).
 * - لا يُخزَّن الرمز نصاً إطلاقاً: يُحفظ HMAC-SHA256(رمز، سر خادم) فقط.
 * - السر من DELETION_PIN_SECRET إن عُرّف، وإلا يُنشأ عشوائياً مرة واحدة ويُحفظ
 *   في جدول ServerSecret فيدوم مع قاعدة البيانات عبر إعادة البناء والنشر.
 * - المقارنة زمن-ثابتة (timingSafeEqual) — لا تسريب توقيت.
 * - الرمز مستقل تماماً عن رمز التتبع (accessCode) — فقدان أحدهما لا يفسد الآخر.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

/** أبجدية بلا أحرف متشابهة — نفس أبجدية مراجع المنصة المعتمدة */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const DELETION_PIN_LENGTH = 6;

/** إصدار رمز حذف جديد — CSPRNG صرف، بلا modulo-bias (randomInt موحد التوزيع) */
export function generateDeletionPin(): string {
  let pin = "";
  for (let i = 0; i < DELETION_PIN_LENGTH; i++) {
    pin += ALPHABET[randomInt(0, ALPHABET.length)];
  }
  return pin;
}

/** صيغة مقبولة للرمز — تُفحص قبل أي وصول لقاعدة البيانات */
export function isValidPinFormat(pin: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${DELETION_PIN_LENGTH}}$`, "i").test(pin);
}

let cachedSecret: Buffer | null = null;

/** سر HMAC: من البيئة إن وُجد، وإلا يُنشأ مرة واحدة ويُخزَّن في ServerSecret */
async function serverSecret(): Promise<Buffer> {
  if (cachedSecret) return cachedSecret;
  const fromEnv = process.env.DELETION_PIN_SECRET;
  if (fromEnv && fromEnv.length >= 16) {
    cachedSecret = Buffer.from(fromEnv, "utf8");
    return cachedSecret;
  }
  const row = await db.serverSecret.findUnique({ where: { key: "deletion-pin-secret" } });
  if (row) {
    cachedSecret = Buffer.from(row.value, "hex");
    return cachedSecret;
  }
  const value = randomBytes(32).toString("hex");
  await db.serverSecret.upsert({
    where: { key: "deletion-pin-secret" },
    update: {},
    create: { key: "deletion-pin-secret", value },
  });
  cachedSecret = Buffer.from(value, "hex");
  return cachedSecret;
}

/** بصمة الرمز — HMAC-SHA256 بسر الخادم، تُخزَّن بدل الرمز نفسه */
export async function hashDeletionPin(pin: string): Promise<string> {
  const secret = await serverSecret();
  return createHmac("sha256", secret).update(`deletion-pin:${pin.toUpperCase()}`).digest("hex");
}

/** تحقق زمن-ثابت — لا فرق استجابة بين حرف خاطئ مبكر أو متأخر */
export async function verifyDeletionPin(pin: string, hash: string): Promise<boolean> {
  const computed = await hashDeletionPin(pin);
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
