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
 * إدارة البلاغ المجتمعي/الحذف الذاتي — لصاحب البلاغ حصراً بالمرجع + رمز الحذف،
 * أو بجلسة المالك المسجل منذ v3.3 (تحقق خادمي من كوكي HttpOnly).
 * نفس قواعد مسار بلاغات الابتزاز بالضبط:
 * - الحذف مسموح ما دام authorityProcessingStartedAt فارغاً (البلاغات المجتمعية
 *   غير المُحالة تبقى أهلاً للحذف) — القفل حاكم على مسار الرمز ومسار المالك معاً.
 * - بداية المعالجة الرسمية من workflow الجهة حصراً (/api/authority/processing)
 *   — المراجعة الداخلية/التوثيق من لوحة الإدارة لا تقفل الحذف.
 * - فشلات عامة متطابقة بلا تعداد، وحجب تخمين حسب IP، ومعاملة ذرّية للحذف،
 *   وإعادة تحقق داخل المعاملة — بلا سباق بين بداية المعالجة وحذف المالك.
 */
const GENERIC_FAIL = {
  error: "لا يمكن التحقق من هذه البيانات — تأكد من الرقم المرجعي ورمز الحذف السري",
};
const LOCKED_FAIL = {
  locked: true,
  error: "بدأت الجهة المختصة معالجة هذا البلاغ. لا يمكن حذفه ذاتياً. لطلب الحذف، تواصل مع الجهة المختصة.",
};

const bodySchema = z.object({
  reference: z.string().trim().regex(/^PB-[A-Z2-9]{6}$/i, GENERIC_FAIL.error),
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
    // الملكية تُقرأ من الخادم حصراً ولا يُقبل أي معرف من العميل
    const owner = (await currentUser(req))?.user ?? null;
    const report = await db.threatReport.findUnique({ where: { reference } });
    if (!report) {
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
        await recordManageFailure(ip);
        return NextResponse.json(GENERIC_FAIL, { status: 403 });
      }
      const ok = await verifyDeletionPin(pin, report.deletionPinHash);
      if (!ok) {
        await recordManageFailure(ip);
        return NextResponse.json(GENERIC_FAIL, { status: 403 });
      }
    }

    if (action === "check") {
      return NextResponse.json({
        kind: "public",
        reference: report.reference,
        category: report.category,
        platform: report.kind === "url" ? "رابط" : report.kind === "phone" ? "رقم هاتف" : "رسالة",
        status: report.status,
        createdAt: report.createdAt.toISOString(),
        deletable: report.authorityProcessingStartedAt === null,
        authorityProcessingStartedAt: report.authorityProcessingStartedAt?.toISOString() ?? null,
        ownerVerified: isOwner,
      });
    }

    // action === "delete" — تحقق مزدوج داخل المعاملة
    const deleted = await db.$transaction(async (tx) => {
      const fresh = await tx.threatReport.findUnique({ where: { reference } });
      if (!fresh) return "gone" as const;
      if (!isOwner) {
        if (!fresh.deletionPinHash) return "gone" as const;
        const stillOwner = await verifyDeletionPin(pin, fresh.deletionPinHash);
        if (!stillOwner) return "gone" as const;
      }
      if (fresh.authorityProcessingStartedAt) return "locked" as const;
      await tx.threatReport.delete({ where: { reference } });
      return "deleted" as const;
    });

    if (deleted === "deleted" && isOwner) {
      await writeAudit({ req, actor: owner, action: "auth-event", targetType: "report", targetId: reference, meta: { event: "owner-delete", kind: "public" } });
    }

    if (deleted === "locked") {
      return NextResponse.json(LOCKED_FAIL, { status: 423 });
    }
    if (deleted === "gone") {
      return NextResponse.json(GENERIC_FAIL, { status: 403 });
    }
    return NextResponse.json({
      deleted: true,
      kind: "public",
      reference,
      note: "حُذف البلاغ المجتمعي من المنصة نهائياً — لا ضمان حذف نسخ سابقة في النسخ الاحتياطية أو لقطات شاشة أخدها آخرون قبل الحذف",
    });
  } catch (e) {
    console.error("reports/manage:", e);
    return NextResponse.json({ error: "تعذر إتمام العملية الآن — أعد المحاولة" }, { status: 500 });
  }
}
