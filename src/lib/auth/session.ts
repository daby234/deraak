import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import type { User } from "@prisma/client";
import { db } from "@/lib/db";
import { configuredPublicOrigins } from "@/lib/auth/deploy-config";
import { mfaRequirement } from "@/lib/auth/mfa-policy";

/**
 * جلسات الدخول — كوكي HttpOnly SameSite=Lax حصراً. لا رموز مصادقة في localStorage.
 * الضمانات:
 * - الرمز عشوائي 256 بت، يعيش في كوكي HttpOnly لا تقرأه أي سكربت.
 * - الخادم يخزن sha256 للرمز فقط — تسريب القاعدة لا يكشف الجلسات.
 * - صلاحية مطلقة 14 يوماً، تدوير عند كل دخول، وإبطال صريح عند الخروج/الحظر.
 * - الجلسات القديمة (قبل v3.3، بلا انتهاء) تُعدّ منتهية فوراً — مسار الاستعادة متاح.
 * - المستخدم المحظور (banned) تُبطل كل جلساته ولا يفتح جلسة جديدة؛ المعلّق
 *   (suspended) يبقى مسجل الدخول للقراءة والاعتذار فقط — يفرضه guard الواجهات.
 */

export const SESSION_COOKIE = "deraak_session";
export const SESSION_TTL_DAYS = 14;
const SESSION_TTL_MS = SESSION_TTL_DAYS * 86_400_000;

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const cookieBase = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

/** إنشاء جلسة جديدة وإرجاع الرمز الخام (يُوضع في كوكي عبر setSessionCookie).
 *  opts.mfaVerified: يُضبط مؤشر mfaVerifiedAt الخادمي حصراً بعد نجاح تحقق TOTP
 *  فعلي (verify/confirm) — لا يستدعيه أي مسار كلمة-مرور-فقط أو Google مباشرة. */
export async function createSessionForUser(
  userId: string,
  ipHash: string | null,
  userAgent: string | null,
  opts?: { mfaVerified?: boolean }
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.userSession.create({
    data: {
      tokenHash: hashSessionToken(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      ipHash,
      userAgent: userAgent ? userAgent.slice(0, 180) : null,
      mfaVerifiedAt: opts?.mfaVerified ? new Date() : null,
    },
  });
  return token;
}

export interface CurrentSession {
  user: User;
  sessionId: string;
  /** مؤشر خادمي: هل أنجزت هذه الجلسة تحقق عامل ثانٍ فعلي؟ — ضبطه خادمي حصراً */
  mfaVerifiedAt: Date | null;
}

/** قراءة الجلسة من الكوكي — تعيد null لكل: بلا كوكي / منتهية / مُبطلّة / محظور */
export async function currentUser(req: NextRequest): Promise<CurrentSession | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (!token) return null;
  const session = await db.userSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: true },
  });
  if (!session) return null;
  if (session.revokedAt) return null;
  if (!session.expiresAt || session.expiresAt.getTime() < Date.now()) return null;
  if (session.user.status === "banned") return null;
  // A pre-enrollment/legacy password-only session cannot bypass an enabled factor.
  if (mfaRequirement(session.user) && !session.mfaVerifiedAt) return null;
  db.userSession
    .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined);
  return { user: session.user, sessionId: session.id, mfaVerifiedAt: session.mfaVerifiedAt };
}

/** إلحاق كوكي الجلسة على الاستجابة */
export function setSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, { ...cookieBase, maxAge: SESSION_TTL_DAYS * 86_400 });
  return res;
}

/** حذف كوكي الجلسة (بعد إبطالها خادمياً) */
export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE, "", { ...cookieBase, maxAge: 0 });
  return res;
}

