import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { forbidden } from "@/lib/auth/identity";
import { decryptIp, maskIp } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";
import { verifyAttemptOwnership } from "@/lib/auth/user-ip";
import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * كشف IP محدود بالمستخدم — v3.4.4، المسار الضيق المُدقَّق لنافذة تفاصيل
 * المستخدم (يكمّل /api/admin/ip-reveal العام دون إضعافه):
 * - admin حصراً + جلسة موثقة + Origin صارم.
 * - علة تحقيق إلزامية ≥ 15 محرفاً (أصرم من المسار العام).
 * - ضمان الارتباط خادمياً: الحدث يجب أن يثبت ownership للمستخدم المختار
 *   (userId المباشر أو إرث بصمة المعرف بوسم صادق) — معرف مزور لحدث مستخدم
 *   آخر يُرفض فوراً (ضد IDOR) ولا يكشف شيئاً.
 * - لا يُكتب العنوان الخام في التدقيق ولا السجلات — قناع وبصمة فقط.
 */
const schema = z.object({
  attemptId: z.string().min(1).max(64),
  justification: z.string().trim().min(15, "وثّق علة التحقيق — 15 محرفاً على الأقل للكشف من نافذة المستخدم").max(500),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req, ["admin"]);
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const { id: targetUserId } = await ctx.params;
  const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true, username: true } });
  if (!target) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });

  let parsedData: z.infer<typeof schema>;
  try {
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
    }
    parsedData = parsed.data;
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }

  // بوابة الارتباط الحاسمة — العميل لا يحدد الربط، الخادم يثبته
  const ownership = await verifyAttemptOwnership(target.id, target.username, parsedData.attemptId);
  if (!ownership.ok) {
    await writeAudit({
      req,
      actor: auditActor(current),
      action: "ip-reveal-denied",
      targetType: "user",
      targetId: target.id,
      meta: { reason: "ownership-failed", attemptId: parsedData.attemptId.slice(0, 8), justification: parsedData.justification.slice(0, 120) },
    });
    return NextResponse.json({ error: ownership.reason }, { status: 403 });
  }
  const { attempt, linkage } = ownership;

  if (!attempt?.ipEnc) {
    return NextResponse.json(
      { error: "لا توجد نسخة مشفرة قابلة للاستعادة لهذا الحدث (بلا عنوان مسجل أو انقضت مدة الاحتفاظ) — لا إعادة بناء من البصمة إطلاقاً", recoverable: false },
      { status: 404 }
    );
  }
  const ip = await decryptIp(attempt.ipEnc);
  if (!ip) {
    return NextResponse.json(
      { error: "تعذر فك التشفير — مفتاح التشفير تغيّر؟ العنوان غير قابل للاستعادة بأمان، ورُفض أي تجاوز", recoverable: false },
      { status: 500 }
    );
  }

  await writeAudit({
    req,
    actor: auditActor(current),
    action: "ip-reveal",
    targetType: "user-login-attempt",
    targetId: attempt.id,
    meta: {
      justification: parsedData.justification,
      revealedIpMasked: maskIp(ip),
      targetIpHash: attempt.ipHash,
      targetUserId: target.id,
      linkage,
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json(
    {
      ok: true,
      ip,
      masked: maskIp(ip),
      linkage,
      note: "كُشف العنوان لهذه الحالة حصراً — موثق في التدقيق باسمك وعلتك وربط الحدث",
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
