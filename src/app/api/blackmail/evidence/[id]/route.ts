import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkVaultRate } from "@/lib/blackmail/rate-limit";
import { lookupHashes, vaultKeyFrom } from "@/lib/blackmail/crypto";
import { decryptEvidence, evidenceKeyRing } from "@/lib/blackmail/evidence-crypto";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * واجهة دليل واحد: عرض محتوى الملف أو حذفه — بمفتاح خزانة صالح فقط.
 * المحتوى لا يُقدَّم عبر عنوان عام أبداً؛ يُرجَع stream للعميل بعد التحقق
 * وبإتاحة تحميل فقط (Content-Disposition) حتى لا تُفهرَس أو تُشارَك عرضاً.
 */
const GENERIC = { error: "الدليل غير موجود أو المفتاح لا يملكه" };

async function ownItem(request: Request, id: string) {
  const key = vaultKeyFrom(request);
  if (!key) return null;
  return db.evidenceFile.findFirst({
    where: { id, vaultKeyHash: { in: lookupHashes(key) } },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const { id } = await params;
  try {
    const item = await ownItem(request, id);
    if (!item) return NextResponse.json(GENERIC, { status: 404 });

    if (item.mimeType === "text/x-link" && item.linkUrl) {
      return NextResponse.json({ linkUrl: item.linkUrl });
    }
    if (!item.data) return NextResponse.json(GENERIC, { status: 404 });

    // v3.4.6 — النزول بعد التخويل فقط: الصفوف المشفرة (encVersion>0) تُفك
    // بمفتاح نسختها الخادمي حصراً؛ تلاعب أو مفتاح مفقود = فشل صادق بلا كشف.
    let plaintext: Buffer;
    if (item.encVersion > 0) {
      try {
        plaintext = decryptEvidence(Buffer.from(item.data), item.encVersion, evidenceKeyRing());
      } catch (e) {
        const name = e instanceof Error ? e.message : "unknown";
        console.error(`[evidence] decrypt failed (${name}) — no content exposure`);
        return NextResponse.json(
          { error: "تعذر فك تشفير الدليل — مفتاح نسخته غير متوفر على الخادم أو البيانات تالفة" },
          { status: 500 }
        );
      }
    } else {
      // صف قديم نصي (عهد ما قبل v3.4.6) — يُقرأ كما هو إلى أن يُهجَّر بالسكربت الموثق
      plaintext = Buffer.from(item.data);
    }

    // v3.5.0 — سلسلة العهدة: كل فك/عرض موثق (بعد نجاح التخويل)
    try {
      const custodyKey = vaultKeyFrom(request);
      const ck = custodyKey ? lookupHashes(custodyKey).at(-1) : null;
      if (ck) {
        await db.evidenceCustodyEvent.create({
          data: { evidenceId: item.id, vaultKeyHash: ck, action: "view" },
        });
      }
    } catch { /* تحسين تدقيقي */ }

    const inlineOk = item.mimeType.startsWith("image/");
    const body = new Uint8Array(plaintext);
    return new Response(body, {
      headers: {
        "Content-Type": item.mimeType,
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `${inlineOk ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(item.fileName)}`,
        "Cache-Control": "private, no-store", // لا تخزين مؤقت مشترك — الدليل خاص
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error("evidence/get:", e);
    return NextResponse.json({ error: "تعذر جلب الدليل" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const { id } = await params;
  try {
    const key = vaultKeyFrom(request);
    if (!key) return NextResponse.json({ error: "مفتاح الخزانة مفقود" }, { status: 401 });
    // v3.5.0 — سلسلة العهدة: الحذف يُسجل قبل التنفيذ (الحدث يبقى بعد زوال الصف)
    try {
      await db.evidenceCustodyEvent.create({
        data: { evidenceId: id, vaultKeyHash: lookupHashes(key).at(-1)!, action: "delete" },
      });
    } catch { /* تحسين تدقيقي */ }
    const deleted = await db.evidenceFile.deleteMany({
      where: { id, vaultKeyHash: { in: lookupHashes(key) } },
    });
    if (deleted.count === 0) return NextResponse.json(GENERIC, { status: 404 });
    return NextResponse.json({ deleted: true });
  } catch (e) {
    console.error("evidence/delete:", e);
    return NextResponse.json({ error: "تعذر الحذف — أعد المحاولة" }, { status: 500 });
  }
}
