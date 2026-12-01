import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/identity";
import { readTotpChallenge, confirmTotpSetup } from "@/lib/auth/totp-service";
import { recordAuthAttempt } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";
import { clearPendingMfa } from "@/lib/auth/mfa-pending";

export const runtime = "nodejs";

/**
 * تأكيد التفعيل: أول رمز صحيح يفعّل TOTP ويولّد الرموز الاحتياطية (تُعرض مرة
 * واحدة). رمز setup بإثبات أولي حديث مطلوب دائماً؛ الجلسة الحالية للحساب
 * تُرقّى بالإثبات، أو تصدر جلسة جديدة لإكمال الدخول الإلزامي.
 */

const bodySchema = z.object({
  code: z.string().trim().min(6, "أدخل الرمز المكوّن من 6 أرقام").max(12),
  setupToken: z.string().min(10).max(800),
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

  // A session alone is insufficient: confirmation requires the short-lived
  // proof obtained through a password or a fresh server-verified Google login.
  const challenge = await readTotpChallenge(parsed.data.setupToken, "setup");
  if (!challenge) return NextResponse.json({ error: "انتهى تأكيد الهوية — ابدأ التفعيل من جديد" }, { status: 401 });
  const uid = challenge.uid;
  const cs = await currentUser(req);
  const keepSessionId = cs?.user.id === uid ? cs.sessionId : undefined;

  const user = await db.user.findUnique({ where: { id: uid } });
  if (!user || user.status === "banned") {
    return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  }

  const result = await confirmTotpSetup(uid, parsed.data.code, keepSessionId, challenge.rev);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 401 });
  }

  if (!keepSessionId) {
    // إكمال الدخول الإلزامي: الجلسة تصدر بعلامة mfaVerified بعد نجاح العامل الثاني
    const ipH = await ipHash(clientIpFrom(req));
    const token = await createSessionForUser(uid, ipH, req.headers.get("user-agent"), { mfaVerified: true });
    await recordAuthAttempt({ req, kind: "login", identifier: user.username ?? user.contact ?? user.id, success: true });
    return clearPendingMfa(setSessionCookie(NextResponse.json({ user: publicUser(user), backupCodes: result.backupCodes }), token));
  }

  // تفعيل اختياري عبر جلسة قائمة: الرمز وُثّق فعلاً داخل هذه الجلسة فيرفع مؤشرها
  // الخادمي mfaVerifiedAt — ترقية مع إثبات، لا ترقية صامتة لجلسة كلمة-مرور-فقط.
  if (!cs) {
    return NextResponse.json({ error: "انتهت الجلسة — سجّل الدخول من جديد" }, { status: 401 });
  }
  return clearPendingMfa(NextResponse.json({ backupCodes: result.backupCodes }));
}
