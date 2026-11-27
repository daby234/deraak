import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { forbidden } from "@/lib/auth/identity";
import { decryptIp, maskIp } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

import { supervisorOrOwner, auditActor } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * كشف عنوان IP الخام — مسار استثنائي مُدقَّق حصراً:
 * - admin فقط (لا moderator) + علة موثقة ≥ 10 محارف إلزامية.
 * - المصدر: حدث محدد (محاولة دخول / حدث تدقيق) — فك تشفير نسخته المشفرة فقط.
 * - كل كشف يُسجَّل في AuditLog (من كشفه، لمن، علة، وقت، IP الفاعل المقنّع).
 * - العرض الافتراضي في كل اللوحات يبقى مقنّعاً — هذا المسار لا يُستخدم للتصفح.
 */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const current = await supervisorOrOwner(req, ["admin"]); // v3.3.9 — admin حصراً أو جلسة مالك موثقة
  if (!current) return NextResponse.json(forbidden(), { status: 403 });

  const schema = z.object({
    source: z.enum(["login-attempt", "audit"]),
    id: z.string().min(1),
    justification: z.string().trim().min(10, "العلة إلزامية — وثّق التحقيق الذي يستدعي الكشف (10 محارف على الأقل)").max(500),
  });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }

  const row =
    parsed.data.source === "login-attempt"
      ? await db.loginAttempt.findUnique({ where: { id: parsed.data.id }, select: { ipEnc: true, ipHash: true } })
      : await db.auditLog.findUnique({ where: { id: parsed.data.id }, select: { ipEnc: true, ipHash: true } });

  if (!row?.ipEnc) {
    return NextResponse.json({ error: "لا توجد نسخة مشفرة لعنوان هذا الحدث — أو أن الحدث بلا عنوان (unknown)" }, { status: 404 });
  }

  const ip = await decryptIp(row.ipEnc);
  if (!ip) {
    return NextResponse.json({ error: "تعذر فك التشفير — مفتاح التشفير تغيّر؟ راجع دليل الإعداد" }, { status: 500 });
  }

  await writeAudit({
    req,
    actor: auditActor(current),
    action: "ip-reveal",
    targetType: parsed.data.source,
    targetId: parsed.data.id,
    meta: {
      justification: parsed.data.justification,
      revealedIpMasked: maskIp(ip),
      targetIpHash: row.ipHash,
      ...(current === "owner" ? { via: "owner-session" } : {}),
    },
  });

  return NextResponse.json({
    ok: true,
    ip,
    masked: maskIp(ip),
    note: "كُشف العنوان لهذه الحالة فقط — الكشف نفسه موثق في سجل التدقيق باسمك وعلتك",
  });
}
