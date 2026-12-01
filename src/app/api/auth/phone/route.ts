import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { normalizeContact } from "@/lib/auth/identity";
import { issueCode, verifyAndConsumeCode, codeDeliveryAvailable } from "@/lib/auth/codes";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * توثيق ملكية رقم الهاتف — شرط الدخول بالهاتف لاحقاً:
 * - POST {intent:"request", phone} → رمز 6 أرقام عبر موفر SMS المهيأ
 *   (غير متاح دون موفر؛ مخرج الاختبار المحلي يتطلب تفعيلًا صريحًا).
 * - POST {intent:"verify", code} → يثبت الملكية (phoneVerifiedAt).
 * الرقم يُحفظ مرة واحدة على الحساب (contact) مع تمييز نوعه — تغييره يتطلب
 * توثيقاً من جديد للرقم الجديد.
 */

const requestSchema = z.object({ intent: z.literal("request"), phone: z.string().trim().min(7).max(30) });
const verifySchema = z.object({ intent: z.literal("verify"), code: z.string().trim().length(6) });
class PhoneBindingConflict extends Error {}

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
    if (!codeDeliveryAvailable("phone")) return NextResponse.json({ error: "توثيق الهاتف غير متاح حالياً لأن إرسال الرموز غير مفعّل." }, { status: 503 });
    const [phoneLimit, ipLimit] = await Promise.all([
      limitKeyedSharedStrict(`phone-req:${user.id}`, 3, 10 * 60_000),
      limitKeyedSharedStrict(`phone-req-ip:${ipH ?? "unknown"}`, 8, 3_600_000),
    ]);
    if (phoneLimit.unavailable || ipLimit.unavailable) return NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 });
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
        { error: "تعذر إرسال الرمز الآن — أعد المحاولة لاحقاً" },
        { status: 503 }
      );
    }
  }

  // ===== تأكيد الرمز =====
  const verParsed = verifySchema.safeParse(body);
  if (verParsed.success) {
    const verifyLimit = await limitKeyedSharedStrict(`phone-ver:${user.id}`, 8, 10 * 60_000);
    if (verifyLimit.unavailable) return NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 });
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
    let result;
    try {
      result = await verifyAndConsumeCode("phone-verify", identifier, verParsed.data.code, user.id, async (tx) => {
        // Consume the code and bind the verified number together. A conflict or
        // database failure rolls back consumption, so the user can safely retry.
        const clash = await tx.user.findFirst({ where: { contact: identifier, id: { not: user.id } }, select: { id: true } });
        if (clash) throw new PhoneBindingConflict();
        const updated = await tx.user.updateMany({
          where: { id: user.id, contact: user.contact, status: { not: "banned" } },
          data: { contact: identifier, contactType: "phone", phoneVerifiedAt: new Date() },
        });
        if (updated.count !== 1) throw new Error("phone-account-changed");
      });
    } catch (error) {
      if (error instanceof PhoneBindingConflict || (error && typeof error === "object" && "code" in error && error.code === "P2002")) {
        return NextResponse.json({ error: "هذا الرقم أصبح مرتبطاً بحساب آخر — اطلب رمزاً لرقم جديد" }, { status: 409 });
      }
      return NextResponse.json({ error: "تعذر حفظ التوثيق الآن — أعد المحاولة لاحقاً" }, { status: 503 });
    }
    if (!result.ok || !identifier) {
      return NextResponse.json({ error: "الرمز غير صحيح أو منتهٍ — اطلب رمزاً جديداً" }, { status: 403 });
    }
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "phone-verified", phoneMasked: `••••${identifier.slice(-4)}` } });
    return NextResponse.json({ ok: true, phoneVerified: true, phone: identifier });
  }

  return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
}
