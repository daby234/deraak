import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { encryptIp, decryptIp, getSecret } from "@/lib/auth/ip";
import { generateTotpSecret, verifyTotp, base32Encode } from "@/lib/auth/totp";

/**
 * خدمة التحقق بخطوتين (TOTP) — إلزامية لحسابات moderator/admin:
 * لا جلسة لحساب إشرافي قبل تفعيل العامل الثاني (البوابة في مسار الدخول).
 *
 * الضمانات:
 * - السر مشفّر AES-256-GCM في القاعدة — لا نص سري إطلاقاً (نفس آلية IP).
 * - منع إعادة استخدام رمز TOTP داخل نافذته (بصمة lastCodeHash).
 * - رموز احتياطية لكل واحدة استخدام واحد — تخزن hash فقط.
 * - حد فشل: 5 فشلات → قفل 15 دقيقة (totpLockUntil) بلا كشف أي تفصيل.
 * - رمز تحدٍ HMAC موقّع قصير العمر (5 دقائق) يربط خطوة الدخول بالتحقق.
 */

const LOCK_AFTER_FAILS = 5;
const LOCK_MINUTES = 15;
const CHALLENGE_TTL_SEC = 300;
const BACKUP_COUNT = 8;

// ═══ رمز تحدٍ موقّع — يربط «كلمة مرور صحيحة» بـ«إدخال العامل الثاني» ═══

async function challengeKey(): Promise<Buffer> {
  return getSecret("totp-challenge-key", "TOTP_CHALLENGE_SECRET", 32);
}

export async function issueTotpChallenge(userId: string, kind: "verify" | "setup"): Promise<string> {
  const key = await challengeKey();
  const payload = Buffer.from(JSON.stringify({ uid: userId, kind, exp: Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC })).toString(
    "base64url"
  );
  const sig = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export async function readTotpChallenge(
  token: string,
  kind: "verify" | "setup"
): Promise<{ uid: string } | null> {
  const key = await challengeKey();
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", key).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let parsed: { uid: string; kind: string; exp: number };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (parsed.kind !== kind || typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1000)) return null;
  return { uid: parsed.uid };
}

// ═══ السر المشفّر ═══

async function decryptSecret(userId: string): Promise<string | null> {
  const row = await db.user.findUnique({ where: { id: userId }, select: { totpSecretEnc: true } });
  if (!row?.totpSecretEnc) return null;
  return decryptIp(row.totpSecretEnc);
}

// ═══ التدفق: تهيئة → تأكيد → تحقق → إيقاف ═══

/** بدء التفعيل: سر جديد مُشفّر بحالة «معلّقة» — لا يُفعّل إلا بعد تأكيد رمز صحيح */
export async function startTotpSetup(userId: string): Promise<{ secret: string; otpauth: string; account: string }> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { username: true, name: true } });
  const secret = generateTotpSecret();
  await db.user.update({
    where: { id: userId },
    data: { totpSecretEnc: await encryptIp(secret), totpFailCount: 0, totpLockUntil: null },
  });
  const account = user?.username ?? user?.name ?? "user";
  const { otpauthUri } = await import("@/lib/auth/totp");
  return { secret, otpauth: otpauthUri(secret, account), account };
}

/** تأكيد التفعيل: أول رمز صحيح يفعّل + يولّد الرموز الاحتياطية (تُعرض مرة واحدة) */
export async function confirmTotpSetup(
  userId: string,
  code: string
): Promise<{ backupCodes: string[] } | { error: string }> {
  const secret = await decryptSecret(userId);
  if (!secret) return { error: "ابدأ التفعيل أولاً" };
  const v = verifyTotp(secret, code);
  if (!v.ok || v.step === null) {
    await bumpTotpFail(userId);
    return { error: "الرمز غير صحيح — تحقق من التطبيق وحاول مجدداً" };
  }
  // الرمز المستهلك في التفعيل يُسجَّل كآخر رمز ناجح — لا إعادة استخدام له في نافذته
  const usedHash = createHash("sha256").update(code.replace(/[^0-9A-Za-z]/g, "").toUpperCase()).digest("hex");
  const codes: string[] = [];
  const rows: { codeHash: string }[] = [];
  for (let i = 0; i < BACKUP_COUNT; i++) {
    const c = base32Encode(randomBytes(5)).slice(0, 8);
    const pretty = `${c.slice(0, 4)}-${c.slice(4)}`;
    codes.push(pretty);
    rows.push({ codeHash: createHash("sha256").update(pretty.replace("-", "")).digest("hex") });
  }
  await db.$transaction([
    db.backupCode.deleteMany({ where: { userId, usedAt: null } }),
    db.backupCode.createMany({ data: rows.map((r) => ({ ...r, userId })) }),
    db.user.update({
      where: { id: userId },
      data: { totpEnabledAt: new Date(), totpFailCount: 0, totpLockUntil: null, totpLastCodeHash: usedHash },
    }),
  ]);
  return { backupCodes: codes };
}

