import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { privateJson } from "@/lib/blackmail/private-response";
import { currentUser } from "@/lib/auth/session";
import { RequestBodyError, readBoundedFormData } from "@/lib/security/request-body";
import { db } from "@/lib/db";
import { checkTrackRate, checkVaultRate } from "@/lib/blackmail/rate-limit";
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

const itemSelection = {
  id: true, fileName: true, mimeType: true, sizeBytes: true,
  category: true, linkUrl: true, note: true, reportRef: true, uploadedAt: true,
} as const;

class VaultFullError extends Error {}

async function saveEvidence(data: Prisma.EvidenceFileUncheckedCreateInput, hashes: string[]) {
  return db.$transaction(async (tx) => {
    const count = await tx.evidenceFile.count({ where: { vaultKeyHash: { in: hashes } } });
    if (count >= VAULT_MAX_FILES_PER_KEY) throw new VaultFullError();
    const saved = await tx.evidenceFile.create({ data, select: itemSelection });
    await tx.evidenceCustodyEvent.create({
      data: { evidenceId: saved.id, vaultKeyHash: data.vaultKeyHash, action: "intake" },
    });
    return saved;
  });
}

const noKey = () =>
  privateJson(
    { error: "مفتاح الخزانة غير موجود أو غير صالح — افتح الخزانة من المركز لإصدار مفتاح جهازك" },
    { status: 401 }
  );

