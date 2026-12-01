import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword, checkPasswordPolicy } from "@/lib/auth/password";
import { normalizeContact, publicUser } from "@/lib/auth/identity";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail, currentUser, clearSessionCookie } from "@/lib/auth/session";
import { limitKeyedSharedStrict, recordAuthAttempt, identifierHash } from "@/lib/auth/rate-limit";
import { issueCode, verifyAndConsumeCode, codeDeliveryAvailable } from "@/lib/auth/codes";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";
const GENERIC = { ok: true, message: "إذا طابقت البيانات حساباً قابلاً للاستعادة فستصلك خطوات الاستعادة إلى وسيلة التواصل المسجلة." };
const INVALID = { error: "لا يمكن التحقق من هذه البيانات — تأكد من الرمز والمعرف" };
class ResetPolicyError extends Error {}
const bodySchema = z.object({
  intent: z.enum(["request", "confirm"]), identifier: z.string().trim().min(3).max(120),
  code: z.string().trim().max(10).optional(), newPassword: z.string().max(128).optional(),
});

function canonicalIdentifier(raw: string): string {
  const contact = normalizeContact(raw);
  return contact.ok ? contact.contact : raw.trim().toLowerCase();
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  const identifier = canonicalIdentifier(parsed.data.identifier);
  const [identH, ipH] = await Promise.all([identifierHash(identifier), ipHash(clientIpFrom(req))]);
  const intent = parsed.data.intent;
  const [limit, ipLimit] = await Promise.all([
    limitKeyedSharedStrict(`reset-${intent}:${identH}`, intent === "request" ? 3 : 8, 3_600_000),
    limitKeyedSharedStrict(`reset-${intent}-ip:${ipH ?? "unknown"}`, ipH ? 20 : 100, 3_600_000),
  ]);
  if (limit.unavailable || ipLimit.unavailable) return NextResponse.json({ error: "خدمة الاستعادة غير متاحة مؤقتاً" }, { status: 503 });
  if (!limit.allowed || !ipLimit.allowed) return NextResponse.json({ error: "محاولات كثيرة — أعد المحاولة لاحقاً" }, { status: 429, headers: { "Retry-After": "3600" } });
  // This is a deployment-wide capability, checked before looking up an account.
  if (intent === "request" && !codeDeliveryAvailable("email") && !codeDeliveryAvailable("phone")) {
    return NextResponse.json({ error: "استعادة كلمة المرور غير متاحة حالياً لأن إرسال رموز التحقق غير مفعّل." }, { status: 503 });
  }
  const code = parsed.data.code ?? "";
  const newPassword = parsed.data.newPassword ?? "";
  if (intent === "confirm") {
    if (!/^\d{6}$/.test(code) || !newPassword) return NextResponse.json({ error: "بيانات الاستعادة ناقصة" }, { status: 400 });
    // Account-independent validation cannot become an account-existence oracle.
    const policy = checkPasswordPolicy(newPassword);
    if (!policy.ok) return NextResponse.json({ error: policy.error }, { status: 400 });
  }
  const user = await db.user.findFirst({ where: { OR: [{ username: identifier }, { contact: identifier }] } });
  if (intent === "request") {
    if (user?.contact && user.status !== "banned") {
      try {
        await issueCode("password-reset", user.contact, user.contact, user.contactType === "phone" ? "phone" : "email", user.id);
        await recordAuthAttempt({ req, kind: "reset", identifier, success: true, userId: user.id });
      } catch {
        // Never reveal account presence or provider details to an unauthenticated caller.
        console.warn("[auth] recovery delivery unavailable");
      }
    }
    return NextResponse.json(GENERIC, { headers: { "Cache-Control": "private, no-store" } });
  }
  const passwordHash = await hashPassword(newPassword);
  if (!user?.contact || user.status === "banned") return NextResponse.json(INVALID, { status: 403 });
  let result;
  try {
    result = await verifyAndConsumeCode("password-reset", user.contact, code, user.id, async (tx) => {
      const policy = checkPasswordPolicy(newPassword, user.username ?? undefined);
      if (!policy.ok) throw new ResetPolicyError(policy.error);
      const changed = await tx.user.updateMany({ where: { id: user.id, contact: user.contact, passwordHash: user.passwordHash, status: { not: "banned" } }, data: { passwordHash } });
      if (changed.count !== 1) throw new Error("reset-state-changed");
      await tx.userSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.verificationCode.updateMany({ where: { userId: user.id, purpose: "password-reset", consumedAt: null }, data: { consumedAt: new Date() } });
    });
  } catch (error) {
    if (error instanceof ResetPolicyError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "تعذر إتمام الاستعادة الآن — أعد المحاولة" }, { status: 503 });
  }
  if (!result.ok) return NextResponse.json(INVALID, { status: 403 });
  await writeAudit({ req, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "password-reset" } });
  // Reset proves the recovery channel, not an existing TOTP factor. Login handles MFA.
  return clearSessionCookie(NextResponse.json({ ok: true, requiresLogin: true }));
}

const changeSchema = z.object({ currentPassword: z.string().max(128).optional(), newPassword: z.string().min(1).max(128) });

export async function PUT(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });
  const limit = await limitKeyedSharedStrict(`password-change:${current.user.id}`, 8, 15 * 60_000);
  if (limit.unavailable) return NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 });
  if (!limit.allowed) return NextResponse.json({ error: "محاولات كثيرة — أعد المحاولة لاحقاً" }, { status: 429 });
  const parsed = changeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  const { user } = current;
  if (user.passwordHash && !await verifyPassword(parsed.data.currentPassword ?? "", user.passwordHash)) {
    return NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة" }, { status: 403 });
  }
  if (!user.passwordHash) {
    const session = await db.userSession.findUnique({ where: { id: current.sessionId }, select: { createdAt: true } });
    const freshAt = Math.max(session?.createdAt.getTime() ?? 0, current.mfaVerifiedAt?.getTime() ?? 0);
    if (Date.now() - freshAt > 15 * 60_000) return NextResponse.json({ error: "أعد تسجيل الدخول عبر Google قبل ضبط كلمة مرور جديدة" }, { status: 403 });
  }
  const policy = checkPasswordPolicy(parsed.data.newPassword, user.username ?? undefined);
  if (!policy.ok) return NextResponse.json({ error: policy.error }, { status: 400 });
  const passwordHash = await hashPassword(parsed.data.newPassword);
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { passwordHash } }),
    db.userSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    db.verificationCode.updateMany({ where: { userId: user.id, purpose: "password-reset", consumedAt: null }, data: { consumedAt: new Date() } }),
  ]);
  const token = await createSessionForUser(user.id, await ipHash(clientIpFrom(req)), req.headers.get("user-agent"), { mfaVerified: Boolean(current.mfaVerifiedAt) });
  await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "password-change" } });
  return setSessionCookie(NextResponse.json({ user: publicUser({ ...user, passwordHash }) }), token);
}
