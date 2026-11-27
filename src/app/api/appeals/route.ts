import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { limitKeyed, identifierHash } from "@/lib/auth/rate-limit";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * الاعتذارات — عملية إعادة نظر ذات معنى مع حماية للضحايا الحساسين:
 * - POST للمسجل (أي حالة بما فيها المعلّق): اعتذار على حسابه مباشرة.
 * - POST للمحظور (بلا جلسة): مسار علني بالمعرف + تواصل اختياري —
 *   حد معدل صارم ورسالة نجاح موحدة (لا تعداد ولا تأكيد وجود الحساب).
 * - GET للمسجل: اعتذاراته وحالتها وقراراتها المعللة.
 * لا قرار آلي في الاتجاهين — القرار مراجعة بشرية من الإدارة دائماً.
 */

const GENERIC_OK = { ok: true, message: "استلمنا اعتذارك — ستدقّقه الإدارة البشرية وستصلك النتيجة عبر وسيلة التواصل إن أرفقتها" };

const publicSchema = z.object({
  username: z.string().trim().min(3, "أدخل معرف حسابك").max(32),
  contact: z.string().trim().max(120).optional().or(z.literal("")),
  message: z.string().trim().min(20, "اشرح حالتك بوضوح — 20 محرفاً على الأقل").max(2000),
});

const authedSchema = z.object({
  message: z.string().trim().min(20, "اشرح حالتك بوضوح — 20 محرفاً على الأقل").max(2000),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  const current = await currentUser(req);
  if (current) {
    const parsed = authedSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
    }
    const limit = limitKeyed(`appeal:${current.user.id}`, 3, 86_400_000);
    if (!limit.allowed) {
      return NextResponse.json({ error: "أرسلت اعتذاراً مؤخراً — انتظر 24 ساعة قبل اعتذار جديد" }, { status: 429 });
    }
    const appeal = await db.appeal.create({
      data: { userId: current.user.id, username: current.user.username, message: parsed.data.message },
    });
    await writeAudit({ req, actor: current.user, action: "auth-event", targetType: "appeal", targetId: appeal.id, meta: { event: "appeal-submitted" } });
    return NextResponse.json(GENERIC_OK);
  }

  // المسار العلني للمحظور — بلا جلسة
  const parsed = publicSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const identH = await identifierHash(`public-appeal:${parsed.data.username}`);
  const limit = limitKeyed(`appeal-pub:${identH}`, 2, 86_400_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "طلبات كثيرة — انتظر 24 ساعة ثم أعد الإرسال" }, { status: 429 });
  }
  const appeal = await db.appeal.create({
    data: {
      username: parsed.data.username.toLowerCase(),
      contact: parsed.data.contact?.trim() || null,
      message: parsed.data.message,
    },
  });
  await writeAudit({ req, action: "auth-event", targetType: "appeal", targetId: appeal.id, meta: { event: "appeal-submitted-public" } });
  return NextResponse.json(GENERIC_OK);
}

export async function GET(req: NextRequest) {
  const current = await currentUser(req);
  if (!current) return NextResponse.json({ error: "سجّل الدخول أولاً" }, { status: 401 });

  const appeals = await db.appeal.findMany({
    where: { userId: current.user.id },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, message: true, status: true, decisionReason: true, decidedAt: true, createdAt: true },
  });

  // آخر إجراء إشرافي على المستخدم — ليعرف سبب الحالة الحالية بصيغة رسمية
  const lastAction = await db.moderationEvent.findFirst({
    where: { targetUserId: current.user.id },
    orderBy: { createdAt: "desc" },
    select: { action: true, reason: true, createdAt: true, expiresAt: true },
  });

  return NextResponse.json({ appeals, lastAction });
}
