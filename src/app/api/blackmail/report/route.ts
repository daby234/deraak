import { NextResponse, NextRequest } from "next/server";
import { z } from "zod";
import { checkSubmitRate } from "@/lib/blackmail/rate-limit";
import { generateAccessCode, generateReference, sha256Hex } from "@/lib/blackmail/crypto";
import { generateDeletionPin, hashDeletionPin } from "@/lib/blackmail/pin";
import { BLACKMAIL_CATEGORIES, BLACKMAIL_PLATFORMS } from "@/lib/blackmail/constants";
import { localRiskAssessment, LEVEL_LABELS } from "@/lib/ai/engines";
import { currentUser } from "@/lib/auth/session";
import { getIP, ipHash, encryptIp } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";
import { randomBytes } from "node:crypto";
import { readBoundedJson, RequestBodyError } from "@/lib/security/request-body";
import { recoverSubmission, saveSubmission, submissionIdentity, SubmissionError } from "@/lib/blackmail/submissions";

export const runtime = "nodejs";

/**
 * POST /api/blackmail/report — استلام بلاغ ابتزاز سرّي/مجهول.
 *
 * ضمانات التصميم:
 * - قناة التواصل اختيارية؛ النصوص الحرة قد تحتوي بيانات شخصية وتُشفّر في التخزين.
 * - رمز التتبع يُخزَّن كبصمة؛ إيصال استعادة مشفّر لمدة 24 ساعة متاح بمفتاح المحاولة فقط.
 * - البلاغ لا يُنشر ولا يُرسل تلقائياً لأي جهة — يبقى في قاعدة هذه المنصة.
 */
