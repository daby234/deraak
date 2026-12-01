import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { verifyPassword, checkPasswordPolicy, type PasswordPolicy } from "./password";
import { limitKeyedShared, limitKeyedSharedStrict, peekKeyedShared, peekKeyedSharedStrict, recordAuthAttempt } from "./rate-limit";
import { clientIpFrom, ipHash, encryptIp } from "./ip";
import { hashSessionToken } from "./session";
import { writeAudit } from "./audit";

/**
 * بوابة المالك — v3.3.9: رئيس مصادقة مستقل بلا صف User ولا جلسة مستخدم.
 *
 * لماذا رئيس مستقل ولا حساب «admin» إضافي؟ حسابات الإشراف البشرية تتطلب TOTP
 * مفعلاً وضمان mfaVerifiedAt خادمياً على كل جلسة (v3.3.7) — وإنشاء حساب إشرافي
 * «نظامي» بعامل ثانٍ مزوّر يعني إما كسر هذا الضمان أو تزوير سجل الحسابات.
 * المالك بدل ذلك يعتمد قناة ضمان مكافئة الصرامة وموثقة بمعزل عنها:
 * - كلمة مرور Argon2id بنفس معاملات OWASP المستخدمة للحسابات (زمن-ثابتة).
 * - عدادات فشل مشتركة عبر القاعدة (نفس خلية v3.3.7 الذرية): بصمة الاعتماد +
 *   المصدر IP + سقف عام — تعمل حتى مع IP مجهول، ولا قيمة خام في أي مفتاح.
 * - جلسة خادمية قابلة للإبطال: رمز 256 بت، يُخزَّن sha256 حصراً، كوكي HttpOnly
 *   SameSite=Lax Secure، صلاحية مطلقة 12 ساعة + مهلة خمول 4 ساعات (v3.4.0 —
 *   OWNER_SESSION_IDLE_HOURS)، وإبطال كامل عند تغيير الكلمة.
 * - سجل تدقيق مخصص OwnerAuditLog لكل دخول/فشل/خروج/تغيير كلمة/استعادة —
 *   بلا أسرار: بصمة الاعتماد عدّ لا تحقق، ولا رموز جلسات ولا كلمات خام.
 *
 * الإيماءة الخفية (خمس نقرات على الشعار) ليست حدوداً أمنية ولا تُذكر في العميل
 * إلا كفتاح نافذة إدخال — الإذن الحقيقي يتحقق خادمياً في كل مسار إشرافي.
 * الإسناد لمرة واحدة عبر scripts/owner-setup.sh (CLI خاص) — لا إعداد عام ولا
 * كلمة افتراضية؛ بعده الإعداد معطل نهائياً حتى استعادة خادمية متعمدة موثقة.
 */

export const OWNER_COOKIE = "deraak_owner";
const ownerTtl = Number(process.env.OWNER_SESSION_TTL_HOURS ?? "12");
const OWNER_TTL_HOURS = Number.isFinite(ownerTtl) && ownerTtl > 0 ? Math.max(1, Math.floor(ownerTtl)) : 12;
const OWNER_TTL_MS = OWNER_TTL_HOURS * 3_600_000;
/** v3.4.0 — مهلة خمول فوق الصلاحية المطلقة: جلسة بلا أي نشاط أطول من الحد
 *  تُبطل صراحةً وتُوثق عند أول استخدام بعدها (أرشد لحساب يرى تقارير ضحايا).
 *  الصلاحية المطلقة 12 ساعة تبقى السقف؛ الخمول الافتراضي 4 ساعات
 *  (OWNER_SESSION_IDLE_HOURS لتغييره). */
const OWNER_IDLE_HOURS_RAW = Number(process.env.OWNER_SESSION_IDLE_HOURS ?? "4");
// قيم كسرية مسموحة (تمارين اختبار بمهلات ثوانٍ) — القيمة غير الصالحة/صفر تعود للافتراضي
const OWNER_IDLE_HOURS =
  Number.isFinite(OWNER_IDLE_HOURS_RAW) && OWNER_IDLE_HOURS_RAW > 0 ? OWNER_IDLE_HOURS_RAW : 4;
const OWNER_IDLE_MS = OWNER_IDLE_HOURS * 3_600_000;

/** سقوف عدادات الفشل المشتركة — بصمة الاعتماد أضيقها، والمصدر أرحب منها،
 *  والسقف العام يصدّ التوزيع. العدّ عند الفشل حصراً — النجاح يترك العدادات. */
const CRED_FAIL_MAX = 8;
const IP_FAIL_MAX = 20;
const GLOBAL_FAIL_MAX = 50;
const FAIL_WINDOW = 15 * 60_000;

const ownerCookieBase = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

/** بصمة الاعتماد المقدم — sha256 للعدّ حصراً (المقارنة الحقيقية زمن-ثابتة في Argon2) */
function credentialFingerprint(password: string): string {
  return createHash("sha256").update(`ownercred:${password.normalize("NFKC")}`).digest("hex").slice(0, 32);
}

