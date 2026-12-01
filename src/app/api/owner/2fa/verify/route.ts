import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { noStore } from "@/lib/auth/admin-auth";
import { readOwnerMfaChallenge, verifyOwnerFactor } from "@/lib/auth/owner-mfa";
import { createOwnerSession, setOwnerCookie, ownerAudit } from "@/lib/auth/owner-auth";
import { limitKeyedSharedStrict, recordAuthAttempt } from "@/lib/auth/rate-limit";

export const runtime = "nodejs";
const schema = z.object({ challengeToken: z.string().min(10).max(800), code: z.string().trim().min(6).max(12) });

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 }));
  const challenge = await readOwnerMfaChallenge(parsed.data.challengeToken);
  if (!challenge) return noStore(NextResponse.json({ error: "انتهت خطوة التحقق — أدخل كلمة المرور من جديد" }, { status: 401 }));
  const limit = await limitKeyedSharedStrict(`owner-mfa-verify:${challenge.ownerId}`, 10, 10 * 60_000);
  if (limit.unavailable) return noStore(NextResponse.json({ error: "خدمة التحقق غير متاحة مؤقتاً" }, { status: 503 }));
  if (!limit.allowed) return noStore(NextResponse.json({ error: "محاولات كثيرة — أعد المحاولة لاحقاً" }, { status: 429 }));
  const result = await verifyOwnerFactor(challenge.ownerId, parsed.data.code);
  if (!result.ok) {
    await ownerAudit({ req, action: "owner-mfa-login-fail", ok: false });
    return noStore(NextResponse.json({ error: result.error ?? "الرمز غير صحيح" }, { status: 401 }));
  }
  if (!await readOwnerMfaChallenge(parsed.data.challengeToken)) return noStore(NextResponse.json({ error: "تغيّرت بيانات الدخول — ابدأ من جديد" }, { status: 401 }));
  const token = await createOwnerSession(req, challenge.ownerId, { mfaVerified: true });
  await ownerAudit({ req, action: "owner-login", meta: { mfa: true } });
  await recordAuthAttempt({ req, kind: "owner", identifier: "owner-gate", success: true });
  return noStore(setOwnerCookie(NextResponse.json({ ok: true }), token));
}
