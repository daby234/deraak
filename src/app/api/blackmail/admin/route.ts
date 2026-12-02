import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizePanel, auditActor, denyPanel, denyBlocked, noStore } from "@/lib/auth/admin-auth";
import { writeAudit, writeAuditStrict } from "@/lib/auth/audit";
import { decryptIp } from "@/lib/auth/ip";

/**
 * الواجهة الإدارية لبلاغات الابتزاز — للمالك/فريق المراجعة فقط.
 *
 * الحماية مزدوجة كالتصميم المعتمد في المنصة:
 * 1) بوابة واجهية: الوحدة مخفية ولا تُفتح إلا بمفتاحها السري المنفصل
 *    في البحث الرئيسي (برمز مختلف عن لوحة إدارة التوثيق).
 * 2) حماية حقيقية على الخادم (v3.3.6): كل طلب يتطلب جلسة إشرافية (admin/moderator
 *    بـ2FA مفعلة) أو رمز خادم انتقالي ABUSE_ADMIN_KEY في ترويسة x-admin-key حصراً —
 *    بلا قيمة صلبة برمجياً وغياب البيئة يعطل المسار (fail-closed)، ومفتاح في
 *    الرابط (?key=) مرفوض صراحة. رمز اللوحة مستقل عن ADMIN_KEY.
 *
 * GET            → قائمة ملخصة لكل البلاغات + إحصاءات الحالات
 * GET ?ref=AB-…  → تفاصيل بلاغ واحد كاملة (الوصف، الدفتر، الرسائل)
 * PATCH          → تحديث حالة البلاغ أو إضافة رسالة دعم خاصة
 *                  تظهر لصاحب البلاغ عبر رمز التتبع
 */



const VALID_STATUS = ["received", "review", "action", "resolved"] as const;
const STATUS_LABELS: Record<string, string> = {
  received: "تم الاستلام",
  review: "قيد المراجعة",
  action: "إجراء جارٍ",
  resolved: "تم الحل",
};

async function gate(req: NextRequest) {
  return authorizePanel(req, { envVar: "ABUSE_ADMIN_KEY", header: "x-admin-key" });
}

export async function GET(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel();

  const ref = new URL(req.url).searchParams.get("ref")?.trim();

  if (ref) {
    const r = await db.blackmailReport.findFirst({ where: { reference: ref } });
    if (!r) return noStore(NextResponse.json({ error: "لا بلاغ بهذا المرجع" }, { status: 404 }));
    // An IP is sensitive evidence: only an owner or a 2FA-verified admin
    // can reveal it. Moderators and transitional server keys cannot.
    const canRevealIp = auth === "owner" ||
      (typeof auth !== "string" && auth.user.role === "admin");
    let reporterIp: string | null = null;
    if (canRevealIp && r.reporterIpEncrypted) {
      try {
        await writeAuditStrict({
          req, actor: auditActor(auth), action: "admin-action",
          targetType: "blackmail-report", targetId: r.reference,
          meta: { event: "reporter-ip-reveal", via: auth === "owner" ? "owner-session" : "admin-session" },
        });
        reporterIp = await decryptIp(r.reporterIpEncrypted);
      } catch {
        return noStore(NextResponse.json({ error: "تعذر تسجيل الاطلاع على عنوان IP" }, { status: 503 }));
      }
    }
    return noStore(NextResponse.json({
      report: {
        reference: r.reference,
        reporterIp,
        category: r.category,
        platform: r.platform,
        description: r.description,
        suspectHint: r.suspectHint ?? "",
        incidentDate: r.incidentDate?.toISOString() ?? null,
        contactPref: r.contactPref,
        contactValue: r.contactValue ?? "",
        status: r.status,
        riskLevel: r.riskLevel ?? null,
        timeline: JSON.parse(r.timelineJson) as Array<{ at: string; label: string }>,
        messages: JSON.parse(r.messagesJson) as Array<{ at: string; text: string }>,
        createdAt: r.createdAt.toISOString(),
      },
    }));
  }

  // v3.4.0 — ترشيح وبحث وترقيم: كانت القائمة مقصورة على أحدث 50 بلا فلترة،
  // فبلاغات أقدم كانت غير مرئية للإشراف إطلاقاً. الآن: status/q/offset/take
  // (سقف take=100) مع إجمالي المطابقات ومؤشر الصفحة التالية — نفس البوابة
  // والحراسة حرفياً.
  const sp = req.nextUrl.searchParams;
  const statusParam = sp.get("status")?.trim();
  const q = sp.get("q")?.trim().toUpperCase() ?? "";
  const take = Math.min(100, Math.max(1, Number(sp.get("take") ?? 50) || 50));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);

  const where: { status?: string; reference?: { contains: string } } = {};
  if (statusParam && VALID_STATUS.includes(statusParam as (typeof VALID_STATUS)[number])) {
    where.status = statusParam;
  }
  if (q) where.reference = { contains: q };

  const hasWhere = Object.keys(where).length > 0;

  const [list, counts, filteredTotal] = await Promise.all([
    db.blackmailReport.findMany({
      where: hasWhere ? where : undefined,
      orderBy: { createdAt: "desc" },
      take,
      skip: offset,
      select: {
        reference: true,
        category: true,
        platform: true,
        status: true,
        riskLevel: true,
        contactPref: true,
        createdAt: true,
        messagesJson: true,
      },
    }),
    db.blackmailReport.groupBy({ by: ["status"], _count: { _all: true } }),
    db.blackmailReport.count({ where: hasWhere ? where : undefined }),
  ]);

  const stats = { total: 0, received: 0, review: 0, action: 0, resolved: 0 };
  for (const c of counts) {
    const n = c._count._all;
    stats.total += n;
    if (c.status in stats) stats[c.status as keyof typeof stats] = n;
  }

  return noStore(NextResponse.json({
    stats,
    filteredTotal,
    nextOffset: offset + list.length < filteredTotal ? offset + list.length : null,
    reports: list.map((r) => ({
      reference: r.reference,
      category: r.category,
      platform: r.platform,
      status: r.status,
      riskLevel: r.riskLevel ?? null,
      contactPref: r.contactPref,
      createdAt: r.createdAt.toISOString(),
      messageCount: (JSON.parse(r.messagesJson) as unknown[]).length,
    })),
  }));
}