/** حساب المالك الوحيد — null يعني غير مُسند (بوابة بلا هدف، تُرفض رفضاً عاماً) */
export async function ownerAccount() {
  return db.ownerAccount.findFirst({ orderBy: { createdAt: "asc" } });
}

export interface OwnerLoginVerdict {
  status: "ok" | "wrong" | "blocked" | "unavailable";
  retryAfterSec?: number;
}

/** كتابة حدث في سجل تدقيق المالك — لا أسرار في meta إطلاقاً */
export async function ownerAudit(input: {
  req?: NextRequest | Request;
  action: string;
  ok?: boolean;
  meta?: Record<string, unknown>;
}): Promise<void> {
  try {
    const ip = input.req ? clientIpFrom(input.req) : "unknown";
    const [h, enc] = await Promise.all([ipHash(ip), encryptIp(ip)]);
    await db.ownerAuditLog.create({
      data: {
        action: input.action,
        ok: input.ok ?? true,
        metaJson: JSON.stringify(input.meta ?? {}),
        ipHash: h,
        ipEnc: enc,
      },
    });
  } catch {
    /* التدقيق تحسيني أمنياً — تعثره لا يمنع المسار */
  }
}

/** فحص حواجز الدخول — v3.4.0: العدادات الصارمة fail-closed؛ تعطل الخلفية
 *  المشتركة المعلنة يعيد unavailable بدل تخفيض صامت قابل للتجاوز عبر النسخ. */
async function ownerLoginBlocked(
  password: string,
  ip: string
): Promise<{ blocked: boolean; unavailable: boolean }> {
  const cred = await peekKeyedSharedStrict(`owner-fail:k:${credentialFingerprint(password)}`, CRED_FAIL_MAX, FAIL_WINDOW);
  const global = await peekKeyedSharedStrict(`owner-fail:global`, GLOBAL_FAIL_MAX, FAIL_WINDOW);
  if (cred.unavailable || global.unavailable) return { blocked: false, unavailable: true };
  if (!cred.allowed || !global.allowed) return { blocked: true, unavailable: false };
  if (ip && ip !== "unknown") {
    const ipV = await peekKeyedSharedStrict(`owner-fail:ip:${ip}`, IP_FAIL_MAX, FAIL_WINDOW);
    if (ipV.unavailable) return { blocked: false, unavailable: true };
    if (!ipV.allowed) return { blocked: true, unavailable: false };
  }
  return { blocked: false, unavailable: false };
}

async function tickOwnerFails(password: string, ip: string): Promise<void> {
  await limitKeyedSharedStrict(`owner-fail:k:${credentialFingerprint(password)}`, CRED_FAIL_MAX, FAIL_WINDOW);
  await limitKeyedSharedStrict(`owner-fail:global`, GLOBAL_FAIL_MAX, FAIL_WINDOW);
  if (ip && ip !== "unknown") {
    await limitKeyedSharedStrict(`owner-fail:ip:${ip}`, IP_FAIL_MAX, FAIL_WINDOW);
  }
}

/** أطول مهلة انتظار بين العدادات الثلاثة — لرد 429 صادق */
async function ownerRetryAfter(password: string, ip: string): Promise<number> {
  const windows: number[] = [FAIL_WINDOW];
  for (const [key, max] of [
    [`owner-fail:k:${credentialFingerprint(password)}`, CRED_FAIL_MAX],
    [`owner-fail:global`, GLOBAL_FAIL_MAX],
  ] as const) {
    const v = await peekKeyedShared(key, max, FAIL_WINDOW);
    if (!v.allowed && v.retryAfterSec) windows.push(v.retryAfterSec * 1000);
  }
  if (ip && ip !== "unknown") {
    const v = await peekKeyedShared(`owner-fail:ip:${ip}`, IP_FAIL_MAX, FAIL_WINDOW);
    if (!v.allowed && v.retryAfterSec) windows.push(v.retryAfterSec * 1000);
  }
  return Math.max(...windows.map((w) => Math.ceil(w / 1000)));
}

/**
 * تحقق دخول المالك — يُستدعى من /api/owner/auth ومن تغيير كلمة المرور.
 * الحجب يُفحص قبل أي عمل مكلف؛ الفشل يُحصى بالطبقات الثلاث ويُدقَّق؛ النجاح
 * يوثَّق. لا فرق في الرد بين «غير مُسند» و«كلمة خاطئة» — لا تعداد حالة.
 */
