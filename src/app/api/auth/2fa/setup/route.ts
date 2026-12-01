import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { credentialRevision, issueTotpChallenge, readTotpChallenge, startTotpSetup } from "@/lib/auth/totp-service";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { hasFreshGooglePrimaryProof } from "@/lib/auth/primary-auth";
import { googleConfigured, googlePublicOrigin } from "@/lib/auth/google";

export const runtime = "nodejs";

/**
 * بدء تفعيل التحقق بخطوتين — مسارَا دخول:
 * 1) جلسة قائمة + كلمة المرور الحالية، أو إثبات Google خادمي حديث ومربوط بالجلسة
 * 2) رمز تحدٍّ setup (تدفق إلزام مشرف عند أول دخول — لا جلسة بعد)
 * يعيد السر بصيغة base32 + رابط otpauth + QR (إن توفرت مكتبة qrcode).
 */
const bodySchema = z.object({ setupToken: z.string().min(10).max(800).optional(), password: z.string().max(512).optional() });

/** حالة التحقق بخطوتين للحساب الحالي — تعرضها لوحة الإعدادات */
export async function GET(req: NextRequest) {
  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
  return NextResponse.json({
    totpEnabled: !!cs.user.totpEnabledAt, role: cs.user.role,
    primaryAuthFresh: !cs.user.passwordHash && await hasFreshGooglePrimaryProof(req, cs),
    googleReauthAvailable: Boolean(googleConfigured(googlePublicOrigin(req.nextUrl.origin))),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;

  let uid: string | null = null;
  let viaToken = false;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  const body = parsed.data;
  const cs = await currentUser(req);
  if (body.setupToken !== undefined) {
    const challenge = await readTotpChallenge(body.setupToken, "setup");
    if (challenge) { uid = challenge.uid; viaToken = true; }
  } else if (cs) uid = cs.user.id;
  if (!uid) {
    return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { id: uid } });
  if (!user || user.status === "banned") {
    return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  }

  if (user.totpEnabledAt) return NextResponse.json({ error: "التحقق بخطوتين مفعّل بالفعل" }, { status: 409 });
  const rl = await limitKeyedSharedStrict(`2fa-setup:${uid}`, 6, 10 * 60_000);
  if (rl.unavailable) return NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 });
  if (!rl.allowed) {
    return NextResponse.json({ error: "محاولات كثيرة — انتظر قليلاً ثم أعد المحاولة" }, { status: 429 });
  }

  let setupToken = body.setupToken;
  if (!viaToken) {
    if (user.passwordHash) {
      if (!body.password || !await verifyPassword(body.password, user.passwordHash)) {
        return NextResponse.json({ error: "أدخل كلمة المرور الحالية لتأكيد بدء التفعيل", code: "primary-auth-required" }, { status: 401 });
      }
    } else if (!cs || credentialRevision(cs.user) !== credentialRevision(user) || !await hasFreshGooglePrimaryProof(req, cs)) {
      return NextResponse.json({ error: "أكد هويتك بتسجيل الدخول عبر Google من جديد، ثم ارجع إلى الإعدادات", code: "primary-auth-required" }, { status: 401 });
    }
    try { setupToken = await issueTotpChallenge(uid, "setup", credentialRevision(user)); }
    catch { return NextResponse.json({ error: "تغيّرت بيانات الدخول — ابدأ من جديد" }, { status: 401 }); }
  }

  let setup: Awaited<ReturnType<typeof startTotpSetup>>;
  try { setup = await startTotpSetup(uid); }
  catch { return NextResponse.json({ error: "لا يمكن بدء التفعيل الآن — تحقق من حالة الحساب أو أعد المحاولة لاحقاً" }, { status: 409 }); }
  // Never extend a primary-authenticated login challenge, or disclose a pending
  // secret after its credential revision changed while setup was in flight.
  if (!setupToken || !await readTotpChallenge(setupToken, "setup")) return NextResponse.json({ error: "انتهى تأكيد الهوية — ابدأ التفعيل من جديد" }, { status: 401 });
  const { secret, otpauth, account } = setup;

  let qrDataUrl: string | undefined;
  try {
    const mod = await import("qrcode");
    qrDataUrl = await (mod.default ?? mod).toDataURL(otpauth, { margin: 1, width: 220 });
  } catch {
    qrDataUrl = undefined; // بلا مكتبة QR — تعرض الواجهة الرابط والسر نصاً
  }

  return NextResponse.json({ secret, otpauth, account, qrDataUrl, viaToken, setupToken }, { headers: { "Cache-Control": "private, no-store" } });
}
