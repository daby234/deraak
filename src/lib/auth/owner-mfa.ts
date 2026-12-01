import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { getSecret } from "@/lib/auth/ip";
import { generateTotpSecret, verifyTotp, otpauthUri, base32Encode } from "@/lib/auth/totp";

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
const LOCKED = "محاولات كثيرة — انتظر 15 دقيقة ثم أعد المحاولة";

async function seal(ownerId: string, secret: string): Promise<string> {
  const key = await getSecret("owner-mfa-encryption-key", "OWNER_MFA_ENCRYPTION_KEY", 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`owner-totp:v1:${ownerId}`));
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

async function unseal(ownerId: string, value: string): Promise<string | null> {
  try {
    const key = await getSecret("owner-mfa-encryption-key", "OWNER_MFA_ENCRYPTION_KEY", 32);
    const raw = Buffer.from(value, "base64");
    const cipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    cipher.setAuthTag(raw.subarray(12, 28));
    cipher.setAAD(Buffer.from(`owner-totp:v1:${ownerId}`));
    return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString("utf8");
  } catch { return null; }
}

function revision(owner: { passwordHash: string; totpEnabledAt: Date | null }): string {
  return createHash("sha256").update(`${owner.passwordHash}|${owner.totpEnabledAt?.toISOString() ?? ""}`).digest("hex");
}

