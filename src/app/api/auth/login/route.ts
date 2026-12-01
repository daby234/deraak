import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyLoginPassword } from "@/lib/auth/password";
import { findUserByIdentifier, publicUser } from "@/lib/auth/identity";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail, clearSessionCookie } from "@/lib/auth/session";
import { limitKeyedSharedStrict, recordAuthAttempt, identifierHash } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { issueTotpChallenge } from "@/lib/auth/totp-service";
import { mfaRequirement } from "@/lib/auth/mfa-policy";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/**
 * تسجيل الدخول اليدوي — معرف مستخدم أو هاتف موثق + كلمة مرور.
 * الضمانات:
 * - رسالة فشل واحدة موحدة لأسباب كلها: لا تعداد للمستخدمين ولا تمييز
 *   «المعرف موجود وكلمة المرور خاطئة» عن «المعرف غير موجود».
 * - حجب تدريجي: 5 فشلات/15 دقيقة لكل معرف + 20 فشلة/ساعة لكل اتصال.
 * - كل دخول ينشئ جلسة جديدة (تدوير)، والقديمة تبقى حتى خروجها الصريح.
 * - الحظر: لا جلسة جديدة للمحظور — مع إشارة عامة لمسار الاعتذار دون تفاصيل.
 * - المعلّق: يدخل بوضع مقيد (قراءة + اعتذار) — الحالة تعود مع المستخدم.
 */

const bodySchema = z.object({
  identifier: z.string().trim().min(3, "أدخل معرف الدخول أو الرقم الهاتفي الموثق").max(80),
  password: z.string().min(1, "أدخل كلمة المرور").max(128),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

  // حظر IP إشرافي — يرد العنوان المحظور عند الباب قبل أي معالجة
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  // سقف لكل اتصال معروف — 20/ساعة يمنع تخمين كلمات المرور من مصدر واحد.
  // v3.4.6 — خلية مشتركة ذرية عبر القاعدة (صارمة): تتفق العمليات على العد
  // نفسه، وتعطل الخلفية يرفض آمناً 503 — لا عدّاد لكل عملية ولا سقف مفتوح.
  // العملاء المجهولو الهوية (بلا وكيل موثوق) يتشاركون سقفاً أعلى واسعاً (100/ساعة)
  // بدل سقف واحد ضيق — فلا يُحجب مستخدم بريء بفعل جارٍ من مصدر مجهول آخر،
  // بينما تبقى الحماية الأساسية ضد التخمين عدّاد المعرف الدائم (LoginAttempt).
  const ipLimit = await limitKeyedSharedStrict(
    ipH ? `login-ip:${ipH}` : "login-ip:deployment-unknown",
    ipH ? 20 : 100,
    3_600_000
  );
  if (ipLimit.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(ipLimit.retryAfterSec ?? 30) } }
    );
  }
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: `محاولات دخول كثيرة — انتظر ${Math.ceil((ipLimit.retryAfterSec ?? 3600) / 60)} دقيقة` },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec ?? 3600) } }
    );
  }

  const identH = await identifierHash(parsed.data.identifier);
  // الفحص يحصي الفشلات المسجلة سابقاً فقط — النجاح الحالي لا يُحجب بنجاحه نفسه
  const priorFails = await db.loginAttempt.count({
    where: { identifierHash: identH, success: false, failReason: { not: "rate-limited" }, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } },
  });
  if (priorFails >= 5) {
    await recordAuthAttempt({ req, kind: "login", identifier: parsed.data.identifier, success: false, failReason: "rate-limited" });
    return NextResponse.json(
      { error: "محاولات فاشلة متكررة — انتظر 15 دقيقة ثم أعد المحاولة" },
      { status: 429, headers: { "Retry-After": "900" } }
    );
  }

  const user = await findUserByIdentifier(parsed.data.identifier);
  const ok = await verifyLoginPassword(parsed.data.password, user?.passwordHash);
  if (!user || !ok) {
    await recordAuthAttempt({ req, kind: "login", identifier: parsed.data.identifier, success: false, failReason: user ? "bad-password" : "no-user", userId: user?.id ?? null });
    return NextResponse.json(
      { error: "بيانات الدخول غير صحيحة — تحقق من المعرف وكلمة المرور" },
      { status: 401 }
    );
  }

  if (user.status === "banned") {
    await recordAuthAttempt({ req, kind: "login", identifier: parsed.data.identifier, success: false, failReason: "banned", userId: user.id });
    return NextResponse.json(
      {
        error: "هذا الحساب غير متاح حالياً بعد مراجعة إشرافية — إن كنت صاحبه يمكنك تقديم اعتذار من شاشة الدخول",
        banned: true,
      },
      { status: 403 }
    );
  }

  // ═══ v3.3.5 — التحقق بخطوتين إلزامي لحسابات الإشراف: لا جلسة بلا عامل ثانٍ ═══
  // بلا تفعيل بعد → تدفق تهيئة فوري (QR + تأكيد) ثم الجلسة؛ مفعّل → رمز تحدٍّ للرمز الثاني.
  const mfa = mfaRequirement(user);
  if (mfa) {
    if (mfa === "setup") {
      const setupToken = await issueTotpChallenge(user.id, "setup");
      return clearSessionCookie(NextResponse.json({ needsTotpSetup: true, setupToken, user: publicUser(user) }));
    }
    const challengeToken = await issueTotpChallenge(user.id, "verify");
    return clearSessionCookie(NextResponse.json({ needs2fa: true, challengeToken, user: publicUser(user) }));
  }

  const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"));
  await recordAuthAttempt({ req, kind: "login", identifier: parsed.data.identifier, success: true, userId: user.id });
  return setSessionCookie(NextResponse.json({ user: publicUser(user) }), token);
}
