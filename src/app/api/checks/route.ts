import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/checks?cid=<معرّف مجهول> — سجل فحوصات المستخدم من قاعدة البيانات الحقيقية.
 *
 * كيف يعمل بدون حسابات وبخصوصية كاملة:
 *  - المتصفح يولّد معرّفاً مجهولاً عشوائياً مرة واحدة (client-id.ts) ويخزنه محلياً.
 *  - كل فحص يُرسل هذا المعرّف معه فتُخزَّن العملية في CheckLog مرتبطة به.
 *  - هذه النقطة تُعيد «فحوصات هذا المعرّف فقط» — لا يمكن لأحد قراءة فحوصات غيره،
 *    ولا يحتوي المعرّف أي بيانات شخصية (رقم عشوائي بلا معنى خارج هذا الجهاز).
 *  - v3.4.6 — القيم المخزنة نقية حصراً: الرسائل بلا أي محتوى نصي (وصف عام +
 *    خلاصة بنائية)، الروابط بمضيفها، الأرقام مقنّعة — والصف المنتهي احتفاظياً
 *    يُحذف فعلياً عند أول لمسة (حذف حقيقي لا وسم).
 */

const cidSchema = z.string().min(8).max(64).regex(/^[a-zA-Z0-9_-]+$/, "معرّف غير صالح");

/** مسح خامل للمنتهي — حذف حقيقي لصفوف الاحتفاظ المنقضية (خفيف، مفهرس) */
async function sweepExpired(): Promise<void> {
  try {
    await db.checkLog.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  } catch {
    /* المسح تحسين — فشله لا يوقف قراءة السجل */
  }
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("cid") ?? "";
  const parsed = cidSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "معرّف الجهاز مطلوب وصالح" }, { status: 400 });
  }

  try {
    await sweepExpired();
    const logs = await db.checkLog.findMany({
      where: { clientId: parsed.data },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { kind: true, value: true, summary: true, verdict: true, score: true, createdAt: true, expiresAt: true },
    });

    return NextResponse.json(
      {
        checks: logs.map((l) => ({
          kind: l.kind,
          value: l.value,
          summary: l.summary,
          verdict: l.verdict,
          score: l.score,
          at: l.createdAt.getTime(),
          expiresAt: l.expiresAt?.getTime() ?? null,
        })),
        // v3.4.6 — وسم صريح: المخزن الخادمي منقّى؛ الرسائل التفصيلية تعيش محلياً لدى صاحبها حصراً
        storage: "server-redacted",
        synced: true,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[checks] GET:", err);
    return NextResponse.json({ error: "تعذر جلب سجل الفحوصات" }, { status: 500 });
  }
}

/**
 * DELETE /api/checks?cid=<معرّف مجهول> — v3.6.1: مسح السجل من الخادم أيضاً.
 * ضابط الملكية: الحذف مقيد بصفوف هذا المعرّف حصراً (clientId) — معرّف متصفح
 * آخر لا يُمسّ أبداً، والقيمة نفسها لا تُرجع في أي استجابة.
 * العائد صادق: عدد ما حُذف فعلاً، وصفر ليس خطأً (لا يوجد ما يُمسح).
 */
export async function DELETE(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("cid") ?? "";
  const parsed = cidSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "معرّف الجهاز مطلوب وصالح" }, { status: 400 });
  }
  try {
    await sweepExpired();
    const deleted = await db.checkLog.deleteMany({ where: { clientId: parsed.data } });
    return NextResponse.json(
      { ok: true, deleted: deleted.count, storage: "server-redacted" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[checks] DELETE:", err);
    return NextResponse.json({ error: "تعذر مسح سجل الفحوصات من الخادم" }, { status: 500 });
  }
}
