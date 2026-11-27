import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/identity";
import { readTotpChallenge, confirmTotpSetup } from "@/lib/auth/totp-service";
import { recordAuthAttempt } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/**
 * تأكيد التفعيل: أول رمز صحيح يفعّل TOTP ويولّد الرموز الاحتياطية (تُعرض مرة
 * واحدة). عبر رمز تحدٍّ setup (تدفق إلزام مشرف) — النجاح يصدر الجلسة ويكمل
 * الدخول؛ عبر جلسة قائمة — تفعيل اختياري دون تأثير على الجلسة.
 */

const bodySchema = z.object({
  code: z.string().trim().min(6, "أدخل الرمز المكوّن من 6 أرقام").max(12),
  setupToken: z.string().max(800).optional(),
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

  let uid: string | null = null;
  let viaToken = false;
  const cs = await currentUser(req);
  if (cs) {
    uid = cs.user.id;
  } else if (parsed.data.setupToken) {
    const challenge = await readTotpChallenge(parsed.data.setupToken, "setup");
    if (challenge) {
      uid = challenge.uid;
      viaToken = true;
    }
  }
  if (!uid) {
    return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { id: uid } });
  if (!user || user.status === "banned") {
    return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  }

  const result = await confirmTotpSetup(uid, parsed.data.code);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 401 });
  }

  if (viaToken) {
    // إكمال الدخول الإلزامي: الجلسة تصدر بعلامة mfaVerified بعد نجاح العامل الثاني
    const ipH = await ipHash(clientIpFrom(req));
    const token = await createSessionForUser(uid, ipH, req.headers.get("user-agent"), { mfaVerified: true });
    await recordAuthAttempt({ req, kind: "login", identifier: user.username ?? user.contact ?? user.id, success: true });
    return setSessionCookie(NextResponse.json({ user: publicUser(user), backupCodes: result.backupCodes }), token);
  }

  // تفعيل اختياري عبر جلسة قائمة: الرمز وُثّق فعلاً داخل هذه الجلسة فيرفع مؤشرها
  // الخادمي mfaVerifiedAt — ترقية مع إثبات، لا ترقية صامتة لجلسة كلمة-مرور-فقط.
  if (!cs) {
    return NextResponse.json({ error: "انتهت الجلسة — سجّل الدخول من جديد" }, { status: 401 });
  }
  await db.userSession.update({ where: { id: cs.sessionId }, data: { mfaVerifiedAt: new Date() } });
  return NextResponse.json({ backupCodes: result.backupCodes });
}
