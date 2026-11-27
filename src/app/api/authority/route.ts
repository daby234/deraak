import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizePanel, denyPanel, denyBlocked, noStore } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

/**
 * بوابة الجهة الأمنية (وضع تجريبي) — واجهة منفصلة على /authority لمنسوبي
 * الجهات، معلقة بوضع التجريب حتى تعقد شراكة رسمية وتُوثّق إجراءات التشغيل.
 *
 * ضمانات الوضع التجريبي:
 * - الحالات المعروضة بالكامل اصطناعية (isDemo=true) — لا ضحايا حقيقيين.
 * - الإحالات الحقيقية المسجلة بموافقة أصحابها تظهر كعدّاد فقط دون أي تفاصيل.
 * - كل تحديث مكتوب عليه أنه تجريبي، ولا اتصال حي بأي جهة إطلاقاً.
 * - الحماية برمز وصول مستقل (AUTHORITY_KEY) مقارنة زمن-ثابتة.
 */

/**
 * إذن بوابة الجهة (v3.3.6): دور صريح "authority" (أو admin) بجلسة 2FA مفعلة،
 * أو مفتاح خادم انتقالي AUTHORITY_KEY من البيئة حصراً في ترويسة x-authority-key —
 * بلا قيمة صلبة، وغياب البيئة يعطل مسار المفتاح (fail-closed).
 */
async function gate(req: NextRequest) {
  // v3.3.9 — allowOwner:false حصراً: صلاحيات الجهة لا تمتد إليها قناة المالك
  return authorizePanel(req, { envVar: "AUTHORITY_KEY", header: "x-authority-key", roles: ["authority", "admin"], allowOwner: false });
}

/** مراحل الحالة الثمانية المعتمدة — تمييز صريح بين الاستلام والإحالة والتأكيد والإغلاق */
export const AUTHORITY_STATUSES = [
  { id: "received", label: "تم استلام البلاغ في المنصة" },
  { id: "initial-review", label: "قيد المراجعة الأولية" },
  { id: "awaiting-consent", label: "بانتظار موافقة الإحالة" },
  { id: "referred", label: "تمت الإحالة إلى الجهة المختصة" },
  { id: "authority-received", label: "أكدت الجهة استلام البلاغ" },
  { id: "processing", label: "قيد المعالجة" },
  { id: "need-info", label: "بانتظار معلومات إضافية" },
  { id: "closed", label: "تم إغلاق المتابعة" },
] as const;

const STATUS_IDS = AUTHORITY_STATUSES.map((s) => s.id) as unknown as [string, ...string[]];

interface TimelineEntry {
  at: string;
  label: string;
}
interface NoteEntry {
  at: string;
  author: string;
  text: string;
}
interface CommEntry {
  at: string;
  author: string;
  channel: string;
  text: string;
}

interface CaseShape {
  id: string;
  refCode: string;
  title: string;
  category: string;
  platform: string | null;
  priority: string;
  status: string;
  assignedReviewer: string | null;
  timeline: TimelineEntry[];
  notes: NoteEntry[];
  comms: CommEntry[];
  createdAt: string;
  updatedAt: string;
}

