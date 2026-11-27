import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { verifyDeletionPin, isValidPinFormat } from "@/lib/blackmail/pin";
import { limitKeyed } from "@/lib/auth/rate-limit";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * ربط بلاغ مجتمعي سابق بحسابك — هجرة خصوصية-حافظة للبلاغات المجهولة القديمة:
 * لا ربط تلقائي أبداً؛ يتطلب إثبات ملكية صالحاً (المرجع + رمز الحذف السري)
 * وموافقة صريحة (consent:true) من صاحب البلاغ نفسه.
 * بلاغ مرتبط بحساب آخر لا يُلمس — والفشل رسالة موحدة بلا تعداد.
 */

const GENERIC_FAIL = { error: "لا يمكن التحقق من ملكية هذا البلاغ — تأكد من الرقم المرجعي ورمز الحذف السري" };

const bodySchema = z.object({
  reference: z.string().trim().regex(/^PB-[A-Z2-9]{6}$/i, GENERIC_FAIL.error),
  pin: z.string().trim().min(1).max(10),
  consent: z.literal(true, { message: "الربط يتطلب موافقتك الصريحة على ربط هذا البلاغ بحسابك" }),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });
  const { user } = current;

  // حد صارم: 8 محاولات/ساعة لكل مستخدم — رمز الحذف سر صاحب البلاغ لا تخمين له
  const limit = limitKeyed(`claim:${user.id}`, 8, 3_600_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "محاولات ربط كثيرة — انتظر ساعة ثم أعد المحاولة" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? GENERIC_FAIL.error }, { status: 400 });
  }
  const reference = parsed.data.reference.toUpperCase();
  const pin = parsed.data.pin.toUpperCase();

  if (!isValidPinFormat(pin)) {
    return NextResponse.json(GENERIC_FAIL, { status: 403 });
  }

  const report = await db.threatReport.findUnique({ where: { reference } });
  if (!report || !report.deletionPinHash) {
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-failed", kind: "public", reason: "invalid-credential" } });
    return NextResponse.json(GENERIC_FAIL, { status: 403 });
  }
  const ok = await verifyDeletionPin(pin, report.deletionPinHash);
  if (!ok) {
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-failed", kind: "public", reason: "wrong-pin" } });
    return NextResponse.json(GENERIC_FAIL, { status: 403 });
  }
  if (report.ownerId && report.ownerId !== user.id) {
    return NextResponse.json(
      { error: "هذا البلاغ مرتبط بحساب آخر من قبل — لا يمكن ربطه بحسابين" },
      { status: 409 }
    );
  }
  if (report.ownerId === user.id) {
    return NextResponse.json({ ok: true, alreadyOwned: true, message: "هذا البلاغ مرتبط بحسابك بالفعل" });
  }

  await db.threatReport.update({ where: { reference }, data: { ownerId: user.id, ownedAt: new Date() } });
  await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-success", kind: "public", consent: true } });
  return NextResponse.json({ ok: true, reference, message: "تم ربط البلاغ بحسابك — ستجده الآن في «بلاغاتي»" });
}
