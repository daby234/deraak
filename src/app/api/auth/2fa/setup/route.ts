import { NextRequest, NextResponse } from "next/server";
import { sameOriginOk, csrfFail, currentUser } from "@/lib/auth/session";
import { readTotpChallenge, startTotpSetup } from "@/lib/auth/totp-service";
import { limitKeyed } from "@/lib/auth/rate-limit";
import { ipBanGuard } from "@/lib/auth/ipban";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/**
 * بدء تفعيل التحقق بخطوتين — مسارَا دخول:
 * 1) جلسة قائمة (من الإعدادات — أي مستخدم يجوز أن يفعّل اختياراً)
 * 2) رمز تحدٍّ setup (تدفق إلزام مشرف عند أول دخول — لا جلسة بعد)
 * يعيد السر بصيغة base32 + رابط otpauth + QR (إن توفرت مكتبة qrcode).
 */

/** حالة التحقق بخطوتين للحساب الحالي — تعرضها لوحة الإعدادات */
export async function GET(req: NextRequest) {
  const cs = await currentUser(req);
  if (!cs) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
  return NextResponse.json({ totpEnabled: !!(cs.user as { totpEnabledAt?: Date | null }).totpEnabledAt, role: cs.user.role });
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;

  let uid: string | null = null;
  let viaToken = false;

  const cs = await currentUser(req);
  if (cs) {
    uid = cs.user.id;
  } else {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const setupToken = (body as { setupToken?: string })?.setupToken;
    if (setupToken) {
      const challenge = await readTotpChallenge(setupToken, "setup");
      if (challenge) {
        uid = challenge.uid;
        viaToken = true;
      }
    }
  }
  if (!uid) {
    return NextResponse.json({ error: "غير مصرح — سجّل الدخول أولاً" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { id: uid }, select: { status: true } });
  if (!user || user.status === "banned") {
    return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  }

  const rl = limitKeyed(`2fa-setup:${uid}`, 6, 10 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "محاولات كثيرة — انتظر قليلاً ثم أعد المحاولة" }, { status: 429 });
  }

  const { secret, otpauth, account } = await startTotpSetup(uid);

  let qrDataUrl: string | undefined;
  try {
    const mod = await import("qrcode");
    qrDataUrl = await (mod.default ?? mod).toDataURL(otpauth, { margin: 1, width: 220 });
  } catch {
    qrDataUrl = undefined; // بلا مكتبة QR — تعرض الواجهة الرابط والسر نصاً
  }

  return NextResponse.json({ secret, otpauth, account, qrDataUrl, viaToken });
}
