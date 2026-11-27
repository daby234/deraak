import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { normalizeContact } from "@/lib/auth/identity";
import { issueCode, verifyAndConsumeCode } from "@/lib/auth/codes";
import { limitKeyed } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * توثيق ملكية رقم الهاتف — شرط الدخول بالهاتف لاحقاً:
 * - POST {intent:"request", phone} → رمز 6 أرقام عبر موفر SMS المهيأ
 *   (وضع العرض الحالي: يطبع الخادم الرمز في سجله فقط — لا يُعاد للعميل).
 * - POST {intent:"verify", code} → يثبت الملكية (phoneVerifiedAt).
 * الرقم يُحفظ مرة واحدة على الحساب (contact) مع تمييز نوعه — تغييره يتطلب
 * توثيقاً من جديد للرقم الجديد.
 */

const requestSchema = z.object({ intent: z.literal("request"), phone: z.string().trim().min(7).max(30) });
const verifySchema = z.object({ intent: z.literal("verify"), code: z.string().trim().length(6) });

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });
  const { user } = current;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);

  // ===== طلب رمز التوثيق =====
  const reqParsed = requestSchema.safeParse(body);
  if (reqParsed.success) {
    const phoneLimit = limitKeyed(`phone-req:${user.id}`, 3, 10 * 60_000);
    const ipLimit = limitKeyed(`phone-req-ip:${ipH ?? "unknown"}`, 8, 3_600_000);
    if (!phoneLimit.allowed || !ipLimit.allowed) {
      return NextResponse.json({ error: "طلبات رموز كثيرة — انتظر قليلاً ثم أعد المحاولة" }, { status: 429 });
    }
    const c = normalizeContact(reqParsed.data.phone);
    if (!c.ok || c.contactType !== "phone") {
      return NextResponse.json({ error: "أدخل رقم هاتف صحيح (7 إلى 15 رقماً)" }, { status: 400 });
    }
    // الرقم مرتبط بحساب آخر؟ لا نكشف وجوده — رسالة واحدة محايدة مع منع الربط
    const taken = await db.user.findFirst({ where: { contact: c.contact, id: { not: user.id } }, select: { id: true } });
    if (taken) {
      return NextResponse.json({ error: "لا يمكن توثيق هذا الرقم على هذا الحساب — جرّب رقماً آخر" }, { status: 409 });
    }
    try {
      const sent = await issueCode("phone-verify", c.contact, c.contact, "phone", user.id); // v3.6.1 — مرتبط بهذا الحساب
      return NextResponse.json({ ok: true, phone: c.contact, sentHint: sent.sentHint });
    } catch {
      return NextResponse.json(
        { error: "قناة إرسال الرموز غير مهيأة في هذا النشر — في وضع العرض يظهر الرمز في سجل الخادم (docs/AUTH-SETUP.md)" },
        { status: 503 }
      );
    }
  }

  // ===== تأكيد الرمز =====
  const verParsed = verifySchema.safeParse(body);
  if (verParsed.success) {
    const verifyLimit = limitKeyed(`phone-ver:${user.id}`, 8, 10 * 60_000);
    if (!verifyLimit.allowed) {
      return NextResponse.json({ error: "محاولات كثيرة — اطلب رمزاً جديداً بعد قليل" }, { status: 429 });
    }
    // v3.6.1 — ننظر حصراً لرموز هذا الحساب (ربط المالك): رمز مستخدم آخر لنفس
    // الرقم لا يُرى ولا يُعكِّس؛ والمعرّف من رمز صاحب الجلسة نفسه لا من آخر رمز عام.
    const pending = await db.verificationCode.findFirst({
      where: { purpose: "phone-verify", userId: user.id, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    const identifier = pending?.identifier ?? "";
    const result = await verifyAndConsumeCode("phone-verify", identifier, verParsed.data.code, user.id);
    if (!result.ok || !identifier) {
      return NextResponse.json({ error: "الرمز غير صحيح أو منتهٍ — اطلب رمزاً جديداً" }, { status: 403 });
    }
    // الرمز يعود لحساب آخر؟ نربط فقط إن كان الرقم حراً
    const clash = await db.user.findFirst({ where: { contact: identifier, id: { not: user.id } }, select: { id: true } });
    if (clash) {
      return NextResponse.json({ error: "هذا الرقم أصبح مرتبطاً بحساب آخر — اطلب رمزاً لرقم جديد" }, { status: 409 });
    }
    const updated = await db.user.update({
      where: { id: user.id },
      data: { contact: identifier, contactType: "phone", phoneVerifiedAt: new Date() },
    });
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "phone-verified", phoneMasked: `••••${identifier.slice(-4)}` } });
    return NextResponse.json({ ok: true, phoneVerified: true, phone: identifier });
  }

  return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
}
