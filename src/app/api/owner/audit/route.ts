import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { noStore } from "@/lib/auth/admin-auth";
import { ownerFromRequest } from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/audit — سجل تدقيق المالك داخل لوحة المالك (v3.4.0).
 * كان OwnerAuditLog يُكتب ولا يُعرض في أي واجهة — الآن يعرض للمالك حصراً
 * مع ترشيح (النوع/النتيجة) وترقيم (limit/offset). بلا أسرار إطلاقاً:
 * لا رموز جلسات ولا كلمات — بصمة IP مقنّعة (بادئة) وmeta آمن أصلاً بالتصميم.
 */

const KNOWN_ACTIONS = [
  "owner-setup",
  "owner-login",
  "owner-login-fail",
  "owner-logout",
  "owner-password-change",
  "owner-recovery",
  "owner-session-revoke",
  "owner-session-expired",
];

export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ error: "غير مصرح — الدخول عبر بوابة المالك أولاً" }, { status: 401 }));
  }

  const sp = req.nextUrl.searchParams;
  const action = sp.get("action")?.trim() || undefined;
  const okParam = sp.get("ok")?.trim();
  const limit = Math.min(200, Math.max(1, Number(sp.get("limit") ?? 50) || 50));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);

  const where: { action?: string; ok?: boolean } = {};
  if (action && KNOWN_ACTIONS.includes(action)) where.action = action;
  if (okParam === "true") where.ok = true;
  if (okParam === "false") where.ok = false;

  const [events, total] = await Promise.all([
    db.ownerAuditLog.findMany({ where, orderBy: { createdAt: "desc" }, take: limit, skip: offset }),
    db.ownerAuditLog.count({ where }),
  ]);

  return noStore(
    NextResponse.json({
      ok: true,
      total,
      offset,
      nextOffset: offset + events.length < total ? offset + events.length : null,
      events: events.map((e) => ({
        id: e.id,
        action: e.action,
        ok: e.ok,
        meta: JSON.parse(e.metaJson || "{}") as Record<string, unknown>,
        ipPrefix: e.ipHash ? e.ipHash.slice(0, 8) : null,
        createdAt: e.createdAt.toISOString(),
      })),
    })
  );
}

export async function POST() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