/** GET — قائمة أدلة الجهاز: بيانات وصفية فقط (بدون محتوى الملفات) */
export async function GET(request: Request) {
  const ip = getIP(request);
  if (!(await checkVaultRate(ip)).allowed) {
    return privateJson({ error: "طلبات كثيرة — انتظر قليلاً" }, { status: 429 });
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
    return privateJson({ items });
  } catch (e) {
    console.error("evidence/list:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "تعذر قراءة الخزانة — أعد المحاولة" }, { status: 500 });
  }
}

/** POST — رفع ملف أو تسجيل رابط كدليل */
export async function POST(request: NextRequest) {
  const ip = getIP(request);
  const rate = await checkVaultRate(ip);
  if (!rate.allowed) {
    return privateJson(
      { error: `رفع متكرر — انتظر ${rate.retryAfterSec ?? 60} ثانية` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }
  const key = vaultKeyFrom(request);
  if (!key) return noKey();

  try {
    const form = await readBoundedFormData(request, VAULT_MAX_FILE_BYTES + 64 * 1024, { timeoutMs: 30_000 });
    const category = String(form.get("category") ?? "");
    if (!EVIDENCE_CATEGORIES.includes(category as (typeof EVIDENCE_CATEGORIES)[number])) {
      return privateJson({ error: "اختر تصنيفاً للدليل" }, { status: 400 });
    }
    const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
    const reportRef = String(form.get("reportRef") ?? "").trim().toUpperCase() || null;
    if (reportRef && !/^AB-[A-Z2-9]{6}$/.test(reportRef)) {
      return privateJson({ error: "مرجع البلاغ غير صالح" }, { status: 400 });
    }
    if (reportRef) {
      const owner = await currentUser(request);
      const reportCode = request.headers.get("x-report-code")?.trim().toUpperCase();
      const report = await db.blackmailReport.findFirst({
        where: { reference: reportRef }, select: { ownerId: true, accessHash: true },
      });
      const ownsReport = !!report && !!owner && report.ownerId === owner.user.id;
      if (!ownsReport) {
        // This comparison is another tracking-code verifier, so it shares the same
        // strict budget instead of becoming an alternative guessing endpoint.
        const trackRate = await checkTrackRate(ip);
        if (trackRate.unavailable || !trackRate.allowed) {
          return privateJson({ error: "تعذر التحقق من ربط البلاغ مؤقتاً — أعد المحاولة لاحقاً" }, {
            status: trackRate.unavailable ? 503 : 429,
            headers: { "Retry-After": String(trackRate.retryAfterSec ?? 30) },
          });
        }
      }
      const validCode = !!report && !!reportCode && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(reportCode) && lookupHashes(reportCode).includes(report.accessHash);
      if (!ownsReport && !validCode) return privateJson({ error: "تعذر ربط الدليل — يلزم تسجيل دخول مالك البلاغ أو رمز تتبعه" }, { status: 403 });
    }
    const linkUrl = String(form.get("linkUrl") ?? "").trim() || null;
    const file = form.get("file");

    const vaultKeyHash = sha256Hex(key);

    if (file && typeof file === "object" && "arrayBuffer" in file) {
      if (file.size > VAULT_MAX_FILE_BYTES) {
        return privateJson({ error: "الملف أكبر من 5 ميجابايت" }, { status: 400 });
      }
      if (file.size === 0) {
        return privateJson({ error: "الملف فارغ" }, { status: 400 });
      }
      if (!ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number])) {
        return privateJson(
          { error: "نوع الملف غير مدعوم — المسموح: صور، PDF، مستندات، نص" },
          { status: 400 }
        );
      }
      const data = Buffer.from(await file.arrayBuffer());
      // v3.4.6 — التوقيع الحقيقي (magic bytes) إلزامي: file.type وحده ادعاء
      // قابل للتزوير — المحتوى يجب أن يطابق النوع المعلن وإلا يُرفض.
      const mismatch = mimeSignatureMismatch(file.type, sniffEvidence(data));
      if (mismatch) {
        return privateJson({ error: mismatch }, { status: 400 });
      }
      // v3.4.6 — تشفير at-rest إلزامي: بلا مفتاح خادمي مُجهز يفشل الرفع مغلقاً
      // (503) — لا كتابة نصية صريحة أبداً، حتى وقت التعطل.
      const ring = evidenceKeyRing();
      if (!ring.current) {
        console.error("[evidence] upload rejected: EVIDENCE_ENCRYPTION_KEY not provisioned");
        return privateJson(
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
        return privateJson({ error: "تعذر تشفير الدليل — أعد المحاولة" }, { status: 500 });
      }
      // v3.5.0 — جنائية: بصمة البايتات الأصلية وقت الاستلام + ميتاداتا آمنة
      const sha256 = computeSha256(data);
      const metaJson = JSON.stringify(extractSafeMetadata(data, file.type));
      const saved = await saveEvidence({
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
    }, lookupHashes(key));
      return privateJson({ item: saved }, { status: 201 });
    }

    // دليل رابط — لا ملف
    if (!linkUrl) {
      return privateJson({ error: "أرفق ملفاً أو أدخل رابط الدليل" }, { status: 400 });
    }
    if (!/^https?:\/\/\S+$/.test(linkUrl) || linkUrl.length > 600) {
      return privateJson({ error: "الرابط غير صالح — يجب أن يبدأ http أو https" }, { status: 400 });
    }
    const saved = await saveEvidence({
        vaultKeyHash,
        fileName: "رابط دليل",
        mimeType: "text/x-link",
        sizeBytes: 0,
        category: "رابط",
        linkUrl,
        note,
        reportRef,
        data: null,
    }, lookupHashes(key));
    return privateJson({ item: saved }, { status: 201 });
  } catch (e) {
    if (e instanceof RequestBodyError) return privateJson({ error: "حجم الطلب أو مدته تجاوز الحد المسموح، أو بياناته غير صالحة" }, { status: e.status });
    if (e instanceof VaultFullError) return privateJson({ error: `الخزانة وصلت الحد الأقصى (${VAULT_MAX_FILES_PER_KEY} دليلاً) — احذف ما لم تعد بحاجته` }, { status: 400 });
    console.error("evidence/upload:", e instanceof Error ? e.name : "unknown");
    return privateJson({ error: "فشل الرفع — أعد المحاولة" }, { status: 500 });
  }
}
