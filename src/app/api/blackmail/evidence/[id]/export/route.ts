import { RequestBodyError, readBoundedJson } from "@/lib/security/request-body";
import { privateJson } from "@/lib/blackmail/private-response";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkVaultRate } from "@/lib/blackmail/rate-limit";
import { lookupHashes, vaultKeyFrom } from "@/lib/blackmail/crypto";
import { victimSummary, handoffExport } from "@/lib/blackmail/forensics";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/blackmail/evidence/[id]/export — تصدير جنائي (v3.5.0).
 * victim-summary: ملخص منقّى لصاحب الخزانة ليشاركه — دائماً متاح له.
 * handoff: حزمة مقيدة لجهة تحقيق مصرحة — تتطلب موافقة صريحة + سبب موثق،
 * تُسجل في سلسلة العهدة، وتُعاد كاستجابة للمالك فقط — لا إرسال تلقائي
 * لأي جهة خارجية إطلاقاً.
 */
const bodySchema = z.object({
  purpose: z.enum(["victim-summary", "handoff"]),
  consent: z.boolean().default(false),
  reason: z.string().trim().max(300).optional().or(z.literal("")),
});

const GENERIC = { error: "الدليل غير موجود أو المفتاح لا يملكه" };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = getIP(request);
  const rate = await checkVaultRate(ip);
  if (!rate.allowed) {
    return privateJson({ error: `طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية` }, { status: 429 });
  }
  const { id } = await params;
  let body: unknown;
  try {
    body = await readBoundedJson(request, 4096);
  } catch (error) {
    return privateJson({ error: "بيانات غير صالحة أو تجاوزت حد الطلب" }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return privateJson({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const { purpose, consent, reason } = parsed.data;

  if (purpose === "handoff" && (!consent || (reason ?? "").length < 10)) {
    return privateJson(
      { error: "تسليم الجهة المصرحة يتطلب موافقة صريحة + سبباً موثقاً (10 أحرف على الأقل) — لا إحالة تلقائية" },
      { status: 400 }
    );
  }

  try {
    const key = vaultKeyFrom(request);
    if (!key) return privateJson({ error: "مفتاح الخزانة مفقود" }, { status: 401 });
    const hashes = lookupHashes(key);

    const item = await db.evidenceFile.findFirst({
      where: { id, vaultKeyHash: { in: hashes } },
      select: {
        id: true, fileName: true, mimeType: true, sizeBytes: true, category: true,
        sha256: true, encVersion: true, uploadedAt: true, note: true, vaultKeyHash: true,
      },
    });
    if (!item) return privateJson(GENERIC, { status: 404 });

    const [timeline, custody] = await Promise.all([
      db.forensicTimelineEvent.findMany({
        where: { vaultKeyHash: { in: hashes }, OR: [{ evidenceId: id }, { evidenceId: null }] },
        orderBy: { occurredAt: "asc" }, take: 50,
      }),
      db.evidenceCustodyEvent.findMany({
        where: { evidenceId: id, vaultKeyHash: { in: hashes } },
        orderBy: { createdAt: "asc" }, take: 50,
        select: { action: true, reason: true, createdAt: true },
      }),
    ]);

    const input = {
      items: [{ ...item, uploadedAt: item.uploadedAt }],
      timeline: timeline.map((t) => ({
        label: t.label,
        incidentAtClaimed: t.occurredAt, // ادعاء صاحب الخزانة — غير موثق بذاته
        source: t.source,
        evidenceId: t.evidenceId,
        // الموثق بالبصمة: استلام الدليل ووقته حصراً
        receiptDocumented: t.source === "evidence" ? { receivedAt: item.uploadedAt, sha256: item.sha256 } : null,
      })),
      custody: custody.map((c) => ({ action: c.action, reason: c.reason, createdAt: c.createdAt })),
    };

    const payload = purpose === "handoff"
      ? handoffExport(input, (reason ?? "").trim())
      : victimSummary(input);

    // سلسلة العهدة: كل تصدير يُسجل — لا تصدير صامت
    await db.evidenceCustodyEvent.create({
      data: { evidenceId: id, vaultKeyHash: item.vaultKeyHash, action: purpose === "handoff" ? "export-handoff" : "export-victim", reason: purpose === "handoff" ? (reason ?? "").trim().slice(0, 300) : null },
    });

    return privateJson(payload, {
      headers: { "Cache-Control": "no-store", "Content-Disposition": "attachment; filename*=UTF-8''deraak-export.json" },
    });
  } catch (e) {
    console.error("evidence/export:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر إعداد التصدير" }, { status: 500 });
  }
}
