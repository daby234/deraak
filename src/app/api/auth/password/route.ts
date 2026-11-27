import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword, checkPasswordPolicy } from "@/lib/auth/password";
import { normalizeContact, publicUser } from "@/lib/auth/identity";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail, revokeAllUserSessions, currentUser } from "@/lib/auth/session";
import { limitKeyedSharedStrict, recordAuthAttempt, identifierHash } from "@/lib/auth/rate-limit";
import { issueCode, verifyAndConsumeCode } from "@/lib/auth/codes";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * استعادة كلمة المرور — رمز تحقق يُرسل إلى التواصل الموثق (هاتف عبر موفر SMS
 * المهيأ، أو بريد في وضع عرض العرض الحالي). ضد التعداد:
 * - طلب الرمز يرد دائماً بنفس الرسالة العامة سواء وُجد الحساب أو لا.
 * - التأكيد برسالة فشل موحدة (لا تمييز رمز خاطئ عن معرف غير موجود).
 * - عند النجاح: كلمة مرور جديدة + إبطال كل الجلسات + دخول جديد بجلسة مطوّرة.
 */

const GENERIC = { error: "إن كان الحساب موجوداً ببيانات استعادة صحيحة فستصلك خطوات الاستعادة — تحقق أيضاً من سجل الخادم في بيئة العرض" };

const bodySchema = z.object({
  intent: z.enum(["request", "confirm"]),
  identifier: z.string().trim().min(3).max(80).optional(),
  code: z.string().trim().max(10).optional(),
  newPassword: z.string().max(128).optional(),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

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
  const { intent } = parsed.data;

  // ===== طلب رمز استعادة =====
  if (intent === "request") {
    const identifier = (parsed.data.identifier ?? "").trim();
    if (identifier.length < 3) return NextResponse.json(GENERIC);
    const identH = await identifierHash(identifier);
    // v3.4.6 — خلية مشتركة صارمة: تعطل الخلفية يرفض آمناً بلا سقف مفتوح
    const limit = await limitKeyedSharedStrict(`reset-req:${identH}`, 3, 3_600_000);
    if (limit.unavailable) {
      return NextResponse.json(
        { ...GENERIC },
        { status: 503, headers: { "Retry-After": String(limit.retryAfterSec ?? 30) } }
      );
    }
    if (!limit.allowed) {
      await recordAuthAttempt({ req, kind: "reset", identifier, success: false, failReason: "rate-limited" });
      return NextResponse.json({ ...GENERIC }, { status: 429 });
    }

    const user = await db.user.findFirst({
      where: {
        OR: [{ username: identifier.toLowerCase() }, { contact: identifier.replace(/[\s()-]/g, "") }],
      },
    });
    if (!user || !user.contact) {
      await recordAuthAttempt({ req, kind: "reset", identifier, success: false, failReason: "no-contact" });
      return NextResponse.json({ ok: true, ...GENERIC }); // نفس الرد بلا تعداد
    }
    try {
      await issueCode("password-reset", user.contact, user.contact, user.contactType === "phone" ? "phone" : "email");
      await recordAuthAttempt({ req, kind: "reset", identifier, success: true, userId: user.id });
      return NextResponse.json({ ok: true, hint: "أُرسل رمز الاستعادة إلى وسيلة التواصل الموثقة على الحساب" });
    } catch {
      // موفر SMS غير مهيأ — صادقون: نوضح بدل ادعاء النجاح
      return NextResponse.json(
        { error: "قناة إرسال الرموز غير مهيأة في هذا النشر — توثيق الربط في دليل الإعداد (docs/AUTH-SETUP.md)" },
        { status: 503 }
      );
    }
  }

  // ===== تأكيد الاستعادة =====
  const identifier = (parsed.data.identifier ?? "").trim();
  const code = (parsed.data.code ?? "").trim();
  const newPassword = parsed.data.newPassword ?? "";
  if (!identifier || code.length !== 6 || !newPassword) {
    return NextResponse.json({ error: "بيانات الاستعادة ناقصة" }, { status: 400 });
  }
  const identH2 = await identifierHash(identifier);
  // v3.4.6 — خلية مشتركة صارمة لتخمين رمز الاستعادة: العطل يرفض مغلقًا
  const confirmLimit = await limitKeyedSharedStrict(`reset-confirm:${identH2}`, 8, 3_600_000);
  if (confirmLimit.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(confirmLimit.retryAfterSec ?? 30) } }
    );
  }
  if (!confirmLimit.allowed) {
    return NextResponse.json({ error: "محاولات كثيرة — انتظر ساعة أو ابدأ طلب رمز من جديد" }, { status: 429 });
  }

  const user = await db.user.findFirst({
    where: {
      OR: [{ username: identifier.toLowerCase() }, { contact: identifier.replace(/[\s()-]/g, "") }],
    },
  });
  if (!user) {
    await recordAuthAttempt({ req, kind: "reset", identifier, success: false, failReason: "no-user" });
    return NextResponse.json({ error: "لا يمكن التحقق من هذه البيانات — تأكد من الرمز والمعرف" }, { status: 403 });
  }

  const result = await verifyAndConsumeCode("password-reset", user.contact!, code);
  if (!result.ok) {
    await recordAuthAttempt({ req, kind: "reset", identifier, success: false, failReason: result.reason, userId: user.id });
    return NextResponse.json({ error: "لا يمكن التحقق من هذه البيانات — تأكد من الرمز والمعرف" }, { status: 403 });
  }

  const policy = checkPasswordPolicy(newPassword, user.username ?? undefined);
  if (!policy.ok) return NextResponse.json({ error: policy.error }, { status: 400 });

  const passwordHash = await hashPassword(newPassword);
  await db.user.update({ where: { id: user.id }, data: { passwordHash } });
  await revokeAllUserSessions(user.id); // كل الجلسات القديمة تموت فوراً
  await writeAudit({ req, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "password-reset", ipMasked: undefined } });

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"));
  await recordAuthAttempt({ req, kind: "reset", identifier, success: true, userId: user.id });
  return setSessionCookie(NextResponse.json({ user: publicUser(user) }), token);
}

// ===== تغيير كلمة المرور لمستخدم مسجل الدخول =====

const changeSchema = z.object({
  currentPassword: z.string().max(128).optional(),
  newPassword: z.string().min(1).max(128),
});

/** تغيير كلمة المرور — يتطلب الحالية (حسابات Google بلا كلمة مرور تضبط أولى كلمة) */
export async function PUT(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = changeSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });

  const { user } = current;
  if (user.passwordHash) {
    const okCurrent = await verifyPassword(parsed.data.currentPassword ?? "", user.passwordHash);
    if (!okCurrent) return NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة" }, { status: 403 });
  }
  const policy = checkPasswordPolicy(parsed.data.newPassword, user.username ?? undefined);
  if (!policy.ok) return NextResponse.json({ error: policy.error }, { status: 400 });

  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.newPassword) } });
  await revokeAllUserSessions(user.id);
  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"));
  await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "password-change" } });
  return setSessionCookie(NextResponse.json({ user: publicUser({ ...user, passwordHash: "changed" } as typeof user) }), token);
}