/** العامل الثاني عند الدخول: رمز تطبيق (بلا إعادة استخدام) أو رمز احتياطي (مرة واحدة) */
export async function verifySecondFactor(
  userId: string,
  code: string
): Promise<{ ok: boolean; error?: string; viaBackup?: boolean }> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { totpEnabledAt: true, totpSecretEnc: true, totpLockUntil: true, totpLastCodeHash: true },
  });
  if (!user?.totpEnabledAt || !user.totpSecretEnc) return { ok: false, error: "التحقق بخطوتين غير مفعّل" };
  if (user.totpLockUntil && user.totpLockUntil.getTime() > Date.now()) {
    return { ok: false, error: "محاولات كثيرة — انتظر 15 دقيقة ثم أعد المحاولة" };
  }
  const secret = await decryptIp(user.totpSecretEnc);
  if (!secret) return { ok: false, error: "سر غير مقروء — أعد التفعيل" };
  const clean = code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();

  const codeHash = createHash("sha256").update(clean).digest("hex");

  // رمز تطبيق TOTP — بلا إعادة استخدام الرمز نفسه داخل نافذته
  if (/^\d{6}$/.test(clean)) {
    const v = verifyTotp(secret, clean);
    if (v.ok && v.step !== null) {
      const lastHash = user.totpLastCodeHash;
      if (lastHash && lastHash.length === codeHash.length && timingSafeEqual(Buffer.from(lastHash, "hex"), Buffer.from(codeHash, "hex"))) {
        return { ok: false, error: "هذا الرمز استُخدم للتو — انتظر الرمز التالي في التطبيق" };
      }
      await db.$transaction([
        db.user.update({
          where: { id: userId },
          data: { totpFailCount: 0, totpLockUntil: null, totpLastCodeHash: codeHash },
        }),
      ]);
      return { ok: true };
    }
    await bumpTotpFail(userId);
    return { ok: false, error: "الرمز غير صحيح" };
  }

  // رمز احتياطي — استخدام واحد
  const row = await db.backupCode.findUnique({ where: { codeHash } });
  if (row && row.userId === userId && !row.usedAt) {
    await db.$transaction([
      db.backupCode.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      db.user.update({ where: { id: userId }, data: { totpFailCount: 0, totpLockUntil: null, totpLastCodeHash: null } }),
    ]);
    return { ok: true, viaBackup: true };
  }

  await bumpTotpFail(userId);
  return { ok: false, error: "الرمز غير صحيح" };
}

async function bumpTotpFail(userId: string): Promise<void> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpFailCount: true } });
  const n = (user?.totpFailCount ?? 0) + 1;
  await db.user.update({
    where: { id: userId },
    data: { totpFailCount: n, ...(n >= LOCK_AFTER_FAILS ? { totpLockUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } : {}) },
  });
}

/** إيقاف التحقق بخطوتين — يتطلب كلمة مرور (يُسحب التأكيد في المسار) */
export async function disableTotp(userId: string): Promise<void> {
  await db.$transaction([
    db.backupCode.deleteMany({ where: { userId } }),
    db.user.update({
      where: { id: userId },
      data: { totpSecretEnc: null, totpEnabledAt: null, totpLastCodeHash: null, totpFailCount: 0, totpLockUntil: null },
    }),
  ]);
}