/** إبطال جلسة واحدة (الخروج / تدوير الدخول) */
export async function revokeSessionByToken(token: string): Promise<void> {
  await db.userSession
    .updateMany({ where: { tokenHash: hashSessionToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
}

/** إبطال كل جلسات المستخدم — عند الحظر أو تغيير كلمة المرور أو تفعيل/إيقاف MFA */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await db.userSession
    .updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** إبطال كل جلسات المستخدم ما عدا الجلسة الحالية — عند إيقاف MFA مثلاً:
 *  الجلسة الحالية عرفت صاحبها للتو بإثبات ثانٍ (كلمة مرور/رمز) فتبقى للقراءة،
 *  وكل الجلسات الأخرى القديمة تموت فوراً. */
export async function revokeOtherUserSessions(userId: string, keepSessionId: string): Promise<void> {
  await db.userSession
    .updateMany({ where: { userId, id: { not: keepSessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
}

/**
 * هل ثقة الوكيل مضبوطة في هذا النشر؟ — TRUSTED_PROXIES (CIDR) أو TRUSTED_PROXY_COUNT>0.
 * تُستخدم هنا لقرار قبول x-forwarded-host، وللطبقات الأخرى (clientIpFrom نفس المنطق).
 */
export function proxyTrustConfigured(): boolean {
  const cidr = (process.env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (cidr.length > 0) return true;
  return Math.max(0, Math.floor(Number(process.env.TRUSTED_PROXY_COUNT ?? "0"))) > 0;
}

/**
 * حماية CSRF (v3.3.7 — إعادة بناء بعد التدقيق، ومجددة في v3.4.5):
 * - Origin موجود: يقارن ضد قائمة مرشحين موثوقين حصراً:
 *   1) الأصول الموثوقة من النشر APP_PUBLIC_ORIGIN / APP_PUBLIC_ORIGINS — معها
 *      مقارنة كاملة scheme+host+port، وبوجودها تصبح سياسة صريحة حصراً:
 *      لا fallback مطابقة Host يتجاوز الأصل المعلن إطلاقاً (v3.4.5)، وhttp
 *      على أصل https مُعلَن يُرفض (إسقاط scheme = هجوم downgrade).
 *   2) بلا أصول معلنة (نشر بلا سياسة صريحة): Host كما وصل لهذه العملية
 *      (من الوكيل الموثوق أو الاتصال المباشر)، وآخر حلبة في x-forwarded-host
 *      حصراً عند ضبط ثقة الوكيل — آخر مدخل هو ما كتبه الوكيل الموثوق الذي
 *      أمامنا مباشرة؛ أقصى اليسار قابل للزروع من العميل فلا يُوثق به أبداً.
 * - Origin مفقود (v3.4.0 — السياسة الصارمة افتراضياً): المتصفح يرسل Origin على
 *   كل طلب متغيّر الحالة، فغيابه يعني عميل غير متصفح — يُرفض إلا باستثناء صريح
 *   (مسار مفتاح الخادم داخل authorizePanel حيث لا كوكي يجري أصلاً) أو استبعاد
 *   معلن بالبيئة CSRF_REQUIRE_ORIGIN=0. لم يعد «السماح الصامت» افتراضياً.
 * - Origin تالف أو بلا scheme («null» من iframe معزول) → رفض.
 * - x-forwarded-host من عميل متصل مباشرة (بلا وكيل موثوق) يُتجاهل كلياً.
 */
export function sameOriginOk(
  req: NextRequest,
  opts?: { allowMissingOrigin?: boolean }
): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    if (opts?.allowMissingOrigin) return true;
    return process.env.CSRF_REQUIRE_ORIGIN === "0";
  }
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
    if (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") return false;
  } catch {
    return false;
  }
  const originKey = `${originUrl.protocol}//${originUrl.host.toLowerCase()}`;

  // سياسة الأصل الصريحة — مطابقة كاملة صارمة (scheme+host+port) حصراً
  const configured = configuredPublicOrigins();
  if (configured.length > 0) return configured.includes(originKey);

  // نشر بلا سياسة أصل معلنة — مطابقة Host-of-record (الوكيل الموثوق/الاتصال المباشر)
  const candidates = new Set<string>();
  const host = req.headers.get("host");
  if (host) candidates.add(host.trim().toLowerCase());

  if (proxyTrustConfigured()) {
    const forwardedHost = req.headers.get("x-forwarded-host");
    if (forwardedHost) {
      const parts = forwardedHost
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean);
      if (parts.length > 0) candidates.add(parts[parts.length - 1].toLowerCase());
    }
  }
  return candidates.has(originUrl.host.toLowerCase());
}

/** رد CSRF موحد — يُستخدم أول كل نقطة النهاية المتغيّرة */
export function csrfFail(): NextResponse {
  return NextResponse.json({ error: "طلب مرفوض — الأصل غير مطابق" }, { status: 403 });
}
