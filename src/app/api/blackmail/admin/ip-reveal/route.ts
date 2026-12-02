import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { supervisorOrOwner, auditActor, noStore } from "@/lib/auth/admin-auth";
import { sameOriginOk, csrfFail } from "@/lib/auth/session";
import { decryptIp, maskIp } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

const inputSchema = z.object({
  reference: z.string().trim().min(6).max(60),
  justification: z.string().trim().min(15).max(500),
}).strict();

/**
 * Raw IP reveal for a blackmail report is exclusively an explicitly authorized
 * administrative investigation.  Moderators can see masked IP only.
 * No server-key bypass. Each reveal is audited BEFORE returning the address.
 */
export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();
  const actor = await supervisorOrOwner(req, ["admin"]);
  if (!actor) {
    return noStore(NextResponse.json({ error: "الكشف متاح للمالك أو المدير المخوّل فقط" }, { status: 403 }));
  }

  let input: unknown;
  try { input = await req.json(); }
  catch { return noStore(NextResponse.json({ error: "طلب غير صالح" }, { status: 400 })); }
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return noStore(NextResponse.json({ error: parsed.error.issues[0]?.message ?? "طلب غير صالح" }, { status: 400 }));
  }

  const report = await db.blackmailReport.findUnique({
    where: { reference: parsed.data.reference },
    select: { reference: true, reportIpEnc: true, reportIpHash: true, reportIpExpiresAt: true },
  });
  if (!report?.reportIpEnc || !report.reportIpExpiresAt || report.reportIpExpiresAt <= new Date()) {
    return noStore(NextResponse.json({ error: "لا يوجد عنوان متاح لهذا البلاغ أو انتهت مدة الاحتفاظ به" }, { status: 404 }));
  }
  const ip = await decryptIp(report.reportIpEnc);
  if (!ip) return noStore(NextResponse.json({ error: "تعذر فك تشفير العنوان" }, { status: 503 }));

  // This audit write is a strict security boundary. If audit storage fails,
  // do not expose a victim's raw address. Do not include plaintext in audit.
  try {
    await db.auditLog.create({
      data: {
        actorId: actor === "owner" ? null : actor.user.id,
        actorRole: actor === "owner" ? "owner" : actor.user.role,
        action: "ip-reveal",
        targetType: "blackmail-report",
        targetId: report.reference,
        metaJson: JSON.stringify({
          justification: parsed.data.justification,
          targetIpHash: report.reportIpHash,
          revealedIpMasked: maskIp(ip),
          via: actor === "owner" ? "owner-session" : "admin-session",
          time: new Date().toISOString(),
        }),
      },
    });
  } catch (error) {
    console.error("[blackmail-ip-reveal] unable to audit protected reveal", error);
    return noStore(NextResponse.json({ error: "تعذر تسجيل إجراء الكشف، لم يتم عرض العنوان" }, { status: 503 }));
  }

  return noStore(NextResponse.json({ ip, masked: maskIp(ip) }, {
    headers: { "Referrer-Policy": "no-referrer" },
  }));
}
