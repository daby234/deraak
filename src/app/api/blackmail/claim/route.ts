import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { verifyDeletionPin, isValidPinFormat } from "@/lib/blackmail/pin";
import { sha256Hex, legacySha256Hex } from "@/lib/blackmail/crypto";
import { limitKeyed } from "@/lib/auth/rate-limit";
import { writeAudit } from "@/lib/auth/audit";
import { timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";

/**
 * ربط بلاغ ابتزاز سري سابق بحسابك — هجرة خصوصية-حافظة بلا ربط تلقائي:
 * إثبات ملكية صالح إلزامي + موافقة صريحة. بيانات الإثبات المقبولة (أحدهما):
 * - رمز الحذف الذاتي (الأقوى — HMAC بسر خادم) للبلاغات من v3.1 وما بعدها.
 * - رمز التتبع السري (sha256+ملح) للبلاغات القديمة التي بلا رمز حذف.
 * بلاغ مرتبط بحساب آخر لا يُلمس — والفشل رسالة موحدة بلا تعداد.
 */

const GENERIC_FAIL = { error: "لا يمكن التحقق من ملكية هذا البلاغ — تأكد من الرقم المرجعي ورمز الحذف أو رمز التتبع" };

const bodySchema = z.object({
  reference: z.string().trim().regex(/^AB-[A-Z2-9]{6}$/i, GENERIC_FAIL.error),
  pin: z.string().trim().min(1).max(20),
  consent: z.literal(true, { message: "الربط يتطلب موافقتك الصريحة على ربط هذا البلاغ بحسابك" }),
});

/** مقارنة زمن-ثابتة لهاش رمز التتبع — قائمة مرشحين: v2 الحالي + التوافق القديم إن ضُبط */
function accessHashMatches(code: string, storedHash: string): boolean {
  const raw = storedHash.startsWith("v2:") ? storedHash.slice(3) : storedHash;
  const b = Buffer.from(raw, "hex");
  const current = sha256Hex(code);
  const candidates = [current.startsWith("v2:") ? current.slice(3) : current];
  const legacy = legacySha256Hex(code);
  if (legacy) candidates.push(legacy);
  return candidates.some((c) => {
    const a = Buffer.from(c, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });
  const { user } = current;

  const limit = limitKeyed(`claim-bm:${user.id}`, 8, 3_600_000);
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

  const report = await db.blackmailReport.findUnique({ where: { reference } });
  if (!report) {
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-failed", kind: "blackmail", reason: "not-found" } });
    return NextResponse.json(GENERIC_FAIL, { status: 403 });
  }

  // إثبات الملكية: رمز حذف (الأقوى) أو رمز تتبع للبلاغات القديمة بلا رمز حذف
  let verified = false;
  if (report.deletionPinHash && isValidPinFormat(pin)) {
    verified = await verifyDeletionPin(pin, report.deletionPinHash);
  }
  if (!verified && report.accessHash) {
    verified = accessHashMatches(pin, report.accessHash);
  }
  if (!verified) {
    await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-failed", kind: "blackmail", reason: "invalid-credential" } });
    return NextResponse.json(GENERIC_FAIL, { status: 403 });
  }

  if (report.ownerId && report.ownerId !== user.id) {
    return NextResponse.json({ error: "هذا البلاغ مرتبط بحساب آخر من قبل — لا يمكن ربطه بحسابين" }, { status: 409 });
  }
  if (report.ownerId === user.id) {
    return NextResponse.json({ ok: true, alreadyOwned: true, message: "هذا البلاغ مرتبط بحسابك بالفعل" });
  }

  await db.blackmailReport.update({ where: { reference }, data: { ownerId: user.id, ownedAt: new Date() } });
  await writeAudit({ req, actor: user, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "claim-success", kind: "blackmail", consent: true } });
  return NextResponse.json({ ok: true, reference, message: "تم ربط البلاغ بحسابك — ستجده الآن في «بلاغاتي» بجنبه تفاصيله ودفتر أحداثه" });
}
