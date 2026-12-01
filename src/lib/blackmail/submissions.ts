import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
export type SubmissionKind = "report" | "assistance";
export type SubmissionResult = {
  reference: string;
  accessCode?: string;
  deletionPin?: string;
  createdAt: Date | string;
  duplicate?: boolean;
  note?: string;
};

export class SubmissionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function submissionIdentity(kind: SubmissionKind, payload: unknown, _ownerId: string | null, key?: string) {
  if (key && !/^[a-fA-F0-9]{64}$/.test(key)) throw new SubmissionError(400, "معرّف إعادة المحاولة غير صالح");
  const secret = process.env.BLACKMAIL_SALT;
  if (!secret || secret.length < 16) throw new Error("SUBMISSION_BINDING_KEY_MISSING");
  return {
    keyHash: createHash("sha256").update(`${kind}\0${key?.toLowerCase() ?? randomBytes(32).toString("hex")}`).digest("hex"),
    // A keyed binding prevents database-only attackers guessing low-entropy
    // private payloads. The retry key is a bearer capability; signing in during
    // a retry must not lose the receipt or change the original report owner.
    payloadHash: createHmac("sha256", secret).update("submission-v1\0" + canonical({ kind, payload })).digest("hex"),
    kind,
    recoverable: Boolean(key),
  };
}

type Identity = ReturnType<typeof submissionIdentity>;

/** A high-entropy request capability is required to recover a receipt. IP/content
 * matches alone NEVER reveal access/deletion codes to another anonymous caller.
 */
export async function recoverSubmission(identity: Identity): Promise<SubmissionResult | null> {
  if (!identity.recoverable) return null;
  const row = await db.submissionReceipt.findUnique({
    where: { keyHash: identity.keyHash },
    select: { kind: true, payloadHash: true, expiresAt: true, reference: true },
  });
  if (!row) return null;
  if (row.payloadHash !== identity.payloadHash || row.kind !== identity.kind) {
    throw new SubmissionError(409, "استُخدم معرّف المحاولة لبيانات مختلفة — ابدأ تقديمًا جديدًا");
  }
  if (row.expiresAt.getTime() <= Date.now() || !row.reference) {
    throw new SubmissionError(410, "انتهت مهلة استعادة تأكيد التقديم — استخدم الرموز التي حفظتها، ولا تعِد إنشاء البلاغ تلقائيًا");
  }
  const exists = identity.kind === "report"
    ? await db.blackmailReport.findUnique({ where: { reference: row.reference }, select: { id: true } })
    : await db.assistanceRequest.findUnique({ where: { reference: row.reference }, select: { id: true } });
  if (!exists) throw new SubmissionError(410, "هذا الطلب لم يعد موجودًا");
  const receipt = await db.submissionReceipt.findUnique({ where: { keyHash: identity.keyHash }, select: { receiptJson: true } });
  if (!receipt?.receiptJson) throw new SubmissionError(410, "انتهت مهلة استعادة تأكيد التقديم");
  return JSON.parse(receipt.receiptJson) as SubmissionResult;
}

export async function saveSubmission(
  identity: Identity,
  create: (tx: Prisma.TransactionClient) => Promise<SubmissionResult>,
): Promise<SubmissionResult> {
  const existing = await recoverSubmission(identity);
  if (existing) return existing;
  try {
    return await db.$transaction(async (tx) => {
      // This unique insert is also the first write in SQLite: concurrent creates
      // cannot both pass a separate duplicate-check/read before acquiring a lock.
      await tx.submissionReceipt.create({ data: {
        keyHash: identity.keyHash, payloadHash: identity.payloadHash, kind: identity.kind,
        expiresAt: new Date(Date.now() + RECEIPT_TTL_MS),
      } });
      // Clean expired secrets while this transaction owns the write lock.
      // A separate write on another pooled connection can otherwise block the
      // winning transaction during concurrent retries. Retain the tombstone.
      await tx.submissionReceipt.updateMany({
        where: { expiresAt: { lte: new Date() }, receiptJson: { not: null } },
        data: { receiptJson: null },
      });
      const result = await create(tx as unknown as Prisma.TransactionClient);
      if (identity.recoverable && !result.duplicate) {
        await tx.submissionReceipt.update({ where: { keyHash: identity.keyHash }, data: {
          reference: result.reference, receiptJson: JSON.stringify(result),
        } });
      } else {
        await tx.submissionReceipt.delete({ where: { keyHash: identity.keyHash } });
      }
      return result;
    }, { maxWait: 10_000, timeout: 15_000 });
  } catch (error) {
    // A concurrent identical request may have won the unique insert. Re-read
    // only through the same secret capability and exact payload binding.
    const code = (error as { code?: string })?.code;
    if (identity.recoverable && ["P2002", "P1008", "P2028", "P2034"].includes(code ?? "")) {
      const recovered = await recoverSubmission(identity);
      if (recovered) return recovered;
    }
    throw error;
  }
}