export async function verifyOwnerLogin(req: NextRequest, password: string, opts?: { deferSuccessAudit?: boolean }): Promise<OwnerLoginVerdict> {
  const ip = clientIpFrom(req);
  const gate = await ownerLoginBlocked(password, ip);
  if (gate.unavailable) {
    await ownerAudit({ req, action: "owner-login", ok: false, meta: { note: "rate-backend-unavailable" } });
    return { status: "unavailable", retryAfterSec: 60 };
  }
  if (gate.blocked) {
    await ownerAudit({ req, action: "owner-login", ok: false, meta: { blocked: true } });
    return { status: "blocked", retryAfterSec: await ownerRetryAfter(password, ip) };
  }
  const account = await ownerAccount();
  if (!account) {
    // بوابة بلا هدف — التلغيم يُحصى في السقف العام حتى لا تُخمَّن حالة الإسناد
    await limitKeyedShared(`owner-fail:global`, GLOBAL_FAIL_MAX, FAIL_WINDOW);
    await ownerAudit({ req, action: "owner-login", ok: false, meta: { note: "not-provisioned" } });
    return { status: "wrong" };
  }
  const ok = await verifyPassword(password, account.passwordHash);
  if (!ok) {
    await tickOwnerFails(password, ip);
    await ownerAudit({ req, action: "owner-login-fail", ok: false });
    await recordAuthAttempt({ req, kind: "owner", identifier: "owner-gate", success: false, failReason: "bad-password" });
    return { status: "wrong" };
  }
  if (!opts?.deferSuccessAudit) {
    await ownerAudit({ req, action: "owner-login" });
    await recordAuthAttempt({ req, kind: "owner", identifier: "owner-gate", success: true });
  }
  return { status: "ok" };
}

/** إنشاء جلسة مالك جديدة — الرمز الخام يعود للمُلحِق بالكوكي وحده */
export async function createOwnerSession(req: NextRequest, accountId: string, opts?: { mfaVerified?: boolean }): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const ip = clientIpFrom(req);
  await db.ownerSession.create({
    data: {
      tokenHash: hashSessionToken(token),
      ownerId: accountId,
      expiresAt: new Date(Date.now() + OWNER_TTL_MS),
      ipHash: await ipHash(ip),
      userAgent: (req.headers.get("user-agent") ?? "").slice(0, 180) || null,
      mfaVerifiedAt: opts?.mfaVerified ? new Date() : null,
    },
  });
  return token;
}

export interface OwnerPrincipal {
  accountId: string;
  sessionId: string;
  label: string;
  mfaEnabled: boolean;
  mfaVerifiedAt: Date | null;
}

/** قراءة جلسة المالك من الكوكي — null لكل: بلا كوكي / منتهية / مُبطلّة */
export async function ownerFromRequest(req: NextRequest): Promise<OwnerPrincipal | null> {
  const token = req.cookies.get(OWNER_COOKIE)?.value ?? "";
  if (!token) return null;
  const session = await db.ownerSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { owner: true },
  });
  if (!session) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() < Date.now()) return null;
  if (session.owner.totpEnabledAt && !session.mfaVerifiedAt) return null;
  // v3.4.0 — مهلة الخمول: بلا أي نشاط أطول من OWNER_SESSION_IDLE_HOURS تُبطل
  // الجلسة صراحةً وتُوثق، بدل السماح لها بالاستمرار حتى السقف المطلق كاملاً.
  if (Date.now() - session.lastSeenAt.getTime() > OWNER_IDLE_MS) {
    await db.ownerSession
      .update({ where: { id: session.id }, data: { revokedAt: new Date() } })
      .catch(() => undefined);
    await ownerAudit({ action: "owner-session-expired", ok: false, meta: { note: "idle-timeout", sessionId: session.id } });
    return null;
  }
  db.ownerSession
    .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined);
  return { accountId: session.ownerId, sessionId: session.id, label: session.owner.label, mfaEnabled: Boolean(session.owner.totpEnabledAt), mfaVerifiedAt: session.mfaVerifiedAt };
}

/** إلحاق كوكي جلسة المالك على الاستجابة */
export function setOwnerCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(OWNER_COOKIE, token, { ...ownerCookieBase, maxAge: Math.floor(OWNER_TTL_MS / 1000) });
  return res;
}

/** حذف كوكي جلسة المالك (بعد إبطالها خادمياً) */
export function clearOwnerCookie(res: NextResponse): NextResponse {
  res.cookies.set(OWNER_COOKIE, "", { ...ownerCookieBase, maxAge: 0 });
  return res;
}

/** إبطال جلسة واحدة برمزها الخام (الخروج) */
export async function revokeOwnerSessionByToken(token: string): Promise<void> {
  await db.ownerSession
    .updateMany({ where: { tokenHash: hashSessionToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
}

/** إبطال كل جلسات المالك — عند تغيير كلمة المرور أو الاستعادة */
export async function revokeAllOwnerSessions(accountId: string): Promise<void> {
  await db.ownerSession
    .updateMany({ where: { ownerId: accountId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/**
 * سياسة كلمة مرور المالك — أصرم من سياسة المستخدمين: 12 محرفاً على الأقل
 * (فوق أساس 10 العام) وفئتان على الأقل. لا فحص «لا يحوي المعرف» هنا —
 * «owner» كلمة عامة لا معرف دخول حقيقي، وحجزها يرفض كلمات قوية بلا مبرر.
 */
export function checkOwnerPasswordPolicy(password: string): PasswordPolicy {
  const base = checkPasswordPolicy(password);
  if (!base.ok) return base;
  if (password.length < 12) {
    return { ok: false, error: "كلمة مرور المالك 12 محرفاً على الأقل" };
  }
  return { ok: true };
}