export async function issueOwnerMfaChallenge(ownerId: string): Promise<string> {
  const owner = await db.ownerAccount.findUnique({ where: { id: ownerId } });
  if (!owner?.totpEnabledAt) throw new Error("owner-mfa-not-enabled");
  const payload = Buffer.from(JSON.stringify({ ownerId, rev: revision(owner), exp: Math.floor(Date.now() / 1000) + 300 })).toString("base64url");
  const key = await getSecret("owner-mfa-challenge-key", "OWNER_MFA_CHALLENGE_SECRET", 32);
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

export async function readOwnerMfaChallenge(token: string): Promise<{ ownerId: string } | null> {
  if (!token || token.length > 800) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const key = await getSecret("owner-mfa-challenge-key", "OWNER_MFA_CHALLENGE_SECRET", 32);
  const actual = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(createHmac("sha256", key).update(payload).digest("base64url"));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let claim: { ownerId?: unknown; exp?: unknown; rev?: unknown };
  try { claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  if (typeof claim.ownerId !== "string" || typeof claim.exp !== "number" || claim.exp <= Math.floor(Date.now() / 1000)) return null;
  const owner = await db.ownerAccount.findUnique({ where: { id: claim.ownerId } });
  return owner?.totpEnabledAt && claim.rev === revision(owner) ? { ownerId: owner.id } : null;
}

async function account(ownerId: string) {
  await db.ownerAccount.updateMany({ where: { id: ownerId, totpLockUntil: { lte: new Date() } }, data: { totpLockUntil: null, totpFailCount: 0 } });
  return db.ownerAccount.findUnique({ where: { id: ownerId } });
}

function locked(owner: { totpFailCount: number; totpLockUntil: Date | null }) {
  return owner.totpFailCount >= MAX_FAILS || Boolean(owner.totpLockUntil && owner.totpLockUntil.getTime() > Date.now());
}

async function failed(ownerId: string) {
  await db.ownerAccount.updateMany({ where: { id: ownerId, totpFailCount: { lt: MAX_FAILS } }, data: { totpFailCount: { increment: 1 } } });
  await db.ownerAccount.updateMany({ where: { id: ownerId, totpFailCount: { gte: MAX_FAILS }, totpLockUntil: null }, data: { totpLockUntil: new Date(Date.now() + LOCK_MS) } });
}

export async function startOwnerMfa(ownerId: string) {
  const owner = await account(ownerId);
  if (!owner || owner.totpEnabledAt) throw new Error("لا يمكن استبدال عامل تحقق مفعّل");
  if (locked(owner)) throw new Error(LOCKED);
  let secret = owner.totpSecretEnc ? await unseal(ownerId, owner.totpSecretEnc) : null;
  if (!secret) {
    secret = generateTotpSecret();
    const saved = await db.ownerAccount.updateMany({
      where: { id: ownerId, totpEnabledAt: null, totpSecretEnc: owner.totpSecretEnc, totpFailCount: { lt: MAX_FAILS } },
      data: { totpSecretEnc: await seal(ownerId, secret) },
    });
    if (saved.count !== 1) throw new Error("تغيّرت حالة التفعيل — أعد المحاولة");
  }
  return { secret, otpauth: otpauthUri(secret, owner.label || "owner", "Deraak Owner") };
}

export async function confirmOwnerMfa(ownerId: string, code: string, sessionId: string) {
  const owner = await account(ownerId);
  if (!owner || owner.totpEnabledAt || !owner.totpSecretEnc) return { error: "ابدأ التفعيل أولاً" };
  if (locked(owner)) return { error: LOCKED };
  const secret = await unseal(ownerId, owner.totpSecretEnc);
  const result = secret ? verifyTotp(secret, code) : { ok: false, step: null };
  if (!result.ok || result.step === null) { await failed(ownerId); return { error: "الرمز غير صحيح" }; }
  const backups = Array.from({ length: 8 }, () => {
    const value = base32Encode(randomBytes(5)).slice(0, 8);
    return `${value.slice(0, 4)}-${value.slice(4)}`;
  });
  return db.$transaction(async (tx) => {
    const changed = await tx.ownerAccount.updateMany({
      where: { id: ownerId, totpEnabledAt: null, totpSecretEnc: owner.totpSecretEnc, totpFailCount: { lt: MAX_FAILS } },
      data: { totpEnabledAt: new Date(), totpLastStep: result.step, totpFailCount: 0, totpLockUntil: null },
    });
    if (changed.count !== 1) return { error: "تغيّرت حالة التفعيل — أعد المحاولة" };
    await tx.ownerBackupCode.deleteMany({ where: { ownerId } });
    await tx.ownerBackupCode.createMany({ data: backups.map((value) => ({ ownerId, codeHash: createHash("sha256").update(value.replace("-", "")).digest("hex") })) });
    await tx.ownerSession.updateMany({ where: { ownerId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.ownerSession.updateMany({ where: { id: sessionId, ownerId, revokedAt: null }, data: { mfaVerifiedAt: new Date() } });
    return { backupCodes: backups };
  });
}

export async function verifyOwnerFactor(ownerId: string, code: string): Promise<{ ok: boolean; error?: string }> {
  const owner = await account(ownerId);
  if (!owner?.totpEnabledAt || !owner.totpSecretEnc) return { ok: false, error: "التحقق بخطوتين غير مفعّل" };
  if (locked(owner)) return { ok: false, error: LOCKED };
  const clean = code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (/^\d{6}$/.test(clean)) {
    const secret = await unseal(ownerId, owner.totpSecretEnc);
    const result = secret ? verifyTotp(secret, clean) : { ok: false, step: null };
    if (result.ok && result.step !== null) {
      if (owner.totpLastStep !== null && result.step <= owner.totpLastStep) return { ok: false, error: "انتظر الرمز التالي أو استخدم رمزاً احتياطياً" };
      const used = await db.ownerAccount.updateMany({
        where: { id: ownerId, totpEnabledAt: owner.totpEnabledAt, totpSecretEnc: owner.totpSecretEnc, totpLastStep: owner.totpLastStep, totpFailCount: { lt: MAX_FAILS } },
        data: { totpLastStep: result.step, totpFailCount: 0, totpLockUntil: null },
      });
      return used.count === 1 ? { ok: true } : { ok: false, error: "استخدم الرمز التالي" };
    }
  } else if (/^[A-Z2-7]{8}$/.test(clean)) {
    const codeHash = createHash("sha256").update(clean).digest("hex");
    const used = await db.$transaction(async (tx) => {
      const eligible = await tx.ownerAccount.updateMany({
        where: { id: ownerId, totpEnabledAt: owner.totpEnabledAt, totpSecretEnc: owner.totpSecretEnc, totpFailCount: { lt: MAX_FAILS } },
        data: { totpFailCount: { increment: 0 } },
      });
      if (eligible.count !== 1) return false;
      const changed = await tx.ownerBackupCode.updateMany({ where: { ownerId, codeHash, usedAt: null }, data: { usedAt: new Date() } });
      if (changed.count !== 1) return false;
      await tx.ownerAccount.update({ where: { id: ownerId }, data: { totpFailCount: 0, totpLockUntil: null } });
      return true;
    });
    if (used) return { ok: true };
  }
  await failed(ownerId);
  return { ok: false, error: "الرمز غير صحيح" };
}

/** Explicit authenticated disable or server-controlled recovery; never automatic. */
export async function disableOwnerMfa(ownerId: string, keepSessionId?: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.ownerBackupCode.deleteMany({ where: { ownerId } });
    await tx.ownerAccount.update({ where: { id: ownerId }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, totpFailCount: 0, totpLockUntil: null } });
    await tx.ownerSession.updateMany({ where: { ownerId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) }, data: { revokedAt: new Date() } });
    if (keepSessionId) await tx.ownerSession.updateMany({ where: { id: keepSessionId, ownerId }, data: { mfaVerifiedAt: null } });
  });
}
