import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkVaultRate } from "@/lib/blackmail/rate-limit";
import { lookupHashes, vaultKeyFrom } from "@/lib/blackmail/crypto";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * /api/blackmail/timeline — خط زمني جنائي لصاحب الخزانة (v3.5.0).
 * GET: قائمة الأحداث — POST: إضافة حدث من المستخدم بوسم «ادعاء غير موثق
 * مستقلاً» ما لم يرتبط بدليل. التخويل بمفتاح الخزانة حصراً، والتسميات تنقى
 * من معرفات حساسة قبل التخزين (أرقام مقنّعة حصراً).
 */
const bodySchema = z.object({
  label: z.string().trim().min(3, "وصف الحدث قصير جداً").max(200, "وصف الحدث طويل جداً"),
  occurredAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "تاريخ الحدث غير صالح"),
  evidenceId: z.string().trim().max(64).optional().or(z.literal("")),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** تنقية التسمية — الهواتف تُقنَّع قبل أي تخزين (سجل جنائي لا يجمع معرفات) */
function redactLabel(label: string): string {
  return label
    .replace(/(?:\+?\d[\d\s-]{7,}\d)/g, (m) => `••••${m.replace(/\D/g, "").slice(-4)}`)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "•••@•••");
}

export async function GET(request: Request) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  try {
    const key = vaultKeyFrom(request);
    if (!key) return bad("مفتاح الخزانة مفقود", 401);
    const events = await db.forensicTimelineEvent.findMany({
      where: { vaultKeyHash: { in: lookupHashes(key) } },
      orderBy: { occurredAt: "asc" },
      take: 100,
    });
    // v3.6.1 — فصل الدلالات: «at» تاريخ الحادثة ادعاء من المستخدم، و«documented»
    // هو الموثق فعلاً: وقت استلام الدليل وبصمته. ربط ملف لا يوثّق التاريخ المكتوب.
    const evIds = [...new Set(events.filter((e) => e.evidenceId).map((e) => e.evidenceId as string))];
    const evRows = evIds.length
      ? await db.evidenceFile.findMany({
          where: { id: { in: evIds }, vaultKeyHash: { in: lookupHashes(key) } },
          select: { id: true, uploadedAt: true, sha256: true },
        })
      : [];
    const evMap = new Map(evRows.map((r) => [r.id, r]));
    return NextResponse.json(
      {
        events: events.map((e) => {
          const ev = e.evidenceId ? evMap.get(e.evidenceId) : undefined;
          return {
            id: e.id, label: e.label,
            at: e.occurredAt.getTime(), // تاريخ الحادثة — ادعاء صاحب الخزانة
            source: e.source,
            verified: Boolean(ev), // توافق خلفي: «مقيد بدليل موجود في الخزانة» فقط
            evidenceId: e.evidenceId,
            documented: ev
              ? { receivedAt: ev.uploadedAt.getTime(), sha256: ev.sha256 }
              : null, // الموثق فعلاً: استلام الدليل وبصمته — لا تاريخ الحادثة
          };
        }),
        note: "الوثائقية بالبصمة تغطي استلام الدليل ووقته حصراً — تاريخ الحادثة المُدخل يدوياً ادعاء غير موثق حتى لو قُيّد بدليل",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("timeline GET:", e instanceof Error ? e.name : "unknown");
    return bad("تعذر جلب الخط الزمني", 500);
  }
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkVaultRate(ip);
  if (!rate.allowed) {
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية`, 429);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");

  try {
    const key = vaultKeyFrom(request);
    if (!key) return bad("مفتاح الخزانة مفقود", 401);
    const hashes = lookupHashes(key);

    // ربط بدليل؟ يجب أن يملكه صاحب المفتاح فعلاً — لا ربط عبرة بأدلة غيره
    const evidenceId = parsed.data.evidenceId || null;
    if (evidenceId) {
      const owned = await db.evidenceFile.findFirst({
        where: { id: evidenceId, vaultKeyHash: { in: hashes } },
        select: { id: true },
      });
      if (!owned) return bad("الدليل المرجعي غير موجود في خزانتك", 404);
    }

    const occurredAt = new Date(parsed.data.occurredAt);
    if (occurredAt.getTime() > Date.now() + 86_400_000) {
      return bad("تاريخ الحدث في المستقبل البعيد — تحقق من التاريخ");
    }

    const created = await db.forensicTimelineEvent.create({
      data: {
        vaultKeyHash: hashes[hashes.length - 1],
        label: redactLabel(parsed.data.label).slice(0, 200),
        occurredAt,
        source: evidenceId ? "evidence" : "user",
        evidenceId,
      },
    });
    const ev = evidenceId
      ? await db.evidenceFile.findFirst({ where: { id: evidenceId, vaultKeyHash: { in: hashes } }, select: { uploadedAt: true, sha256: true } })
      : null;
    return NextResponse.json(
      {
        event: {
          id: created.id, label: created.label, at: created.occurredAt.getTime(), source: created.source,
          verified: Boolean(ev),
          documented: ev ? { receivedAt: ev.uploadedAt.getTime(), sha256: ev.sha256 } : null,
        },
      },
      { status: 201 }
    );
  } catch (e) {
    console.error("timeline POST:", e instanceof Error ? e.name : "unknown");
    return bad("تعذر حفظ الحدث", 500);
  }
}
