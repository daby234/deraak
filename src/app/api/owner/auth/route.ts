import { NextRequest, NextResponse } from "next/server";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { noStore } from "@/lib/auth/admin-auth";
import { verifyOwnerLogin, createOwnerSession, setOwnerCookie, ownerAccount, clearOwnerCookie, ownerAudit } from "@/lib/auth/owner-auth";
import { issueOwnerMfaChallenge } from "@/lib/auth/owner-mfa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/auth — بوابة دخول المالك (v3.3.9).
 * - CSRF/origin أولاً، ثم تحقق Argon2id زمن-ثابت بعدادات فشل مشتركة عبر
 *   القاعدة (بصمة الاعتماد + IP + سقف عام) — الحجب يُفحص قبل أي عمل مكلف.
 * - الرد موحّد generic للخطأ: لا فرق بين «غير مُسند» و«كلمة خاطئة» ولا أي
 *   معلومة دور أو حالة قبل النجاح.
 * - النجاح يصنع جلسة خادمية قابلة للإبطال (كوكي HttpOnly SameSite=Lax Secure،
 *   12 ساعة) — لا رمز في جسم الاستجابة ولا شيء في التخزين المحلي.
 */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

  let body: { password?: unknown };
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!password || password.length > 256) {
    return noStore(NextResponse.json({ error: "بيانات الدخول غير صحيحة" }, { status: 401 }));
  }

  const verdict = await verifyOwnerLogin(req, password, { deferSuccessAudit: true });
  if (verdict.status === "unavailable") {
    // v3.4.0 — fail-closed صادق: الخلفية المشتركة للعدادات غير متاحة — لا محاولات
    // إضافية غير محسوبة، ولا رسالة كاذبة عن «محاولات متكررة».
    return noStore(
      NextResponse.json(
        { error: "خدمة التحقق مشغولة مؤقتاً — أعد المحاولة بعد قليل" },
        { status: 503, headers: { "Retry-After": String(verdict.retryAfterSec ?? 60) } }
      )
    );
  }
  if (verdict.status === "blocked") {
    return noStore(
      NextResponse.json(
        { error: "محاولات متكررة فاشلة — البوابة محجوبة مؤقتاً (15 دقيقة)" },
        { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec ?? 900) } }
      )
    );
  }
  if (verdict.status !== "ok") {
    return noStore(NextResponse.json({ error: "بيانات الدخول غير صحيحة" }, { status: 401 }));
  }

  const account = await ownerAccount();
  if (!account) return noStore(NextResponse.json({ error: "بيانات الدخول غير صحيحة" }, { status: 401 }));
  if (account.totpEnabledAt) {
    const challengeToken = await issueOwnerMfaChallenge(account.id);
    return noStore(clearOwnerCookie(NextResponse.json({ needs2fa: true, challengeToken })));
  }
  const token = await createOwnerSession(req, account.id);
  await ownerAudit({ req, action: "owner-login", meta: { mfa: false } });
  return noStore(setOwnerCookie(NextResponse.json({ ok: true }), token));
}

export async function GET() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
