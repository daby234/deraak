import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { forbidden } from "@/lib/auth/identity";
import { findLatestUserIpEvent, mapBanState } from "@/lib/auth/user-ip";
import { supervisorOrOwner } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * حالة حظر IP لمستخدم — v3.4.4، بحث خادمي بالبصمة الداخلية حصراً:
 * - admin حصراً (نافذة تفاصيل المستخدم).
 * - لا عنوان خام في الطلب ولا الرد ولا الرابط — الحالة تُشتق خادمياً من
 *   بصمة HMAC للحدث الأخير المربوط بالمستخدم، والأقنعة فقط للعرض.
 * - يميّز بصدق: نشط / منتهي / لا حظر / لا حدث اتصال / عنوان غير قابل للاستعادة.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const current = await supervisorOrOwner(req, ["admin"]);
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const { id: targetUserId } = await ctx.params;
  const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true, username: true } });
  if (!target) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });

  const event = await findLatestUserIpEvent(target.id, target.username);
  if (!event) {
    return NextResponse.json(
      { state: "no-event", explain: "لا يوجد أي حدث اتصال مسجل لهذا المستخدم — لا يُفترض عنوان ولا يُعرض أي شيء" },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
  if (!event.ipHash) {
    return NextResponse.json(
      {
        state: "unknown-ip",
        event: { attemptId: event.id, createdAt: event.createdAt.toISOString(), success: event.success, linkage: event.linkage, ipMask: null },
        explain: "حدث الاتصال مسجل بلا عنوان (unknown وقت الحدث) — لا يُختلق عنوان",
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }

  const ban = await db.bannedIP.findUnique({
    where: { ipHash: event.ipHash },
    select: { id: true, ipMask: true, reason: true, bannedAt: true, expiresAt: true },
  });

  return NextResponse.json(
    {
      state: mapBanState(ban),
      event: { attemptId: event.id, createdAt: event.createdAt.toISOString(), success: event.success, linkage: event.linkage, ipMask: event.ipMask },
      ban: ban
        ? { id: ban.id, mask: ban.ipMask ?? event.ipMask ?? "غير معروف", reason: ban.reason, bannedAt: ban.bannedAt.toISOString(), expiresAt: ban.expiresAt?.toISOString() ?? null }
        : null,
      explain:
        event.linkage === "legacy-identifier"
          ? "الربط عبر بصمة المعرف فقط (حدث قديم قبل v3.4.4) — قد لا يعكس عنوان المستخدم الحالي بدقة إن تغيّر اسمه"
          : "الربط مباشر بمعرف المستخدم داخل الحدث — الأدق المتاح",
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
