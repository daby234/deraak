import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { limitKeyedShared } from "@/lib/auth/rate-limit";
import { TEAM_RATE_LIMITS, hashInviteToken, lazyExpireInvite, teamRateBlock } from "@/lib/auth/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/team/invite?token=… — معاينة دعوة فريق (v3.4.1) — مسار عام محدود المعدل.
 * - يعيد ما يلزم المدعو حصراً: الدور والهوية المستهدفة والحالة والصلاحية.
 * - الرمز معرفة به تعني معرفة الدعوة نفسها (مصممة كذلك) — لكن لا يُرجع أي
 *   شيء عن حسابات أخرى ولا عن منشئها.
 * - انقضاء الصلاحية يُعلَّم خاملًا هنا (أول لمسة) — العرض صادق دائماً.
 */

const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

export async function GET(req: NextRequest) {
  // GET لا يغيّر حالة؛ فحص Origin الصريح التالف فقط (رفض أصول شاذة إن وُجدت)
  if (req.headers.get("origin") && !sameOriginOk(req)) return csrfFail();

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  // v3.4.5 — خلية مشتركة متسامحة لهذه القراءة العامة: تعطل الخلفية يخفض للذاكرة
  // بشكل موثق (بلا إخفاق مغلق) — لا حجب عشوائي للمدعو قبل دخوله.
  const lim = await limitKeyedShared(`invite-preview:${ipH ?? "unknown"}`, TEAM_RATE_LIMITS.invitePreview.max, TEAM_RATE_LIMITS.invitePreview.windowMs);
  const limBlock = teamRateBlock("طلبات كثيرة — انتظر قليلاً", lim);
  if (limBlock) return noStore(limBlock);

  // v3.4.5 — الترويسة x-invite-token أولاً (الواجهة ترسلها بعد مسح الرمز من
  // شريط العنوان — لا رمز في أي URL)؛ الاستعلام يبقى توافقاً خلفياً. الرد
  // بلا تخزين وبلا Referer على كل حال (ترويسات next.config).
  const token = (req.headers.get("x-invite-token") ?? req.nextUrl.searchParams.get("token") ?? "").trim();
  if (!token || !TOKEN_RE.test(token)) {
    return noStore(NextResponse.json({ valid: false, reason: "invalid-token" }, { status: 400 }));
  }

  const invite = await db.teamInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    select: { id: true, role: true, targetUsername: true, status: true, expiresAt: true, note: true },
  });
  if (!invite) {
    return noStore(NextResponse.json({ valid: false, reason: "invalid-token" }, { status: 404 }));
  }
  const expired = await lazyExpireInvite(invite);
  if (expired || invite.status !== "pending") {
    return noStore(
      NextResponse.json(
        { valid: false, reason: invite.status === "pending" ? "expired" : invite.status },
        { status: 410 }
      )
    );
  }

  return noStore(
    NextResponse.json({
      valid: true,
      role: invite.role,
      targetUsername: invite.targetUsername,
      note: invite.note,
      expiresAt: invite.expiresAt.toISOString(),
    })
  );
}
