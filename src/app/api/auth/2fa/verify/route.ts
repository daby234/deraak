import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/identity";
import { readTotpChallenge, verifySecondFactor } from "@/lib/auth/totp-service";
import { recordAuthAttempt } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";
import { clearPendingMfa } from "@/lib/auth/mfa-pending";

export const runtime = "nodejs";

/**
 * إكمال دخول حسابات الإشراف: كلمة مرور صحيحة (رمز تحدٍ موقّع 5 دقائق) + رمز TOTP
 * أو رمز احتياطي → جلسة. الرسائل موحدة، والفشل يُحتسب (5 → قفل 15 دقيقة في الخدمة).
 */

const bodySchema = z.object({
  challengeToken: z.string().min(10).max(800),
  code: z.string().trim().min(6, "أدخل الرمز المكوّن من 6 أرقام").max(12),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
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

  const challenge = await readTotpChallenge(parsed.data.challengeToken, "verify");
  if (!challenge) {
    return NextResponse.json({ error: "انتهت صلاحية التحقق المؤقت — سجّل الدخول من جديد" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { id: challenge.uid } });
  if (!user || user.status === "banned") {
    return NextResponse.json({ error: "بيانات الدخول غير صحيحة" }, { status: 403 });
  }

  const v = await verifySecondFactor(user.id, parsed.data.code);
  if (!v.ok) {
    await recordAuthAttempt({ req, kind: "login", identifier: user.username ?? user.contact ?? user.id, success: false, failReason: "2fa-bad-code" });
    return NextResponse.json({ error: v.error ?? "الرمز غير صحيح" }, { status: 401 });
  }

  // Password/reset or factor changes made while the proof was in flight must
  // invalidate the password step, even when this one-time factor was valid.
  if (!await readTotpChallenge(parsed.data.challengeToken, "verify")) {
    return NextResponse.json({ error: "تغيّرت بيانات الدخول — سجّل الدخول من جديد" }, { status: 401 });
  }

  const ipH = await ipHash(clientIpFrom(req));
  // الجلسة تُصدر بعلامة mfaVerified خادمية حصراً بعد نجاح العامل الثاني فعلياً —
  // هذا المؤشر هو شرط كل صلاحية إشرافية (supervisorFrom) ولا يُضبط هنا إلا الآن.
  const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"), { mfaVerified: true });
  await recordAuthAttempt({ req, kind: "login", identifier: user.username ?? user.contact ?? user.id, success: true });
  return clearPendingMfa(setSessionCookie(NextResponse.json({ user: publicUser(user), viaBackup: v.viaBackup ?? false }), token));
}