/** بذور الحالات التجريبية — بيانات اصطناعية بالكامل لأغراض العرض والاختبار */
const DEMO_SEED: Array<{
  refCode: string;
  title: string;
  category: string;
  platform: string;
  priority: string;
  status: string;
  reviewer: string;
  timeline: TimelineEntry[];
  notes: NoteEntry[];
  comms: CommEntry[];
}> = [
  {
    refCode: "NC-2025-001",
    title: "حالة تجريبية — تهديد بنشر محتوى عبر إنستغرام",
    category: "تهديد بنشر صور أو فيديو حميم",
    platform: "إنستغرام",
    priority: "high",
    status: "processing",
    reviewer: "أ. سالم الحميري",
    timeline: [
      { at: "2025-11-02T09:14:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-11-02T10:02:00.000Z", label: "قيد المراجعة الأولية" },
      { at: "2025-11-03T08:40:00.000Z", label: "تمت الإحالة إلى الجهة المختصة (تجريبي)" },
      { at: "2025-11-04T11:20:00.000Z", label: "أكدت الجهة استلام البلاغ (تجريبي)" },
      { at: "2025-11-06T13:05:00.000Z", label: "قيد المعالجة (تجريبي)" },
    ],
    notes: [{ at: "2025-11-03T08:45:00.000Z", author: "أ. سالم الحميري", text: "حالة تجريبية — الأولوية عالية حسب مؤشر الخطورة الآلي والتهديد النشط." }],
    comms: [{ at: "2025-11-04T11:30:00.000Z", author: "أ. سالم الحميري", channel: "رسالة داخل المنصة", text: "رسالة تجريبية لصاحب البلاغ: طلبنا إبقاء الأدلة كما هي دون تعديل." }],
  },
  {
    refCode: "NC-2025-002",
    title: "حالة تجريبية — ابتزاز مالي متكرر عبر واتساب",
    category: "ابتزاز مالي",
    platform: "واتساب",
    priority: "critical",
    status: "need-info",
    reviewer: "أ. نجاة العُديني",
    timeline: [
      { at: "2025-11-05T07:30:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-11-05T09:10:00.000Z", label: "قيد المراجعة الأولية" },
      { at: "2025-11-06T10:15:00.000Z", label: "تمت الإحالة إلى الجهة المختصة (تجريبي)" },
      { at: "2025-11-07T12:00:00.000Z", label: "بانتظار معلومات إضافية (تجريبي)" },
    ],
    notes: [{ at: "2025-11-07T12:05:00.000Z", author: "أ. نجاة العُديني", text: "حالة تجريبية — ننتظر لقطات شاشة إضافية لطلبات الدفعات." }],
    comms: [],
  },
  {
    refCode: "NC-2025-003",
    title: "حالة تجريبية — انتحال شخصية عبر فيسبوك",
    category: "انتحال شخصية أو ملفات مزيفة",
    platform: "فيسبوك",
    priority: "medium",
    status: "referred",
    reviewer: "أ. مراد الشعبي",
    timeline: [
      { at: "2025-11-08T06:50:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-11-08T08:25:00.000Z", label: "قيد المراجعة الأولية" },
      { at: "2025-11-09T09:30:00.000Z", label: "تمت الإحالة إلى الجهة المختصة (تجريبي)" },
    ],
    notes: [],
    comms: [],
  },
  {
    refCode: "NC-2025-004",
    title: "حالة تجريبية — اختراق حساب وتغيير بيانات الدخول",
    category: "اختراق حساب أو سرقة بيانات",
    platform: "واتساب",
    priority: "high",
    status: "authority-received",
    reviewer: "أ. سالم الحميري",
    timeline: [
      { at: "2025-11-10T05:45:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-11-10T07:00:00.000Z", label: "قيد المراجعة الأولية" },
      { at: "2025-11-11T09:40:00.000Z", label: "تمت الإحالة إلى الجهة المختصة (تجريبي)" },
      { at: "2025-11-12T10:55:00.000Z", label: "أكدت الجهة استلام البلاغ (تجريبي)" },
    ],
    notes: [],
    comms: [],
  },
  {
    refCode: "NC-2025-005",
    title: "حالة تجريبية — تهديدات متكررة عبر تيليجرام",
    category: "تهديدات مباشرة",
    platform: "تيليجرام",
    priority: "medium",
    status: "initial-review",
    reviewer: "أ. نجاة العُديني",
    timeline: [
      { at: "2025-11-13T04:35:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-11-13T06:20:00.000Z", label: "قيد المراجعة الأولية" },
    ],
    notes: [],
    comms: [],
  },
  {
    refCode: "NC-2025-006",
    title: "حالة تجريبية — تهديد بنشر محتوى وطلب مال (مغلقة)",
    category: "تهديد بنشر صور أو فيديو حميم",
    platform: "واتساب",
    priority: "high",
    status: "closed",
    reviewer: "أ. مراد الشعبي",
    timeline: [
      { at: "2025-10-28T10:00:00.000Z", label: "تم استلام البلاغ في المنصة" },
      { at: "2025-10-28T11:30:00.000Z", label: "قيد المراجعة الأولية" },
      { at: "2025-10-29T09:00:00.000Z", label: "تمت الإحالة إلى الجهة المختصة (تجريبي)" },
      { at: "2025-10-30T14:00:00.000Z", label: "أكدت الجهة استلام البلاغ (تجريبي)" },
      { at: "2025-11-09T16:00:00.000Z", label: "قيد المعالجة (تجريبي)" },
      { at: "2025-11-14T15:30:00.000Z", label: "تم إغلاق المتابعة بعد انتهاء الإجراءات الممكنة (تجريبي)" },
    ],
    notes: [{ at: "2025-11-14T15:35:00.000Z", author: "أ. مراد الشعبي", text: "حالة تجريبية — أُغلقت المتابعة وأُبلغ صاحب البلاغ بخياراته المتبقية." }],
    comms: [],
  },
];

async function ensureDemoSeed(): Promise<void> {
  const count = await db.authorityCase.count({ where: { isDemo: true } });
  if (count > 0) return;
  for (const c of DEMO_SEED) {
    await db.authorityCase.upsert({
      where: { refCode: c.refCode },
      update: {},
      create: {
        refCode: c.refCode,
        title: c.title,
        category: c.category,
        platform: c.platform,
        priority: c.priority,
        status: c.status,
        assignedReviewer: c.reviewer,
        isDemo: true,
        timelineJson: JSON.stringify(c.timeline),
        notesJson: JSON.stringify(c.notes),
        commsJson: JSON.stringify(c.comms),
      },
    });
  }
}

