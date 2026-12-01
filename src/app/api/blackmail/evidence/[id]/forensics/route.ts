import { privateJson } from "@/lib/blackmail/private-response";
import { db } from "@/lib/db";
import { checkVaultRate } from "@/lib/blackmail/rate-limit";
import { lookupHashes, vaultKeyFrom } from "@/lib/blackmail/crypto";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * GET /api/blackmail/evidence/[id]/forensics — ملف جنائي للدليل (v3.5.0):
 * البصمة والبيانات الوصفية الآمنة وسلسلة العهدة — بتخويل مفتاح الخزانة حصراً.
 * بلا أي محتوى ملف — قراءة وصفية وتدقيقية فقط.
 */
const GENERIC = { error: "الدليل غير موجود أو المفتاح لا يملكه" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return privateJson({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const { id } = await params;
  try {
    const key = vaultKeyFrom(request);
    if (!key) return privateJson({ error: "مفتاح الخزانة مفقود" }, { status: 401 });

    const item = await db.evidenceFile.findFirst({
      where: { id, vaultKeyHash: { in: lookupHashes(key) } },
      select: {
        id: true, fileName: true, mimeType: true, sizeBytes: true, category: true,
        sha256: true, metaJson: true, encVersion: true, uploadedAt: true, note: true,
      },
    });
    if (!item) return privateJson(GENERIC, { status: 404 });

    const [custody, timeline] = await Promise.all([
      db.evidenceCustodyEvent.findMany({
        where: { evidenceId: id, vaultKeyHash: { in: lookupHashes(key) } },
        orderBy: { createdAt: "asc" },
        take: 50,
      }),
      db.forensicTimelineEvent.findMany({
        where: { vaultKeyHash: { in: lookupHashes(key) }, OR: [{ evidenceId: id }, { evidenceId: null }] },
        orderBy: { occurredAt: "asc" },
        take: 50,
      }),
    ]);

    return privateJson(
      {
        evidence: {
          ...item,
          sha256: item.sha256 ?? null,
          sha256Note: item.sha256
            ? "بصمة البايتات الأصلية وقت الاستلام — تثبت السلامة لا أصالة المصدر"
            : "دليل سابق على v3.5.0 — البصمة لم تُحسب وقت الاستلام ولا تُخترع لاحقاً",
          meta: item.metaJson ? JSON.parse(item.metaJson) : null,
          metaWarning: "الميتاداتا قابلة للنزع أو التزوير في لقطات الشاشة — لا تُعد دليلاً قاطعاً",
        },
        custody: custody.map((c) => ({
          action: c.action,
          reason: c.reason,
          at: c.createdAt.getTime(),
        })),
        timeline: timeline.map((t) => ({
          id: t.id,
          label: t.label,
          at: t.occurredAt.getTime(), // تاريخ الحادثة — ادعاء صاحب الخزانة
          source: t.source,
          verified: t.source === "evidence" && Boolean(item.sha256),
          evidenceId: t.evidenceId,
          // v3.6.1 — الموثق فعلاً: استلام الدليل ووقته وبصمته — لا التاريخ المكتوب
          documented: t.source === "evidence"
            ? { receivedAt: item.uploadedAt.getTime(), sha256: item.sha256 }
            : null,
        })),
        localOcr: {
          available: false,
          note: "قراءة النص داخل الصور آلياً غير متاحة حالياً. تُعرض هنا البصمة والبيانات الوصفية وسلسلة العهدة فقط.",
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("evidence/forensics:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر جلب الملف الجنائي" }, { status: 500 });
  }
}