const bodySchema = z.object({
  idempotencyKey: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  category: z.enum(BLACKMAIL_CATEGORIES),
  platform: z.enum(BLACKMAIL_PLATFORMS),
  description: z.string().trim().min(20, "الوصف قصير جداً — 20 حرفاً على الأقل لتتمكن المراجعة من فهم الحالة").max(2000),
  suspectHint: z.string().trim().max(300).optional().or(z.literal("")),
  incidentDate: z.string().optional().or(z.literal("")),
  contactPref: z.enum(["none", "email", "messenger", "inapp"]).default("none"),
  contactValue: z.string().trim().max(120).optional().or(z.literal("")),
  // ===== حقول التحول — مساعد درعك والموافقات الصريحة =====
  source: z.enum(["form", "assistant"]).default("form"),
  /** موافقة صريحة منفصلة على الإحالة المستقبلية — لا تُحدد مسبقاً ولا تُحال لأي جهة الآن */
  consentReferral: z.boolean().default(false),
  /** ملخص إجابات المحادثة (JSON) — سياق للمراجعة دون بيانات تعريفية */
  assistantJson: z.string().max(6000).optional().or(z.literal("")),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}

export async function POST(request: NextRequest) {
  // v3.4.6 — حظر IP الإشرافي الموثق يرد المحظور عند الباب حصراً على تقديم
  // البلاغات؛ المساندة الطارئة تبقى مفتوحة عمدياً (عدالة NAT — بلا حجب عشوائي).
  const banReject = await ipBanGuard(request);
  if (banReject) return banReject;

  const ip = getIP(request);
  // Capture server-observed address for guest and signed-in reports alike.
  // Never accept IPs from the JSON payload. Unknown addresses remain null.
  let reporterIpEncrypted: string | null;
  try {
    reporterIpEncrypted = await encryptIp(ip);
  } catch {
    console.error("blackmail/report: unable to encrypt reporter IP");
    return bad("تعذر إعداد البلاغ الآمن حاليًا", 503);
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 32 * 1024);
  } catch (error) {
    return bad("بيانات غير صالحة أو أكبر من الحد المسموح", error instanceof RequestBodyError ? error.status : 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");
  }
  const d = parsed.data;

  // قناة التواصل اختيارية: إن اختار قناة فلا بد من قيمة صالحة، وإن قال «بدون تواصل» نتجاهل أي قيمة
  let contactValue: string | null = null;
  if (d.contactPref === "email" || d.contactPref === "messenger") {
    const v = (d.contactValue ?? "").trim();
    if (!v) return bad("اخترت قناة تواصل — اكتب عنوانها، أو غيّر الاختيار إلى «بدون تواصل»");
    if (d.contactPref === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      return bad("صيغة البريد الإلكتروني غير صحيحة");
    }
    contactValue = v;
  }

  const incidentDate = d.incidentDate ? new Date(d.incidentDate) : null;
  if (incidentDate && (Number.isNaN(incidentDate.getTime()) || incidentDate.getTime() > Date.now())) {
    return bad("تاريخ الحادث لا يمكن أن يكون في المستقبل");
  }

  // v3.6.1 — ملكية البلاغ تُستخرج من جلسة الخادم **قبل** حساب بصمة منع التكرار:
  // هوية الحساب أولوية على هاش IP كي لا يتصادم حسابان يشتركان في IP في البصمة،
  // ويبقى منع التكرار فعالاً للحساب نفسه. للزائر: هاش IP وفق السياسة الحالية.
  const owner = (await currentUser(request))?.user ?? null;
  const ownerRef: string | null = owner?.id ?? null;
  const { idempotencyKey, ...payload } = d;
  const attempt = submissionIdentity("report", payload, ownerRef, idempotencyKey);
  try {
    const previous = await recoverSubmission(attempt);
    if (previous) return NextResponse.json(previous, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return bad(error instanceof SubmissionError ? error.message : "تعذر استعادة تأكيد التقديم الآن", error instanceof SubmissionError ? error.status : 503);
  }
  const rate = await checkSubmitRate(ip);
  if (rate.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSec ?? 30) } }
    );
  }
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `تجاوزت حد البلاغات المؤقت — حاول بعد ${rate.retryAfterSec ?? 60} ثانية` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }

  // v3.5.1 — منع التكرار الخادمي: بصمة (هوية + محتوى) — النقر المزدوج أو
  // إعادة الإرسال على شبكة بطيئة لا يخلق بلاغاً ثانياً متطابقاً. الهوية
  // معرف جلسة أو هاش IP (لا IP خام) — البصمة لا عكسية ولا تُعرض.
  const identity = ownerRef ?? `anon:${(await ipHash(ip)) ?? "x"}`;
  const contentHash = sha256Hex(`${identity}|${d.category}|${d.platform}|${d.description}|${d.suspectHint ?? ""}`);

  const accessCode = generateAccessCode();
  const reference = generateReference();
  // رمز الحذف الذاتي — مستقل عن رمز التتبع، يُعرض مرة واحدة ويُخزَّن HMAC فقط
  const deletionPin = generateDeletionPin();
  const deletionPinHash = await hashDeletionPin(deletionPin);

  // التصنيف الآلي المبدئي للخطورة — محرك محلي فوري (CYBER AI)؛ فشله لا يعطّل التقديم أبداً
  const at = new Date().toISOString();
  let riskLevel: string | null = null;
  let riskJson: string | null = null;
  const timeline: Array<{ at: string; label: string }> = [
    { at, label: "تم استلام البلاغ وتوليد رقمه المرجعي" },
  ];
  if (d.source === "assistant") {
    timeline.push({ at, label: "جُمع البلاغ عبر محادثة مساعد درعك — الإجابات مرفقة كسياق للمراجعة" });
  }
  if (d.consentReferral) {
    timeline.push({
      at,
      label: "سجّل صاحب البلاغ موافقة مبدئية صريحة على الإحالة المستقبلية لجهة مختصة — لم تُحال لأي جهة بعد",
    });
  }
  try {
    const risk = localRiskAssessment(d.description, d.category);
    riskLevel = `ai-${risk.level}`;
    riskJson = JSON.stringify({
      level: risk.level,
      score: risk.score,
      summary: risk.summary,
      factors: risk.factors,
      mode: "local",
      at,
    });
    timeline.push({
      at,
      label: `تصنيف آلي مبدئي للخطورة: ${LEVEL_LABELS[risk.level]} (${risk.score}/100) — مؤشر مساعد لا يقرر وحده`,
    });
  } catch {
    /* التصنيف إضافة تحسينية — تعثره لا يمنع البلاغ */
  }

  try {
    // المالك مستخرج من الجلسة قبل البصمة (v3.6.1) — أي معرف من العميل مُتجاهل
    const receipt = await saveSubmission(attempt, async (tx) => {
      // Legacy clients without a retry capability get only a safe duplicate
      // notice. Recoverable secret receipts require the new random request key.
      if (!idempotencyKey) {
        const recentDup = await tx.blackmailReport.findFirst({
          where: { contentHash, createdAt: { gte: new Date(Date.now() - 120_000) } },
          select: { reference: true, createdAt: true },
        });
        if (recentDup) return { ...recentDup, duplicate: true, note: "هذا البلاغ محفوظ سابقًا — استخدم رموزه التي حفظتها عند الإنشاء." };
      }
      const report = await tx.blackmailReport.create({
      data: {
        reference,
        accessHash: sha256Hex(accessCode),
        category: d.category,
        platform: d.platform,
        description: d.description,
        suspectHint: d.suspectHint?.trim() ? d.suspectHint.trim() : null,
        incidentDate,
        contactPref: d.contactPref,
        contactValue,
        status: "received",
        riskLevel,
        riskJson,
        timelineJson: JSON.stringify(timeline),
        messagesJson: JSON.stringify([
          {
            at: new Date().toISOString(),
            text: "شجّاك — تلقّينا بلاغك وسنراجعه بعناية. لا تدفع ولا ترسل أي محتوى إضافي للمُبتزّ مهما حدث، واحتفظ بأدلتك كما هي دون تعديل أو حذف.",
          },
        ]),
        source: d.source,
        consentReferral: d.consentReferral,
        assistantJson: d.assistantJson?.trim() ? d.assistantJson.trim() : null,
        deletionPinHash,
        contentHash,
        reporterIpEncrypted,
        ownerId: owner?.id ?? null,
        ownedAt: owner ? new Date() : null,
      },
    });

    // الإحالة المستقبلية — تسجيلها في بوابة الجهة كصف انتظار (بلا أي إرسال فعلي الآن)
    if (d.consentReferral) {
        const year = new Date().getFullYear();
        await tx.authorityCase.create({
          data: {
            refCode: `NC-${year}-${randomBytes(12).toString("hex").toUpperCase()}`,
            title: "إحالة حقيقية بانتظار تفعيل التعاون الرسمي",
            category: d.category,
            platform: d.platform,
            priority: riskLevel === "ai-urgent" ? "critical" : riskLevel === "ai-high" ? "high" : "medium",
            status: "awaiting-consent",
            linkedReportRef: reference,
            isDemo: false,
            timelineJson: JSON.stringify([
              {
                at: new Date().toISOString(),
                label: "سجّل صاحب البلاغ موافقة مبدئية صريحة على الإحالة المستقبلية — تُعرض تفاصيلها بعد تفعيل التعاون الرسمي حصراً",
              },
            ]),
          },
        });
    }
      return { reference: report.reference, accessCode, deletionPin, createdAt: report.createdAt };
    });
    return NextResponse.json(receipt, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (e) {
    if (e instanceof SubmissionError) return bad(e.message, e.status);
    console.error("blackmail/report: save failed");
    return bad("تعذر حفظ البلاغ الآن — احتفظ ببيانات المحاولة وأعد إرسالها", 503);
  }
}

// منع التتبع بطرق أخرى: الواجهة تقبل POST فقط
export async function GET() {
  return bad("طريقة غير مسموحة", 405);
}
