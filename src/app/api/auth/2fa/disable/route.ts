import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail, currentUser, revokeOtherUserSessions } from "@/lib/auth/session";
import { verifyPassword } from "@/lib/auth/password";
import { disableTotp, verifySecondFactor } from "@/lib/auth/totp-service";
import { writeAudit } from "@/lib/auth/audit";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/**
 * إيقاف التحقق بخطوتين — يتطلب إثباتاً ثانياً بحد ذاته:
 * - حساب بكلمة مرور: كلمة المرور الحالية
 * - حساب Google بلا كلمة مرور: رمز TOTP/احتياطي صحيح
 * ملاحظة السياسة: حساب إشرافي بعد الإيقاف لن يحصل على جلسة جديدة قبل إعادة التفعيل.
 */

const bodySchema = z.object({
  password: z.string().max(128).optional(),
  code: z.string().max(12).optional(),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;

  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });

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

  const user = await db.user.findUnique({ where: { id: cs.user.id } });
  if (!user) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });

  if (user.passwordHash) {
    const ok = parsed.data.password ? await verifyPassword(parsed.data.password, user.passwordHash) : false;
    if (!ok) return NextResponse.json({ error: "كلمة المرور غير صحيحة" }, { status: 401 });
  } else {
    if (!parsed.data.code) {
      return NextResponse.json({ error: "أدخل رمزاً من التطبيق لتأكيد الإيقاف" }, { status: 400 });
    }
    const v = await verifySecondFactor(user.id, parsed.data.code);
    if (!v.ok) return NextResponse.json({ error: v.error ?? "الرمز غير صحيح" }, { status: 401 });
  }

  await disableTotp(user.id);
  // v3.3.7 — الإيقاف يخفض ضمان كل الجلسات القائمة فوراً:
  // - كل الجلسات الأخرى تُبطل (أُصدرت بضمان 2FA لم يعد قائماً).
  // - الجلسة الحالية تبقى (صاحبها أثبت هويته للتو بكلمة مرور/رمز) لكن مؤشر
  //   mfaVerifiedAt يُسقط خادمياً — لا صلاحية إشرافية قبل إعادة التفعيل وإعادة
  //   إنجاز العامل الثاني، حتى لو ظل المستخدم مسجل الدخول للتصفح.
  await revokeOtherUserSessions(user.id, cs.sessionId);
  await db.userSession.update({ where: { id: cs.sessionId }, data: { mfaVerifiedAt: null } });
  await writeAudit({
    req,
    actor: user,
    action: "auth-event",
    targetType: "user",
    targetId: user.id,
    meta: { event: "totp-disabled", sessionsRevoked: "others", currentDowngraded: true },
  });
  return NextResponse.json({ disabled: true });
}
