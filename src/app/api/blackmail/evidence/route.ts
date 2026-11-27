import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkVaultRate } from "@/lib/blackmail/rate-limit";
import { sha256Hex, lookupHashes, vaultKeyFrom } from "@/lib/blackmail/crypto";
import { encryptEvidence, evidenceKeyRing, sniffEvidence, mimeSignatureMismatch } from "@/lib/blackmail/evidence-crypto";
import { computeSha256, extractSafeMetadata } from "@/lib/blackmail/forensics";
import { ALLOWED_MIME, EVIDENCE_CATEGORIES, VAULT_MAX_FILES_PER_KEY, VAULT_MAX_FILE_BYTES } from "@/lib/blackmail/constants";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * خزانة الأدلة — واجهة مفتاحية:
 * كل طلب يقتضي ترويسة x-vault-key بمفتاح 256 بت من جهاز صاحب الخزانة.
 * المفتاح يُقارَن hash فقط ولا يُخزَّن، ولا يوجد أي عنوان عام للملفات.
 */

const noKey = () =>
  NextResponse.json(
    { error: "مفتاح الخزانة غير موجود أو غير صالح — افتح الخزانة من المركز لإصدار مفتاح جهازك" },
    { status: 401 }
  );

/** GET — قائمة أدلة الجهاز: بيانات وصفية فقط (بدون محتوى الملفات) */
export async function GET(request: Request) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
  }
  const key = vaultKeyFrom(request);
  if (!key) return noKey();

  try {
    const items = await db.evidenceFile.findMany({
      where: { vaultKeyHash: { in: lookupHashes(key) } },
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true, fileName: true, mimeType: true, sizeBytes: true,
        category: true, linkUrl: true, note: true, reportRef: true, uploadedAt: true,
      },
    });
    return NextResponse.json({ items });
  } catch (e) {
    console.error("evidence/list:", e);
    return NextResponse.json({ error: "تعذر قراءة الخزانة — أعد المحاولة" }, { status: 500 });
  }
}

