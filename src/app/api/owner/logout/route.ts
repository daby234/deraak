import { NextRequest, NextResponse } from "next/server";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { noStore } from "@/lib/auth/admin-auth";
import { ownerFromRequest, revokeOwnerSessionByToken, clearOwnerCookie, ownerAudit, OWNER_COOKIE } from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/owner/logout — خروج المالك (v3.3.9): إبطال الجلسة خادمياً ثم
 * حذف الكوكي. الرد موحّد حتى بلا جلسة صالحة (idempotent) — لا معلومات تسريب.
 */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const token = req.cookies.get(OWNER_COOKIE)?.value ?? "";
  const owner = token ? await ownerFromRequest(req) : null;
  if (owner) {
    await revokeOwnerSessionByToken(token);
    await ownerAudit({ req, action: "owner-logout", meta: { sessionId: owner.sessionId } });
  }
  return noStore(clearOwnerCookie(NextResponse.json({ ok: true })));
}

export async function GET() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
