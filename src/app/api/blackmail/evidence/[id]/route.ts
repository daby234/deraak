import { privateJson } from "@/lib/blackmail/private-response";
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
    return privateJson({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const { id } = await params;
  try {
    const item = await ownItem(request, id);
    if (!item) return privateJson(GENERIC, { status: 404 });

    if (item.mimeType === "text/x-link" && item.linkUrl) {
      await db.evidenceCustodyEvent.create({ data: { evidenceId: item.id, vaultKeyHash: item.vaultKeyHash, action: "view" } });
      return privateJson({ linkUrl: item.linkUrl });
    }
    if (!item.data) return privateJson(GENERIC, { status: 404 });

    // v3.4.6 — النزول بعد التخويل فقط: الصفوف المشفرة (encVersion>0) تُفك
    // بمفتاح نسختها الخادمي حصراً؛ تلاعب أو مفتاح مفقود = فشل صادق بلا كشف.
    let plaintext: Buffer;
    if (item.encVersion > 0) {
      try {
        plaintext = decryptEvidence(Buffer.from(item.data), item.encVersion, evidenceKeyRing());
      } catch (e) {
        const name = e instanceof Error ? e.message : "unknown";
        console.error(`[evidence] decrypt failed (${name}) — no content exposure`);
        return privateJson(
          { error: "تعذر فك تشفير الدليل — مفتاح نسخته غير متوفر على الخادم أو البيانات تالفة" },
          { status: 500 }
        );
      }
    } else {
      // صف قديم نصي (عهد ما قبل v3.4.6) — يُقرأ كما هو إلى أن يُهجَّر بالسكربت الموثق
      plaintext = Buffer.from(item.data);
    }

    // An audit failure fails the read instead of claiming a recorded custody event.
    await db.evidenceCustodyEvent.create({
      data: { evidenceId: item.id, vaultKeyHash: item.vaultKeyHash, action: "view" },
    });

    const inlineOk = item.mimeType.startsWith("image/");
    const body = new Uint8Array(plaintext);
    return new Response(body, {
      headers: {
        "Content-Type": item.mimeType,
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `${inlineOk ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(item.fileName)}`,
        "Cache-Control": "private, no-store", // لا تخزين مؤقت مشترك — الدليل خاص
        "X-Content-Type-Options": "nosniff",
        "Pragma": "no-cache",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    console.error("evidence/get:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر جلب الدليل" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return privateJson({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const { id } = await params;
  try {
    const key = vaultKeyFrom(request);
    if (!key) return privateJson({ error: "مفتاح الخزانة مفقود" }, { status: 401 });
    const hashes = lookupHashes(key);
    const deleted = await db.$transaction(async (tx) => {
      const item = await tx.evidenceFile.findFirst({
        where: { id, vaultKeyHash: { in: hashes } }, select: { id: true, vaultKeyHash: true },
      });
      if (!item) return false;
      const result = await tx.evidenceFile.deleteMany({ where: { id: item.id, vaultKeyHash: item.vaultKeyHash } });
      if (result.count !== 1) return false;
      // Retained event and actual deletion commit together; unauthorized attempts create neither.
      await tx.evidenceCustodyEvent.create({
        data: { evidenceId: item.id, vaultKeyHash: item.vaultKeyHash, action: "delete" },
      });
      return true;
    });
    if (!deleted) return privateJson(GENERIC, { status: 404 });
    return privateJson({ deleted: true });
  } catch (e) {
    console.error("evidence/delete:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر الحذف — أعد المحاولة" }, { status: 500 });
  }
}