/** POST — رفع ملف أو تسجيل رابط كدليل */
export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkVaultRate(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `رفع متكرر — انتظر ${rate.retryAfterSec ?? 60} ثانية` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }
  const key = vaultKeyFrom(request);
  if (!key) return noKey();

  try {
    const form = await request.formData();
    const category = String(form.get("category") ?? "");
    if (!EVIDENCE_CATEGORIES.includes(category as (typeof EVIDENCE_CATEGORIES)[number])) {
      return NextResponse.json({ error: "اختر تصنيفاً للدليل" }, { status: 400 });
    }
    const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
    const reportRef = String(form.get("reportRef") ?? "").trim() || null;
    const linkUrl = String(form.get("linkUrl") ?? "").trim() || null;
    const file = form.get("file");

    const vaultKeyHash = sha256Hex(key);

    // حد عدد الملفات لكل خزانة — حماية تخزين نسخة العرض
    const count = await db.evidenceFile.count({ where: { vaultKeyHash } });
    if (count >= VAULT_MAX_FILES_PER_KEY) {
      return NextResponse.json(
        { error: `الخزانة وصلت الحد الأقصى (${VAULT_MAX_FILES_PER_KEY} دليلاً) — احذف ما لم تعد بحاجته` },
        { status: 400 }
      );
    }

    if (file && typeof file === "object" && "arrayBuffer" in file) {
      if (file.size > VAULT_MAX_FILE_BYTES) {
        return NextResponse.json({ error: "الملف أكبر من 5 ميجابايت" }, { status: 400 });
      }
      if (file.size === 0) {
        return NextResponse.json({ error: "الملف فارغ" }, { status: 400 });
      }
      if (!ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number])) {
        return NextResponse.json(
          { error: "نوع الملف غير مدعوم — المسموح: صور، PDF، مستندات، نص" },
          { status: 400 }
        );
      }
      const data = Buffer.from(await file.arrayBuffer());
      // v3.4.6 — التوقيع الحقيقي (magic bytes) إلزامي: file.type وحده ادعاء
      // قابل للتزوير — المحتوى يجب أن يطابق النوع المعلن وإلا يُرفض.
      const mismatch = mimeSignatureMismatch(file.type, sniffEvidence(data));
      if (mismatch) {
        return NextResponse.json({ error: mismatch }, { status: 400 });
      }
      // v3.4.6 — تشفير at-rest إلزامي: بلا مفتاح خادمي مُجهز يفشل الرفع مغلقاً
      // (503) — لا كتابة نصية صريحة أبداً، حتى وقت التعطل.
      const ring = evidenceKeyRing();
      if (!ring.current) {
        console.error("[evidence] upload rejected: EVIDENCE_ENCRYPTION_KEY not provisioned");
        return NextResponse.json(
          { error: "تشفير الأدلة غير مُجهز على الخادم حالياً — أعد المحاولة لاحقاً (رفض آمن)" },
          { status: 503 }
        );
      }
      let blob: Buffer;
      let encVersion: number;
      try {
        const enc = encryptEvidence(data, ring);
        blob = enc.blob;
        encVersion = enc.encVersion;
      } catch (encErr) {
        console.error("[evidence] encrypt failed:", encErr instanceof Error ? encErr.name : "unknown");
        return NextResponse.json({ error: "تعذر تشفير الدليل — أعد المحاولة" }, { status: 500 });
      }
      // v3.5.0 — جنائية: بصمة البايتات الأصلية وقت الاستلام + ميتاداتا آمنة
      const sha256 = computeSha256(data);
      const metaJson = JSON.stringify(extractSafeMetadata(data, file.type));
      const saved = await db.evidenceFile.create({
        data: {
          vaultKeyHash,
          fileName: file.name.slice(0, 200) || "ملف بدون اسم",
          mimeType: file.type,
          sizeBytes: data.length,
          category: category === "رابط" ? "أخرى" : category,
          linkUrl: null,
          note,
          reportRef,
          data: new Uint8Array(blob),
          encVersion,
          sha256,
          metaJson,
        },
        select: {
          id: true, fileName: true, mimeType: true, sizeBytes: true,
          category: true, linkUrl: true, note: true, reportRef: true, uploadedAt: true,
        },
      });
      // v3.5.0 — سلسلة العهدة: الاستلام أول حدث موثق
      try {
        await db.evidenceCustodyEvent.create({ data: { evidenceId: saved.id, vaultKeyHash, action: "intake" } });
      } catch { /* العهدة تحسين تدقيقي — فشلها لا يرفض الدليل */ }
      return NextResponse.json({ item: saved }, { status: 201 });
    }

    // دليل رابط — لا ملف
    if (!linkUrl) {
      return NextResponse.json({ error: "أرفق ملفاً أو أدخل رابط الدليل" }, { status: 400 });
    }
    if (!/^https?:\/\/\S+$/.test(linkUrl) || linkUrl.length > 600) {
      return NextResponse.json({ error: "الرابط غير صالح — يجب أن يبدأ http أو https" }, { status: 400 });
    }
    const saved = await db.evidenceFile.create({
      data: {
        vaultKeyHash,
        fileName: "رابط دليل",
        mimeType: "text/x-link",
        sizeBytes: 0,
        category: "رابط",
        linkUrl,
        note,
        reportRef,
        data: null,
      },
      select: {
        id: true, fileName: true, mimeType: true, sizeBytes: true,
        category: true, linkUrl: true, note: true, reportRef: true, uploadedAt: true,
      },
    });
    return NextResponse.json({ item: saved }, { status: 201 });
  } catch (e) {
    console.error("evidence/upload:", e);
    return NextResponse.json({ error: "فشل الرفع — أعد المحاولة" }, { status: 500 });
  }
}
