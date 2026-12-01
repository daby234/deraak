import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkManageRate, manageGuessBlocked, recordManageFailure } from "@/lib/blackmail/rate-limit";
import { isValidPinFormat, verifyDeletionPin } from "@/lib/blackmail/pin";
import { currentUser } from "@/lib/auth/session";
import { writeAudit } from "@/lib/auth/audit";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * إدارة البلاغ السري/الحذف الذاتي — لصاحب البلاغ حصراً بالمرجع + رمز الحذف.
 *
 * القاعدة الحاكمة على الخادم (الواجهة ليست حماية):
 * - الحذف الذاتي مسموح فقط ما دام authorityProcessingStartedAt فارغاً.
 * - بداية المعالجة الرسمية تُسجَّل من workflow الجهة المختصة حصراً
 *   (/api/authority/processing) — المراجعة الداخلية العادية لا تضبطها،
 *   ولا يملك أي مسؤول عادي مساراً لإزالتها أو تجاوزها.
 * - الفحص والحذف داخل معاملة واحدة (إعادة تحقق داخل المعاملة) — بلا سباق
 *   بين بداية المعالجة وحذف المالك على SQLite المتسلسل للكتابة.
 * - استجابات عامة متطابقة لكل الفشلات (رمز خاطئ / مرجع غير موجود / بلاغ
 *   بلا رمز من النسخ السابقة) — لا تعداد للبلاغات ولا كشف وجودها.
 * - تخمين متكرر يُحجب حسب IP (8 فشلات / 15 دقيقة) + حد معدل عام.
 */
const GENERIC_FAIL = {
  error: "لا يمكن التحقق من هذه البيانات — تأكد من الرقم المرجعي ورمز الحذف السري",
};
const LOCKED_FAIL = {
  locked: true,
  error: "بدأت الجهة المختصة معالجة هذا البلاغ. لا يمكن حذفه ذاتياً. لطلب الحذف، تواصل مع الجهة المختصة.",
};

const bodySchema = z.object({
  reference: z.string().trim().regex(/^AB-[A-Z2-9]{6}$/i, GENERIC_FAIL.error),
  pin: z.string().trim(),
  action: z.enum(["check", "delete"]),
});

function clientIp(req: NextRequest): string {
  // سياسة الوكيل الموثوق الموحدة — بلا ثقة بأي ترويسة غير موثوقة
  return getIP(req);
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);

  const rate = await checkManageRate(ip);
  if (rate.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSec ?? 30) } }
    );
  }
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم جرّب` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }
  if (await manageGuessBlocked(ip)) {
    return NextResponse.json(
      { error: "محاولات تحقق فاشلة متكررة — الخدمة محجوبة مؤقتاً لهذا الجهاز (15 دقيقة)" },
      { status: 429, headers: { "Retry-After": "900" } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(GENERIC_FAIL, { status: 400 });
  }
  const reference = parsed.data.reference.toUpperCase();
  const pin = parsed.data.pin.toUpperCase();
  const action = parsed.data.action;

  try {
    // مسار المالك منذ v3.3: صاحب البلاغ المسجل يتحقق بجلسته بلا رمز حذف —
    // الملكية تُقرأ من الخادم حصراً، وقفل المعالجة الرسمية يظل حاكماً على المسارين
    const owner = (await currentUser(req))?.user ?? null;
    const report = await db.blackmailReport.findUnique({ where: { reference } });
    if (!report) {
      // بلاغ غير موجود — نفس الاستجابة تماماً كبقية الفشلات (بلا تعداد)
      await recordManageFailure(ip);
      return NextResponse.json(GENERIC_FAIL, { status: 403 });
    }
    const isOwner = !!(owner && report.ownerId === owner.id);
    if (!isOwner) {
      if (!isValidPinFormat(pin)) {
        // صاحب الجلسة يمر بلا رمز؛ صيغة الرمز شرط لمسار الرمز حصراً
        await recordManageFailure(ip);
        return NextResponse.json(GENERIC_FAIL, { status: 403 });
      }
      if (!report.deletionPinHash) {
        // بلاغ قديم من نسخة سابقة بلا رمز حذف — نفس الاستجابة تماماً
        await recordManageFailure(ip);
        return NextResponse.json(GENERIC_FAIL, { status: 403 });
      }
      const ok = await verifyDeletionPin(pin, report.deletionPinHash);
      if (!ok) {
        await recordManageFailure(ip);
        return NextResponse.json(GENERIC_FAIL, { status: 403 });
      }
    }

    // ===== التحقق نجح — صاحب البلاغ موثق (رمز أو جلسة مالك) =====
    if (action === "check") {
      return NextResponse.json({
        kind: "blackmail",
        reference: report.reference,
        category: report.category,
        platform: report.platform,
        status: report.status,
        createdAt: report.createdAt.toISOString(),
        deletable: report.authorityProcessingStartedAt === null,
        authorityProcessingStartedAt: report.authorityProcessingStartedAt?.toISOString() ?? null,
        ownerVerified: isOwner,
      });
    }

    // action === "delete" — تحقق مزدوج داخل المعاملة ذاتها لمنع أي سباق
    const deleted = await db.$transaction(async (tx) => {
      const fresh = await tx.blackmailReport.findUnique({ where: { reference } });
      if (!fresh) return "gone" as const;
      if (!isOwner) {
        if (!fresh.deletionPinHash) return "gone" as const;
        const stillOwner = await verifyDeletionPin(pin, fresh.deletionPinHash);
        if (!stillOwner) return "gone" as const;
      }
      if (fresh.authorityProcessingStartedAt) return "locked" as const;
      // سجلات الإحالة الحقيقية المرتبطة — لم تغادر المنصة أبداً فتُحذف معه
      await tx.authorityCase.deleteMany({ where: { linkedReportRef: reference, isDemo: false } });
      await tx.blackmailReport.delete({ where: { reference } });
      return "deleted" as const;
    });

    if (deleted === "deleted" && isOwner) {
      await writeAudit({ req, actor: owner, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "owner-delete", kind: "blackmail" } });
    }

    if (deleted === "locked") {
      return NextResponse.json(LOCKED_FAIL, { status: 423 });
    }
    if (deleted === "gone") {
      return NextResponse.json(GENERIC_FAIL, { status: 403 });
    }
    return NextResponse.json({
      deleted: true,
      kind: "blackmail",
      reference,
      note: "حُذف البلاغ وسجلاته المرتبطة في هذه المنصة نهائياً — لا ضمان حذف نسخ سابقة في النسخ الاحتياطية، ولا حذف لأي شيء في أنظمة خارجية",
    });
  } catch (e) {
    console.error("blackmail/manage:", e instanceof Error ? e.name : "unknown");
    return NextResponse.json({ error: "تعذر إتمام العملية الآن — أعد المحاولة" }, { status: 500 });
  }
}