export async function PATCH(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) {
    return denyPanel();
  }

  let body: { reference?: string; action?: string; value?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  const reference = body.reference?.trim();
  const act = body.action;
  const value = body.value?.trim() ?? "";
  if (!reference || !act) {
    return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
  }

  const report = await db.blackmailReport.findFirst({ where: { reference } });
  if (!report) return NextResponse.json({ error: "لا بلاغ بهذا المرجع" }, { status: 404 });

  const now = new Date().toISOString();
  const timeline = JSON.parse(report.timelineJson) as Array<{ at: string; label: string }>;
  const messages = JSON.parse(report.messagesJson) as Array<{ at: string; text: string }>;

  if (act === "status") {
    if (!VALID_STATUS.includes(value as (typeof VALID_STATUS)[number])) {
      return NextResponse.json({ error: "حالة غير معروفة" }, { status: 400 });
    }
    if (value === report.status) {
      return NextResponse.json({ message: `البلاغ ${reference} على هذه الحالة أصلاً` });
    }
    timeline.push({ at: now, label: `تحديث الحالة: ${STATUS_LABELS[value] ?? value}` });
    await db.blackmailReport.update({
      where: { id: report.id },
      data: { status: value, timelineJson: JSON.stringify(timeline) },
    });
    await writeAudit({
      req, actor: auditActor(auth), action: "admin-action",
      targetType: "blackmail-report", targetId: reference,
      meta: { event: "abuse-status-update", status: value, via: auth === "env-key" ? "server-key" : typeof auth === "string" ? "owner-session" : auth.user.role },
    });
    return noStore(NextResponse.json({ message: `تم تحديث حالة ${reference} إلى: ${STATUS_LABELS[value] ?? value}` }));
  }

  if (act === "message") {
    if (value.length < 2 || value.length > 1200) {
      return NextResponse.json({ error: "الرسالة يجب أن تكون بين حرفين و1200 حرف" }, { status: 400 });
    }
    messages.push({ at: now, text: value });
    timeline.push({ at: now, label: "وصلت رسالة دعم خاصة لصاحب البلاغ" });
    await db.blackmailReport.update({
      where: { id: report.id },
      data: { messagesJson: JSON.stringify(messages), timelineJson: JSON.stringify(timeline) },
    });
    await writeAudit({
      req, actor: auditActor(auth), action: "admin-action",
      targetType: "blackmail-report", targetId: reference,
      meta: { event: "abuse-support-message", via: auth === "env-key" ? "server-key" : typeof auth === "string" ? "owner-session" : auth.user.role },
    });
    return noStore(NextResponse.json({ message: `أُرسلت رسالة الدعم — ستظهر لصاحب ${reference} عبر رمز التتبع` }));
  }

  return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 });
}
