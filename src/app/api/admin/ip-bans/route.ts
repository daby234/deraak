import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { forbidden } from "@/lib/auth/identity";
import { clientIpFrom, validIpOrNull } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";
import { banIp, listIpBans } from "@/lib/auth/ipban";
import { verifyAttemptOwnership } from "@/lib/auth/user-ip";
import { mongoConfigured } from "@/lib/mongo/banned-ip-store";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * حظر عناوين IP — admin حصراً، قرار بشري معلَّل:
 * - GET: قائمة الأحبار الحديثة — أقنعة عرض فقط، لا عنوان خام أبداً.
 * - POST طريقتان:
 *   1) عنوان صريح {ip,…} — المسار القديم للقائمة العامة.
 *   2) من حدث الاتصال {fromEvent:{id}, targetUserId,…} — v3.4.4 لنافذة
 *      تفاصيل المستخدم: الخادم يتحقق من ملكية الحدث للمستخدم (ضد IDOR)
 *      ثم يفك العنوان ويحظره — العميل لا يرى العنوان الخام إطلاقاً،
 *      والكشف المنفصل يبقى مساراً مُدقَّقاً مستقلاً.
 *   حارس يمنع المدير من حظر عنوان اتصاله الحالي (تفادي الحجز الذاتي).
 * - الفرض الحي Prisma+SQLite؛ مرآة MongoDB تُكتب تلقائياً عند ضبط MONGODB_URI.
 * - كل حظر يُسجَّل في AuditLog باسم المدير وقناع العنوان — أثر كامل معلَّل.
 */
const banSchema = z
  .object({
    ip: z.string().trim().min(3).max(60).optional(),
    fromEvent: z
      .object({
        id: z.string().min(1).max(64),
      })
      .optional(),
    targetUserId: z.string().min(1).max(64).optional(),
    reason: z.string().trim().min(2, "السبب مطلوب — وثّق قرار الحظر (محرفان على الأقل)").max(300).optional(),
    evidenceRef: z.string().trim().max(200).optional().or(z.literal("")),
    expiresAt: z.string().datetime({ offset: true }).optional().nullable(),
  })
  .refine((d) => Boolean(d.ip) !== Boolean(d.fromEvent), { message: "حدد عنواناً صريحاً أو حدث اتصال — ليس الاثنين معاً ولا ولا منهما" })
  .refine((d) => !d.fromEvent || Boolean(d.targetUserId), { message: "الحظر من حدث يتطلب المستخدم المستهدف للتحقق من الارتباط" });

export async function GET(req: NextRequest) {
  const current = await supervisorOrOwner(req, ["admin"]); // v3.3.9 — admin حصراً أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });
  const bans = await listIpBans();
  return NextResponse.json({ bans, mongoMirror: mongoConfigured() });
}

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req, ["admin"]); // v3.3.9 — admin حصراً أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = banSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }

  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "تاريخ الانتهاء يجب أن يكون في المستقبل" }, { status: 400 });
  }

  // ═══ الطريقة 2: حظر من حدث اتصال — تحقق الارتباط ثم فك خادمي ═══
  let ipToBan: string | null = null;
  let linkage: string | null = null;
  if (parsed.data.fromEvent) {
    const target = await db.user.findUnique({
      where: { id: parsed.data.targetUserId! },
      select: { id: true, username: true },
    });
    if (!target) return NextResponse.json({ error: "المستخدم المستهدف غير موجود" }, { status: 404 });

    const ownership = await verifyAttemptOwnership(target.id, target.username, parsed.data.fromEvent.id);
    if (!ownership.ok) {
      await writeAudit({
        req,
        actor: auditActor(current),
        action: "ip-ban-denied",
        targetType: "user",
        targetId: target.id,
        meta: { reason: "ownership-failed", attemptId: parsed.data.fromEvent.id.slice(0, 8) },
      });
      return NextResponse.json({ error: ownership.reason }, { status: 403 });
    }
    if (!ownership.attempt?.ipEnc) {
      return NextResponse.json(
        { error: "لا توجد نسخة مشفرة قابلة للاستعادة لهذا الحدث — لا يمكن حظر عنوان غير معروف، ولا إعادة بنائه من البصمة" },
        { status: 404 }
      );
    }
    const decrypted = await decryptIpSafe(ownership.attempt.ipEnc);
    if (!decrypted) {
      return NextResponse.json({ error: "تعذر فك تشفير عنوان الحدث — غير قابل للاستعادة بأمان (مفتاح تغيّر؟)" }, { status: 500 });
    }
    ipToBan = decrypted;
    linkage = ownership.linkage;
  } else {
    ipToBan = parsed.data.ip!.trim();
  }

  // حارس الحجز الذاتي — حظر عنوان اتصالك يخرجك من النظام فوراً
  const requested = validIpOrNull(ipToBan);
  const myIp = clientIpFrom(req);
  if (requested && myIp !== "unknown" && validIpOrNull(myIp) === requested) {
    return NextResponse.json({ error: "لا يمكن حظر عنوان اتصالك الحالي — ستمنع نفسك من الوصول للنظام" }, { status: 400 });
  }

  const result = await banIp(ipToBan, { reason: parsed.data.reason, expiresAt });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  await writeAudit({
    req,
    actor: auditActor(current),
    action: "ip-ban",
    targetType: "banned-ip",
    targetId: result.id,
    meta: {
      reason: parsed.data.reason ?? "Admin Ban",
      evidenceRef: parsed.data.evidenceRef || null,
      expiresAt: expiresAt?.toISOString() ?? null,
      bannedIpMasked: result.mask,
      ...(parsed.data.fromEvent ? { viaEvent: parsed.data.fromEvent.id.slice(0, 12), targetUserId: parsed.data.targetUserId, linkage } : {}),
      mongoMirror: mongoConfigured(),
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json(
    { ok: true, id: result.id, mask: result.mask, note: "الحظر مفروض فوراً على التسجيل والدخول والبلاغات" },
    { status: 201 }
  );
}

/** فك محمي — لا استثناءات تسرّب ولا تخمين */
async function decryptIpSafe(ipEnc: string): Promise<string | null> {
  const { decryptIp } = await import("@/lib/auth/ip");
  try {
    return await decryptIp(ipEnc);
  } catch {
    return null;
  }
}
