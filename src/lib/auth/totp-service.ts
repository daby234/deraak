import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { encryptIp, decryptIp, getSecret } from "@/lib/auth/ip";
import { generateTotpSecret, verifyTotp, base32Encode, otpauthUri } from "@/lib/auth/totp";

const LOCK_AFTER_FAILS = 5;
const LOCK_MS = 15 * 60_000;
export const CHALLENGE_TTL_SEC = 300;
const BACKUP_COUNT = 8;
const LOCKED = "محاولات كثيرة — انتظر 15 دقيقة ثم أعد المحاولة";
const REPLAY = "هذا الرمز استُخدم للتو — انتظر الرمز التالي في التطبيق";

export function credentialRevision(user: { passwordHash: string | null; totpEnabledAt: Date | null; passkeyEnabledAt?: Date | null }): string {
  return createHash("sha256").update(`${user.passwordHash ?? ""}|${user.totpEnabledAt?.toISOString() ?? ""}|${user.passkeyEnabledAt?.toISOString() ?? ""}`).digest("hex");
}

/** Challenges expire when the password or factor enrollment changes. */
export async function issueTotpChallenge(userId: string, kind: "verify" | "setup", expectedRevision?: string): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.status === "banned") throw new Error("invalid-mfa-user");
  if (expectedRevision && expectedRevision !== credentialRevision(user)) throw new Error("primary-auth-changed");
  const key = await getSecret("totp-challenge-key", "TOTP_CHALLENGE_SECRET", 32);
  const payload = Buffer.from(JSON.stringify({
    uid: userId, kind, rev: credentialRevision(user),
    exp: Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC,
  })).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

export async function readTotpChallenge(token: string, kind: "verify" | "setup"): Promise<{ uid: string; rev: string } | null> {
  if (typeof token !== "string" || token.length > 800) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const key = await getSecret("totp-challenge-key", "TOTP_CHALLENGE_SECRET", 32);
  const payload = token.slice(0, dot);
  const actual = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(createHmac("sha256", key).update(payload).digest("base64url"));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let parsed: { uid?: unknown; kind?: unknown; exp?: unknown; rev?: unknown };
  try { parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  if (parsed.kind !== kind || typeof parsed.uid !== "string" || typeof parsed.exp !== "number" || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
  const user = await db.user.findUnique({ where: { id: parsed.uid } });
  if (!user || user.status === "banned" || parsed.rev !== credentialRevision(user)) return null;
  if ((kind === "setup" && (user.totpEnabledAt || user.passkeyEnabledAt)) || (kind === "verify" && !user.totpEnabledAt && !user.passkeyEnabledAt)) return null;
  return { uid: user.id, rev: credentialRevision(user) };
}

async function factorUser(userId: string) {
  // Reset a completed lock once, without resetting an active lock or losing increments.
  await db.user.updateMany({
    where: { id: userId, totpLockUntil: { lte: new Date() } },
    data: { totpFailCount: 0, totpLockUntil: null },
  });
  return db.user.findUnique({ where: { id: userId } });
}

function isLocked(user: { totpFailCount: number; totpLockUntil: Date | null }): boolean {
  return user.totpFailCount >= LOCK_AFTER_FAILS || Boolean(user.totpLockUntil && user.totpLockUntil.getTime() > Date.now());
}

async function bumpTotpFail(userId: string): Promise<void> {
  await db.user.updateMany({
    where: { id: userId, totpFailCount: { lt: LOCK_AFTER_FAILS } },
    data: { totpFailCount: { increment: 1 } },
  });
  await db.user.updateMany({
    where: { id: userId, totpFailCount: { gte: LOCK_AFTER_FAILS }, totpLockUntil: null },
    data: { totpLockUntil: new Date(Date.now() + LOCK_MS) },
  });
}

function marker(step: number, codeHash: string): string { return `v2:${step}:${codeHash}`; }

/** Old 64-hex markers remain valid; new markers also reject older accepted time steps. */
function wasUsed(previous: string | null, step: number, codeHash: string): boolean {
  if (!previous) return false;
  const match = /^v2:(\d+):([a-f0-9]{64})$/.exec(previous);
  if (match) return step <= Number(match[1]);
  return previous === codeHash;
}

/** Existing enabled factors are never replaceable by a session or setup challenge. */
export async function startTotpSetup(userId: string): Promise<{ secret: string; otpauth: string; account: string }> {
  const user = await factorUser(userId);
  if (!user || user.status === "banned") throw new Error("غير مصرح");
  if (user.totpEnabledAt) throw new Error("التحقق بخطوتين مفعّل بالفعل — لا يمكن استبدال السر من مسار التفعيل");
  if (isLocked(user)) throw new Error(LOCKED);
  // A secret disclosed before a password change must not silently become the
  // owner's new factor when they later restart setup with fresh credentials.
  const pendingRevision = `pending:${credentialRevision(user)}`;
  let secret = user.totpSecretEnc && user.totpLastCodeHash === pendingRevision ? await decryptIp(user.totpSecretEnc) : null;
  if (!secret) {
    secret = generateTotpSecret();
    const changed = await db.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash, status: { not: "banned" }, totpEnabledAt: null, totpSecretEnc: user.totpSecretEnc, totpFailCount: { lt: LOCK_AFTER_FAILS } },
      data: { totpSecretEnc: await encryptIp(secret), totpLastCodeHash: pendingRevision },
    });
    if (changed.count !== 1) throw new Error("تغيّرت حالة التفعيل — أعد المحاولة");
  }
  const account = user.username ?? user.name ?? "user";
  return { secret, otpauth: otpauthUri(secret, account), account };
}