function shapeCase(c: {
  id: string;
  refCode: string;
  title: string;
  category: string;
  platform: string | null;
  priority: string;
  status: string;
  assignedReviewer: string | null;
  timelineJson: string;
  notesJson: string;
  commsJson: string;
  createdAt: Date;
  updatedAt: Date;
}): CaseShape {
  return {
    id: c.id,
    refCode: c.refCode,
    title: c.title,
    category: c.category,
    platform: c.platform,
    priority: c.priority,
    status: c.status,
    assignedReviewer: c.assignedReviewer,
    timeline: safeParse(c.timelineJson),
    notes: safeParse(c.notesJson),
    comms: safeParse(c.commsJson),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

function safeParse<T>(raw: string, fallback: T = [] as unknown as T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** GET — قائمة الحالات التجريبية + إحصاءات مختصرة + عدّاد الإحالات الحقيقية بلا تفاصيل */
export async function GET(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel("رمز الوصول غير صحيح");
  try {
    await ensureDemoSeed();
    const [demoCases, realCount, totalReports] = await Promise.all([
      db.authorityCase.findMany({ where: { isDemo: true }, orderBy: { createdAt: "desc" } }),
      db.authorityCase.count({ where: { isDemo: false } }),
      db.blackmailReport.count(),
    ]);
    const byStatus: Record<string, number> = {};
    for (const s of AUTHORITY_STATUSES) byStatus[s.id] = 0;
    for (const c of demoCases) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    return noStore(NextResponse.json({
      mode: "demo",
      statuses: AUTHORITY_STATUSES,
      stats: { demoTotal: demoCases.length, byStatus, realReferrals: realCount, platformReports: totalReports },
      cases: demoCases.map(shapeCase),
    }));
  } catch (e) {
    console.error("authority GET:", e);
    return NextResponse.json({ error: "تعذر جلب حالات البوابة الآن" }, { status: 500 });
  }
}

const patchSchema = z.object({
  refCode: z.string().trim().min(4).max(40),
  status: z.enum(STATUS_IDS).optional(),
  assignedReviewer: z.string().trim().max(80).optional(),
  note: z.string().trim().max(1000).optional(),
  comm: z.object({ channel: z.string().trim().max(60), text: z.string().trim().min(2).max(2000) }).optional(),
});

/** PATCH — تحديث حالة تجريبية: المرحلة، المراجع المكلف، ملاحظة داخلية، تواصل مع صاحب البلاغ */
export async function PATCH(req: NextRequest) {
  const auth = await gate(req);
  if (auth === "blocked") return denyBlocked();
  if (!auth) return denyPanel("رمز الوصول غير صحيح");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const d = parsed.data;
  try {
    const c = await db.authorityCase.findUnique({ where: { refCode: d.refCode } });
    if (!c) return NextResponse.json({ error: "لا توجد حالة بهذا المرجع" }, { status: 404 });
    if (!c.isDemo) {
      return NextResponse.json(
        { error: "حالة إحالة حقيقية — تحديثها معطل في الوضع التجريبي حتى تفعيل التعاون الرسمي" },
        { status: 403 }
      );
    }

    const at = new Date().toISOString();
    const timeline = safeParse<TimelineEntry[]>(c.timelineJson);
    const notes = safeParse<NoteEntry[]>(c.notesJson);
    const comms = safeParse<CommEntry[]>(c.commsJson);
    const author = d.assignedReviewer?.trim() || c.assignedReviewer || "مراجع البوابة";

    if (d.status && d.status !== c.status) {
      const label = AUTHORITY_STATUSES.find((s) => s.id === d.status)?.label ?? d.status;
      timeline.push({ at, label: `${label} (تجريبي)` });
    }
    if (d.note) notes.push({ at, author, text: d.note });
    if (d.comm) comms.push({ at, author, channel: d.comm.channel, text: d.comm.text });

    const updated = await db.authorityCase.update({
      where: { refCode: c.refCode },
      data: {
        status: d.status ?? c.status,
        assignedReviewer: d.assignedReviewer?.trim() || c.assignedReviewer,
        timelineJson: JSON.stringify(timeline),
        notesJson: JSON.stringify(notes),
        commsJson: JSON.stringify(comms),
      },
    });
    return noStore(NextResponse.json({ ok: true, case: shapeCase(updated) }));
  } catch (e) {
    console.error("authority PATCH:", e);
    return NextResponse.json({ error: "تعذر تحديث الحالة الآن" }, { status: 500 });
  }
}
