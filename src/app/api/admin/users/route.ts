import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { forbidden } from "@/lib/auth/identity";

import { supervisorOrOwner } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * قائمة المستخدمين للمشرفين المدربين (moderator/admin) — RBAC من الجلسة:
 * - كل عنوان IP يظهر مقنّعاً افتراضياً (من آخر جلسة) — الكشف الخام مسار
 *   مُدقَّق منفصل (/api/admin/ip-reveal) بعلة موثقة.
 * - لا يعرض المحتوى الحساس لبلاغات الابتزاز — عدّادات فقط؛ مراجعة البلاغات
 *   الحساسة تبقى في لوحة بلاغات الابتزاز بمفتاحها المستقل وأدوارها المبررة.
 */
export async function GET(req: NextRequest) {
  const current = await supervisorOrOwner(req); // v3.3.9 — جلسة إشرافية مؤهلة أو جلسة مالك موثقة
  if (!current) {
    return NextResponse.json(forbidden(), { status: 403 });
  }

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
  const where = q
    ? {
        OR: [
          { username: { contains: q } },
          { name: { contains: q } },
          { contact: { contains: q } },
        ],
      }
    : {};

  const users = await db.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      name: true,
      username: true,
      contact: true,
      contactType: true,
      role: true,
      status: true,
      suspendedUntil: true,
      createdAt: true,
      sessions: { orderBy: { lastSeenAt: "desc" }, take: 1, select: { ipHash: true } },
      _count: { select: { threatReports: true, blackmailReports: true, appeals: true } },
    },
  });

  // القناع الافتراضي: بادئة بصمة IP فقط — تُميّز نشاطاً مكرراً دون كشف العنوان
  return NextResponse.json({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      contactType: u.contactType,
      contactMasked: u.contact ? `${u.contact.slice(0, 3)}•••${u.contactType === "email" ? u.contact.split("@")[1] ?? "" : ""}` : null,
      role: u.role,
      status: u.status,
      suspendedUntil: u.suspendedUntil?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      ipPrefix: u.sessions[0]?.ipHash ? u.sessions[0].ipHash.slice(0, 8) : null,
      counts: {
        publicReports: u._count.threatReports,
        secretReports: u._count.blackmailReports,
        appeals: u._count.appeals,
      },
    })),
  });
}