export async function confirmTotpSetup(userId: string, code: string, keepSessionId?: string, expectedRevision?: string): Promise<{ backupCodes: string[] } | { error: string }> {
  const user = await factorUser(userId);
  if (!user || user.status === "banned" || user.totpEnabledAt) return { error: "لا يمكن تأكيد هذا التفعيل" };
  if ((expectedRevision && expectedRevision !== credentialRevision(user)) || user.totpLastCodeHash !== `pending:${credentialRevision(user)}`) return { error: "تغيّرت بيانات الدخول — ابدأ التفعيل من جديد" };
  if (isLocked(user)) return { error: LOCKED };
  const secret = user.totpSecretEnc ? await decryptIp(user.totpSecretEnc) : null;
  if (!secret) return { error: "ابدأ التفعيل أولاً" };
  const clean = code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const checked = verifyTotp(secret, clean);
  if (!checked.ok || checked.step === null) {
    await bumpTotpFail(userId);
    return { error: "الرمز غير صحيح — تحقق من التطبيق وحاول مجدداً" };
  }
  const codeHash = createHash("sha256").update(clean).digest("hex");
  const codes = Array.from({ length: BACKUP_COUNT }, () => {
    const value = base32Encode(randomBytes(5)).slice(0, 8);
    return `${value.slice(0, 4)}-${value.slice(4)}`;
  });
  return db.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash, status: { not: "banned" }, totpEnabledAt: null, totpSecretEnc: user.totpSecretEnc, totpLastCodeHash: user.totpLastCodeHash, totpFailCount: { lt: LOCK_AFTER_FAILS } },
      data: { totpEnabledAt: new Date(), totpFailCount: 0, totpLockUntil: null, totpLastCodeHash: marker(checked.step!, codeHash) },
    });
    if (changed.count !== 1) return { error: "تغيّرت حالة التفعيل — سجّل الدخول من جديد" };
    await tx.backupCode.deleteMany({ where: { userId } });
    await tx.backupCode.createMany({ data: codes.map((value) => ({ userId, codeHash: createHash("sha256").update(value.replace("-", "")).digest("hex") })) });
    await tx.userSession.updateMany({
      where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
      data: { revokedAt: new Date() },
    });
    if (keepSessionId) await tx.userSession.updateMany({ where: { id: keepSessionId, userId, revokedAt: null }, data: { mfaVerifiedAt: new Date() } });
    return { backupCodes: codes };
  });
}

