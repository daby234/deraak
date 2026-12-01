import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { noStore } from "@/lib/auth/admin-auth";
import { verifyOwnerFactor } from "@/lib/auth/owner-mfa";
import {
  ownerFromRequest,
  ownerAccount,
  verifyOwnerLogin,
  checkOwnerPasswordPolicy,
  clearOwnerCookie,
  ownerAudit,
} from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/password — تغيير كلمة مرور المالك (v3.3.9).
 * يتطلب جلسة مالك صالحة + كلمة المرور الحالية (تحقق Argon2id بنفس عدادات
 * الفشل المشتركة — تخمين الكلمة الحالية عبر هذا المسار محجوب كالدخول).
 * السياسة الجديدة أصرم من سياسة المستخدمين (12+ محرفاً وفئتان على الأقل).
 * عند النجاح: تُبطَل كل جلسات المالك بلا استثناء (الجلسة الحالية أيضاً) —
 * التغيير يعني دخولاً جديداً، ويُوثَّق في OwnerAuditLog بلا أسرار.
 */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرّح — سجّل دخولك عبر بوابة المالك أولاً" }, { status: 401 }));
  }

  let body: { currentPassword?: unknown; newPassword?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  }
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!currentPassword || currentPassword.length > 128 || !newPassword) {
    return noStore(NextResponse.json({ error: "كلمة المرور الحالية والجديدة مطلوبتان" }, { status: 400 }));
  }

  const policy = checkOwnerPasswordPolicy(newPassword);
  if (!policy.ok) {
    return noStore(NextResponse.json({ error: policy.error ?? "كلمة المرور الجديدة لا تطابق السياسة" }, { status: 400 }));
  }

  const account = await ownerAccount();
  if (!account || account.id !== owner.accountId) {
    return noStore(NextResponse.json({ error: "بيانات الدخول غير صحيحة" }, { status: 401 }));
  }

  const verdict = await verifyOwnerLogin(req, currentPassword, { deferSuccessAudit: true });
  if (verdict.status === "unavailable") {
    // v3.4.0 — fail-closed صادق عند تعطل الخلفية المشتركة للعدادات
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
    return noStore(NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة" }, { status: 401 }));
  }

  if (account.totpEnabledAt) {
    const code = typeof body.code === "string" ? body.code : "";
    if (!code || code.length > 12) return noStore(NextResponse.json({ error: "أدخل رمز التحقق أو رمزاً احتياطياً" }, { status: 400 }));
    const factor = await verifyOwnerFactor(account.id, code);
    if (!factor.ok) return noStore(NextResponse.json({ error: factor.error ?? "الرمز غير صحيح" }, { status: 401 }));
  }

  const passwordHash = await hashPassword(newPassword);
  await db.$transaction([
    db.ownerAccount.update({ where: { id: account.id }, data: { passwordHash } }),
    db.ownerSession.updateMany({ where: { ownerId: account.id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await ownerAudit({ req, action: "owner-password-change", meta: { sessionId: owner.sessionId } });

  return noStore(
    clearOwnerCookie(
      NextResponse.json({
        ok: true,
        message: "غُيّرت كلمة المرور وأُبطلت كل الجلسات — سجّل دخولك من جديد عبر البوابة",
      })
    )
  );
}

export async function GET() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
