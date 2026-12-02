import { db } from "@/lib/db";
import { clientIpFrom, encryptIp, ipHash, maskIp } from "./ip";
import type { NextRequest, NextResponse } from "next/server";
import type { User } from "@prisma/client";

/**
 * سجل التدقيق الكلي — كل إجراء إشرافي وكشف IP وقرار اعتذار يُوثّق بفاعله
 * وسياقه ومبرره. IP يُخزَّن بصمة + نسخة مشفرة، والعرض الافتراضي مقنّع دائماً.
 */

export interface AuditInput {
  req?: NextRequest | Request;
  actor?: User | null;
  action: string;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
}

/** كتابة حدث تدقيق — meta تُقنَّع IP تلقائياً إن مرّ داخلها */
/** Critical access events must fail closed if their audit record cannot be saved. */
export async function writeAuditStrict(input: AuditInput): Promise<void> {
  const ip = input.req ? clientIpFrom(input.req) : "unknown";
  const [h, enc] = await Promise.all([ipHash(ip), encryptIp(ip)]);
  await db.auditLog.create({
    data: {
      actorId: input.actor?.id ?? null,
      actorRole: input.actor?.role ?? null,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metaJson: JSON.stringify({ ...(input.meta ?? {}), ipMasked: maskIp(ip) }),
      ipHash: h,
      ipEnc: enc,
    },
  });
}

/** Best-effort auditing for ordinary operations (preserves existing behavior). */
export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    await writeAuditStrict(input);
  } catch (err) {
    console.error("audit write failed:", err);
  }
}

// ===== إشارات الإساءة — استرشادية للمراجعة البشرية فقط، لا قرارات آلية =====

/**
 * تقييم إشارات التقديم المتكرر. القاعدة الملتزمة بالمواصفة:
 * - IP إشارة ضعيفة واحدة — NAT وشبكات مشتركة وVPN طبيعية ولا تُدين أحداً.
 * - العلم استرشادي حصراً: يفتح قائمة مراجعة بشرية ولا يمنع ولا يحظر آلياً.
 * - البلاغ غير المثبت أو الناقص — خصوصاً من ضحية ابتزاز — ليس بلاغاً كاذباً تلقائياً.
 */
export async function evaluateAbuseSignals(params: {
  ipHash: string | null;
  userId: string | null;
  value: string;
  kind: string;
}): Promise<{ flagged: boolean; reason?: string }> {
  if (!params.ipHash && !params.userId) return { flagged: false };
  const dayAgo = new Date(Date.now() - 86_400_000);

  // إشارة 1: تكرار نفس المحتوى المُبلَّغ عنه خلال اليوم (بعد إنشاء البلاغ الحالي)
  const identical = await db.threatReport
    .count({ where: { value: params.value, createdAt: { gte: dayAgo } } })
    .catch(() => 0);

  // إشارة 2: حجم تقديم مرتفع جداً من نفس بصمة الاتصال خلال اليوم (>40 محاولة)
  const volume = params.ipHash
    ? await db.loginAttempt.count({ where: { ipHash: params.ipHash, createdAt: { gte: dayAgo } } }).catch(() => 0)
    : 0;

  // إشارة 3: مالك مسجل قدّم أكثر من 10 بلاغات مجتمعية في يوم واحد
  const owned = params.userId
    ? await db.threatReport.count({ where: { ownerId: params.userId, createdAt: { gte: dayAgo } } }).catch(() => 0)
    : 0;

  if (identical >= 5) {
    await db.abuseFlag
      .create({
        data: {
          subjectUserId: params.userId,
          ipHash: params.ipHash,
          kind: "spam",
          signalsJson: JSON.stringify({
            signal: "identical-value-repeat",
            identicalReports24h: identical,
            note: "تكرار محتوى مطابق خلال يوم — مراجعة بشرية قبل أي إجراء",
          }),
        },
      })
      .catch(() => undefined);
    return { flagged: true, reason: "تكرار محتوى مطابق" };
  }
  if (volume >= 40) {
    await db.abuseFlag
      .create({
        data: {
          subjectUserId: params.userId,
          ipHash: params.ipHash,
          kind: "fraud-pattern",
          signalsJson: JSON.stringify({
            signal: "high-volume-attempts",
            attempts24h: volume,
            note: "حجم محاولات مرتفع من نفس بصمة الاتصال — قد تكون شبكة مشتركة؛ مراجعة بشرية",
          }),
        },
      })
      .catch(() => undefined);
    return { flagged: true, reason: "حجم محاولات مرتفع" };
  }
  if (owned >= 10) {
    await db.abuseFlag
      .create({
        data: {
          subjectUserId: params.userId,
          ipHash: params.ipHash,
          kind: "fraud-pattern",
          signalsJson: JSON.stringify({
            signal: "high-volume-owned-reports",
            ownedReports24h: owned,
            note: "حجم بلاغات مرتفع من نفس الحساب خلال يوم — مراجعة بشرية",
          }),
        },
      })
      .catch(() => undefined);
    return { flagged: true, reason: "حجم بلاغات مرتفع من الحساب" };
  }
  return { flagged: false };
}
