import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { noStore } from "@/lib/auth/admin-auth";
import { ownerFromRequest, verifyOwnerLogin, ownerAudit } from "@/lib/auth/owner-auth";
import { startOwnerMfa, confirmOwnerMfa, verifyOwnerFactor, disableOwnerMfa } from "@/lib/auth/owner-mfa";
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.object({ action: z.enum(["setup", "confirm", "disable"]), password: z.string().max(128).optional(), code: z.string().trim().max(12).optional() });

export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) return noStore(NextResponse.json({ error: "غير مصرح" }, { status: 401 }));
  const remaining = await db.ownerBackupCode.count({ where: { ownerId: owner.accountId, usedAt: null } });
  return noStore(NextResponse.json({ enabled: owner.mfaEnabled, backupCodesRemaining: remaining }));
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const owner = await ownerFromRequest(req);
  if (!owner) return noStore(NextResponse.json({ error: "غير مصرح" }, { status: 401 }));
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  const limit = await limitKeyedSharedStrict(`owner-mfa-manage:${owner.accountId}`, 12, 10 * 60_000);
  if (limit.unavailable) return noStore(NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 }));
  if (!limit.allowed) return noStore(NextResponse.json({ error: "محاولات كثيرة — أعد المحاولة لاحقاً" }, { status: 429 }));
  const { action, password, code } = parsed.data;
  if (action === "setup" || action === "disable") {
    if (!password) return noStore(NextResponse.json({ error: "كلمة المرور الحالية مطلوبة" }, { status: 400 }));
    const proof = await verifyOwnerLogin(req, password, { deferSuccessAudit: true });
    if (proof.status !== "ok") return noStore(NextResponse.json({ error: "تعذر التحقق من كلمة المرور الحالية" }, { status: proof.status === "unavailable" ? 503 : proof.status === "blocked" ? 429 : 401 }));
  }
  if (action === "setup") {
    if (owner.mfaEnabled) return noStore(NextResponse.json({ error: "التحقق بخطوتين مفعّل بالفعل" }, { status: 409 }));
    try {
      const setup = await startOwnerMfa(owner.accountId);
      let qrDataUrl: string | undefined;
      try { const qr = await import("qrcode"); qrDataUrl = await (qr.default ?? qr).toDataURL(setup.otpauth, { margin: 1, width: 220 }); } catch { /* Manual secret entry remains available. */ }
      await ownerAudit({ req, action: "owner-mfa-setup" });
      return noStore(NextResponse.json({ ...setup, qrDataUrl }));
    } catch { return noStore(NextResponse.json({ error: "تعذر بدء التفعيل — تحقق من حالة الحساب أو أعد المحاولة لاحقاً" }, { status: 409 })); }
  }
  if (!code) return noStore(NextResponse.json({ error: "رمز التحقق مطلوب" }, { status: 400 }));
  if (action === "confirm") {
    const result = await confirmOwnerMfa(owner.accountId, code, owner.sessionId);
    if ("error" in result) return noStore(NextResponse.json({ error: result.error }, { status: 401 }));
    await ownerAudit({ req, action: "owner-mfa-enabled", meta: { otherSessionsRevoked: true } });
    return noStore(NextResponse.json({ enabled: true, backupCodes: result.backupCodes }));
  }
  const verified = await verifyOwnerFactor(owner.accountId, code);
  if (!verified.ok) return noStore(NextResponse.json({ error: verified.error ?? "الرمز غير صحيح" }, { status: 401 }));
  await disableOwnerMfa(owner.accountId, owner.sessionId);
  await ownerAudit({ req, action: "owner-mfa-disabled", meta: { otherSessionsRevoked: true } });
  return noStore(NextResponse.json({ enabled: false }));
}
