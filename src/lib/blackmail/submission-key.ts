"use client";

export type SubmissionScope = "report-form" | "assistant" | "assistance";

export interface SubmissionAttempt {
  fingerprint: string;
  idempotencyKey: string;
  createdAt: number;
}

export const SUBMISSION_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const EXPIRED_SUBMISSION_GUIDANCE = "انتهت مهلة استعادة إيصال المحاولة السابقة أو لم يعد الطلب متاحاً. استخدم الرقم المرجعي ورمز التتبع اللذين حفظتهما إن وُجدا. قد يكون الطلب محفوظاً بالفعل؛ بدء طلب جديد بهذه البيانات قد يكرر الطلب.";
const PREFIX = "deraak:submission-attempt:v1:";
const HEX_256 = /^[a-f0-9]{64}$/;
const attempts = new Map<SubmissionScope, SubmissionAttempt>();
const revisions = new Map<SubmissionScope, number>();
const skipPersisted = new Set<SubmissionScope>();

function validAttempt(value: unknown, fingerprint: string): value is SubmissionAttempt {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<SubmissionAttempt>;
  return typeof item.idempotencyKey === "string" && HEX_256.test(item.idempotencyKey)
    && item.fingerprint === fingerprint
    && typeof item.createdAt === "number" && Number.isSafeInteger(item.createdAt) && item.createdAt >= 0;
}

function persistedAttempt(scope: SubmissionScope): unknown {
  if (skipPersisted.has(scope)) return null;
  try {
    const value = globalThis.sessionStorage.getItem(PREFIX + scope);
    return value && value.length <= 512 ? JSON.parse(value) : null;
  } catch { return null; }
}

function retain(scope: SubmissionScope, attempt: SubmissionAttempt): SubmissionAttempt {
  attempts.set(scope, attempt);
  try {
    // Only a random bearer key, digest, and creation timestamp; never the narrative.
    globalThis.sessionStorage.setItem(PREFIX + scope, JSON.stringify({
      fingerprint: attempt.fingerprint,
      idempotencyKey: attempt.idempotencyKey,
      createdAt: attempt.createdAt,
    }));
    skipPersisted.delete(scope);
  } catch { /* Blocked session storage still permits retries within this page. */ }
  return attempt;
}

/**
 * Preserve retries across a refresh in the same tab. The server can recover a
 * receipt for 24h; retain its key afterwards so its 410 tombstone stops duplicate
 * creation. Device clock changes must not silently rotate the capability either.
 * This is not recovery after closing a tab or clearing its session storage.
 * Blocked storage falls back to page memory. A changed payload gets a new key;
 * authentication changes intentionally do not change this bearer capability.
 */
export async function submissionAttempt(
  payload: unknown,
  previous: SubmissionAttempt | null,
  scope: SubmissionScope,
): Promise<SubmissionAttempt> {
  if (!globalThis.crypto?.getRandomValues || !globalThis.crypto.subtle?.digest) {
    throw new Error("التوليد الآمن لرمز الطلب غير متاح — افتح درعك عبر HTTPS في متصفح حديث");
  }
  const revision = revisions.get(scope) ?? 0;
  const serialized = JSON.stringify(payload);
  if (typeof serialized !== "string") throw new Error("بيانات الطلب غير صالحة");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  if (revision !== (revisions.get(scope) ?? 0)) throw new Error("أُلغيت محاولة الطلب السابقة");
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  for (const candidate of [previous, attempts.get(scope), persistedAttempt(scope)]) {
    if (validAttempt(candidate, fingerprint)) return retain(scope, candidate);
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return retain(scope, {
    fingerprint,
    idempotencyKey: Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    createdAt: now,
  });
}

/** An explicit new request must not reuse the receipt of a previous identical one. */
export function clearSubmissionAttempt(scope: SubmissionScope): void {
  revisions.set(scope, (revisions.get(scope) ?? 0) + 1);
  attempts.delete(scope);
  // A failed removal must not resurrect the previous receipt on the next read.
  skipPersisted.add(scope);
  try { globalThis.sessionStorage.removeItem(PREFIX + scope); } catch { /* Nothing persisted. */ }
}
