/**
 * قراءة بلاغات الابتزاز المخزنة — للمالك فقط، قراءة فقط بلا أي تعديل.
 * الاستخدام:
 *   bun scripts/view-blackmail-reports.ts            → ملخص كل البلاغات (حقول غير حساسة)
 *   bun scripts/view-blackmail-reports.ts AB-4F7K2Q  → تفاصيل بلاغ محدد بكامل حقله
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const ref = process.argv[2]?.trim();

try {
  if (ref) {
    // عرض تفصيلي لبلاغ واحد بالمرجع
    const r = await db.blackmailReport.findFirst({ where: { reference: ref } });
    if (!r) {
      console.log(`لا يوجد بلاغ بالمرجع ${ref}`);
    } else {
      console.log("=== تفاصيل البلاغ", r.reference, "===");
      console.log(JSON.stringify({
        reference: r.reference,
        category: r.category,
        platform: r.platform,
        description: r.description,
        suspectHint: r.suspectHint ?? "(بلا)",
        incidentDate: r.incidentDate,
        contactPref: r.contactPref,
        status: r.status,
        riskLevel: r.riskLevel ?? "(بلا)",
        timeline: r.timelineJson,
        messages: r.messagesJson,
        createdAt: r.createdAt,
      }, null, 2));
    }
  } else {
    // ملخص كل البلاغات — حقول التعريف فقط دون نصوص الوصف
    const list = await db.blackmailReport.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        reference: true, category: true, platform: true,
        status: true, riskLevel: true, createdAt: true,
      },
    });
    console.log(`عدد بلاغات الابتزاز المخزنة: ${list.length}`);
    for (const r of list) {
      console.log(
        `${r.reference} | ${r.category} | ${r.platform} | الحالة: ${r.status} | الخطورة: ${r.riskLevel ?? "—"} | ${r.createdAt.toISOString()}`
      );
    }
  }
} finally {
  await db.$disconnect();
}
