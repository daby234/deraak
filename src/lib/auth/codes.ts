import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
type AuthTransaction = Omit<typeof db, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends" | "$use">;

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
let codeSecret: Buffer | null = null;

async function secret(): Promise<Buffer> {
  if (codeSecret) return codeSecret;
  const fromEnv = process.env.VERIFICATION_CODE_SECRET;
  if (fromEnv && fromEnv.length >= 16) return codeSecret = Buffer.from(fromEnv, "utf8");
  // Decode the persisted value identically after creation and after restart.
  // The returned upsert row also wins a concurrent first-start race.
  const row = await db.serverSecret.upsert({
    where: { key: "verification-code-secret" }, update: {},
    create: { key: "verification-code-secret", value: randomBytes(32).toString("hex") },
  });
  return codeSecret = Buffer.from(row.value, "hex");
}

async function hashCode(purpose: string, identifier: string, code: string): Promise<string> {
  const key = await secret();
  return createHash("sha256").update(`${purpose}:${identifier}:${code}:${key.toString("hex")}`).digest("hex");
}

export type CodePurpose = "phone-verify" | "password-reset";

/** Console is an explicit local test sink, never a production delivery service. */
export function codeDeliveryAvailable(_type: "phone" | "email"): boolean {
  return process.env.NODE_ENV !== "production" &&
    process.env.AUTH_ALLOW_CONSOLE_CODES === "1" &&
    process.env.SMS_PROVIDER?.toLowerCase() === "console";
}

async function deliver(destination: string, type: "phone" | "email", message: string): Promise<void> {
  if (!codeDeliveryAvailable(type)) throw new Error("verification-delivery-unavailable");
  console.log(`[AUTH-DEVELOPMENT:${type}] ${destination}: ${message}`);
}

/** Delivery must succeed before the new code becomes usable or old codes expire. */
export async function issueCode(
  purpose: CodePurpose, identifier: string, destination: string,
  destinationType: "phone" | "email", ownerUserId?: string,
): Promise<{ sentHint: string }> {
  if (!codeDeliveryAvailable(destinationType)) throw new Error("verification-delivery-unavailable");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const record = await db.verificationCode.create({
    data: {
      purpose, identifier, userId: ownerUserId ?? null,
      codeHash: await hashCode(purpose, identifier, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS), consumedAt: new Date(),
    },
  });
  const message = purpose === "phone-verify"
    ? `رمز توثيق درعك: ${code} — صالح 10 دقائق. لا تشاركه مع أي شخص.`
    : `رمز استعادة حساب درعك: ${code} — صالح 10 دقائق. لا تشاركه مع أي شخص.`;
  try {
    await deliver(destination, destinationType, message);
    await db.$transaction([
      db.verificationCode.updateMany({
        where: { purpose, identifier, userId: ownerUserId ?? null, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      db.verificationCode.update({ where: { id: record.id }, data: { consumedAt: null } }),
    ]);
  } catch (error) {
    // An undelivered code stays unusable; a previously delivered code stays valid.
    await db.verificationCode.deleteMany({ where: { id: record.id } });
    throw error;
  }
  const digits = destination.replace(/\D/g, "");
  return { sentHint: destinationType === "phone" && digits.length >= 4 ? `••••${digits.slice(-4)}` : "تم الإرسال" };
}

export interface VerifyResult {
  ok: boolean;
  reason?: "notfound" | "expired" | "attempts" | "mismatch";
}

/** An atomic attempt reservation bounds concurrent guesses; consumption and the
 * protected account update can be committed in the same database transaction. */
export async function verifyAndConsumeCode(
  purpose: CodePurpose, identifier: string, code: string, ownerUserId?: string,
  onVerified?: (tx: AuthTransaction) => Promise<void>,
): Promise<VerifyResult> {
  const record = await db.verificationCode.findFirst({
    where: { purpose, identifier, consumedAt: null, userId: ownerUserId ?? null },
    orderBy: { createdAt: "desc" },
  });
  if (!record) return { ok: false, reason: "notfound" };
  if (record.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };
  const reserved = await db.verificationCode.updateMany({
    where: { id: record.id, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (reserved.count !== 1) return { ok: false, reason: "attempts" };
  const actual = Buffer.from(await hashCode(purpose, identifier, code.trim()), "hex");
  const expected = Buffer.from(record.codeHash, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return { ok: false, reason: "mismatch" };
  return db.$transaction(async (tx) => {
    const consumed = await tx.verificationCode.updateMany({
      where: { id: record.id, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lte: MAX_ATTEMPTS } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) return { ok: false, reason: "notfound" };
    if (onVerified) await onVerified(tx);
    return { ok: true };
  });
}
