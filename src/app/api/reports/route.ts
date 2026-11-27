import { NextResponse, NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { CATEGORIES } from "@/lib/constants";
import { generateDeletionPin, hashDeletionPin } from "@/lib/blackmail/pin";
import { randomBytes } from "node:crypto";
import { currentUser } from "@/lib/auth/session";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { evaluateAbuseSignals } from "@/lib/auth/audit";

/** أبجدية مراجع البلاغات العامة — بلا أحرف متشابهة (I O 0 1 L مستبعدة) */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function generatePublicReference(): string {
  const bytes = randomBytes(6);
  let code = "";
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return `PB-${code}`;
}

const reportSchema = z.object({
  kind: z.enum(["url", "phone", "message"]),
  value: z.string().min(3, "القيمة المُبلَّغ عنها قصيرة جداً").max(2000),
  category: z.enum(CATEGORIES),
  description: z.string().max(500).optional(),
});

// أنواع تصنف خطورتها عالية تلقائياً
const HIGH_SEVERITY_CATEGORIES = new Set([
  "انتحال جهة حكومية",
  "انتحال بنك أو محفظة",
  "انتحال شركة اتصالات أو شركة",
  "جوائز وسحوبات وهمية",
]);

/** حقول العرض العام فقط — لا هاشات الرموز ولا أي بيانات داخلية */
const PUBLIC_SELECT = {
  id: true,
  kind: true,
  value: true,
  category: true,
  description: true,
  severity: true,
  reporter: true,
  verified: true,
  status: true,
  reviewedAt: true,
  createdAt: true,
} as const;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(50, Number(searchParams.get("limit") ?? 20) || 20);
    // المرفوضة من فريق درعك لا تظهر للعامة — وتبقى مؤرشفة للمراجعة
    const reports = await db.threatReport.findMany({
      where: { status: { not: "rejected" } },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: PUBLIC_SELECT,
    });
    const total = await db.threatReport.count({ where: { status: { not: "rejected" } } });
    return NextResponse.json({ reports, total });
  } catch (err) {
    console.error("reports GET error:", err);
    return NextResponse.json({ error: "تعذر جلب البلاغات" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  // حظر IP إشرافي — يرد العنوان المحظور عند الباب قبل أي معالجة
  const banReject = await ipBanGuard(request);
  if (banReject) return banReject;

  try {
    const body = await request.json();
    const parsed = reportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
        { status: 400 }
      );
    }
    const { kind, value, category, description } = parsed.data;

    // منع التكرار المتكرر خلال آخر دقيقة (حماية بسيطة من السبام)
    const recent = await db.threatReport.findFirst({
      where: {
        kind,
        value: value.trim(),
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
    });
    if (recent) {
      return NextResponse.json(
        { error: "تم استلام بلاغ مطابق قبل لحظات — شكراً لك، لا حاجة للتكرار" },
        { status: 429 }
      );
    }

    const reporter = "مستخدم #" + Math.floor(1000 + Math.random() * 9000);
    // مرجع فريد + رمز حذف ذاتي — الرمز يُعرض مرة واحدة ويُخزَّن HMAC فقط
    let reference = generatePublicReference();
    for (let i = 0; i < 5; i++) {
      const clash = await db.threatReport.findUnique({ where: { reference } });
      if (!clash) break;
      reference = generatePublicReference();
    }
    const deletionPin = generateDeletionPin();
    const deletionPinHash = await hashDeletionPin(deletionPin);

    // ملكية البلاغ تُثبت من جلسة الخادم (كوكي HttpOnly) حصراً — أي معرف
    // قادم من العميل يُتجاهل تماماً ولا يعامل أبداً كإثبات ملكية
    const current = await currentUser(request);
    const owner = current && current.user.status !== "banned" ? current.user : null;

    const report = await db.threatReport.create({
      data: {
        kind,
        value: value.trim(),
        category,
        description: description?.trim() || null,
        severity: HIGH_SEVERITY_CATEGORIES.has(category) ? "dangerous" : "suspicious",
        reporter,
        // شرط التوثيق: كل بلاغ جديد يبدأ «بانتظار المراجعة» — لا توثيق تلقائي
        // ولا توثيق بعدد الأصوات — التوثيق قرار بشري من لوحة إدارة التوثيق فقط
        status: "pending",
        reference,
        deletionPinHash,
        ownerId: owner?.id ?? null,
        ownedAt: owner ? new Date() : null,
      },
    });

    // إشارات الإساءة استرشادية حصراً — تفتح قائمة مراجعة بشرية ولا تمنع ولا تُدين أحداً
    const ipHashValue = await ipHash(clientIpFrom(request));
    void evaluateAbuseSignals({
      ipHash: ipHashValue,
      userId: owner?.id ?? null,
      value: value.trim(),
      kind,
    }).catch(() => undefined);
    return NextResponse.json(
      {
        report: {
          id: report.id,
          kind: report.kind,
          value: report.value,
          category: report.category,
          severity: report.severity,
          reporter: report.reporter,
          status: report.status,
          createdAt: report.createdAt,
        },
        reference,
        deletionPin,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("reports POST error:", err);
    return NextResponse.json({ error: "تعذر إرسال البلاغ، حاول مجدداً" }, { status: 500 });
  }
}