export async function verifySecondFactor(userId: string, code: string): Promise<{ ok: boolean; error?: string; viaBackup?: boolean }> {
  const user = await factorUser(userId);
  if (!user || user.status === "banned" || (!user.totpEnabledAt && !user.passkeyEnabledAt)) return { ok: false, error: "التحقق بخطوتين غير مفعّل" };
  if (isLocked(user)) return { ok: false, error: LOCKED };
  const clean = code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const codeHash = createHash("sha256").update(clean).digest("hex");
  if (/^\d{6}$/.test(clean) && user.totpEnabledAt && user.totpSecretEnc) {
    const secret = await decryptIp(user.totpSecretEnc);
    if (!secret) return { ok: false, error: "تعذر قراءة عامل التحقق — استخدم رمزاً احتياطياً" };
    const checked = verifyTotp(secret, clean);
    if (checked.ok && checked.step !== null) {
      if (wasUsed(user.totpLastCodeHash, checked.step, codeHash)) return { ok: false, error: REPLAY };
      const consumed = await db.user.updateMany({
        where: { id: userId, status: { not: "banned" }, totpEnabledAt: user.totpEnabledAt, totpSecretEnc: user.totpSecretEnc, totpLastCodeHash: user.totpLastCodeHash, totpFailCount: { lt: LOCK_AFTER_FAILS } },
        data: { totpLastCodeHash: marker(checked.step, codeHash), totpFailCount: 0, totpLockUntil: null },
      });
      return consumed.count === 1 ? { ok: true } : { ok: false, error: REPLAY };
    }
  } else if (/^[A-Z2-7]{8}$/.test(clean)) {
    const consumed = await db.$transaction(async (tx) => {
      const eligible = await tx.user.updateMany({
        where: { id: userId, status: { not: "banned" }, totpEnabledAt: user.totpEnabledAt, totpSecretEnc: user.totpSecretEnc, totpFailCount: { lt: LOCK_AFTER_FAILS } },
        data: { totpFailCount: { increment: 0 } },
      });
      if (eligible.count !== 1) return false;
      const used = await tx.backupCode.updateMany({ where: { userId, codeHash, usedAt: null }, data: { usedAt: new Date() } });
      if (used.count !== 1) return false;
      await tx.user.update({ where: { id: userId }, data: { totpFailCount: 0, totpLockUntil: null } });
      return true;
    });
    if (consumed) return { ok: true, viaBackup: true };
  }
  await bumpTotpFail(userId);
  return { ok: false, error: "الرمز غير صحيح" };
}

/** Caller must verify the existing factor before invoking this operation. */
export async function disableTotp(userId: string, keepSessionId?: string): Promise<void> {
  await db.$transaction(async (tx) => {
    // Recovery codes serve *both* MFA methods. Removing TOTP must not
    // silently erase recovery for a separately enrolled passkey.
    const factorOwner = await tx.user.findUnique({ where: { id: userId }, select: { passkeyEnabledAt: true } });
    if (!factorOwner) throw new Error("missing-user");
    if (!factorOwner.passkeyEnabledAt) {
      await tx.backupCode.deleteMany({ where: { userId } });
    }
    await tx.user.update({ where: { id: userId }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastCodeHash: null, totpFailCount: 0, totpLockUntil: null } });
    await tx.userSession.updateMany({ where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) }, data: { revokedAt: new Date() } });
    if (keepSessionId) await tx.userSession.updateMany({ where: { id: keepSessionId, userId }, data: { mfaVerifiedAt: null } });
  });
}
