import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import { runRiskAssessment, localRiskAssessment } from "@/lib/ai/engines";
import { db } from "@/lib/db";
import { lookupHashes } from "@/lib/blackmail/crypto";
import { sanitizeText, clampScore } from "@/lib/ai/zai";
import { LEVEL_LABELS } from "@/lib/ai/engines";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/assess — تقييم الخطورة الذكي.
 *
 * نمطان:
 * 1) تحليل وصف حر — يرجع التصنيف فقط.
 * 2) إعادة تقييم بلاغ موجود — يتطلب الرقم المرجعي + رمز التتبع (التحقق بالهاش)،
 *    ثم يحدّث حقلي riskLevel/riskJson ويدخل سطراً في دفتر أحداث البلاغ.
 *
 * التصنيف «مبدئي آلي» — لا يقرر وحده، ولا يزوّر حالة معالجة بشرية.
 */
const bodySchema = z.object({
  description: z.string().trim().min(10, "الوصف قصير جداً — اكتب 10 أحرف على الأقل").max(4000),
  category: z.string().trim().max(60).optional().or(z.literal("")),
  platform: z.string().trim().max(60).optional().or(z.literal("")),
  reference: z.string().trim().regex(/^AB-[A-Z2-9]{6}$/i).optional().or(z.literal("")),
  accessCode: z.string().trim().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/i).optional().or(z.literal("")),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً */
  consent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "assess");
  if (!rate.allowed) {
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");

  const { description } = parsed.data;
  const category = parsed.data.category || undefined;
  const platform = parsed.data.platform || undefined;

  // التقييم الفوري بالمحرك المحلي أولاً (يعمل دوماً حتى لو تعثر النموذج)
  const instant = localRiskAssessment(description, category);
  const outcome = await runRiskAssessment(description, category, platform, parsed.data.consent);

  // إعادة تقييم بلاغ موجود؟ نتحقق من الرمز بالهاش ثم نحدّث
  let saved = false;
  let savedError: string | null = null;
  if (parsed.data.reference && parsed.data.accessCode) {
    const ref = parsed.data.reference.toUpperCase();
    const hashes = lookupHashes(parsed.data.accessCode.toUpperCase());
    try {
      const report = await db.blackmailReport.findFirst({ where: { reference: ref, accessHash: { in: hashes } } });
      if (!report) {
        savedError = "لم نجد بلاغاً بهذا المرجع والرمز — لم يُحفظ أي تغيير";
      } else {
        const riskJson = JSON.stringify({
          level: outcome.level,
          score: clampScore(outcome.score, instant.score),
          summary: outcome.summary,
          factors: outcome.factors,
          advice: outcome.advice,
          mode: outcome.mode,
          at: new Date().toISOString(),
        });
        const timeline = JSON.parse(report.timelineJson) as Array<{ at: string; label: string }>;
        timeline.push({
          at: new Date().toISOString(),
          label: `إعادة تقييم آلية للخطورة: ${LEVEL_LABELS[outcome.level]} (${outcome.score}/100) — مؤشر مبدئي لا يقرر وحده`,
        });
        await db.blackmailReport.update({
          where: { id: report.id },
          data: { riskLevel: `ai-${outcome.level}`, riskJson, timelineJson: JSON.stringify(timeline) },
        });
        saved = true;
      }
    } catch (e) {
      console.error("ai/assess save:", e);
      savedError = "حدثت مشكلة أثناء حفظ التقييم على البلاغ — التصنيف نفسه معروض أعلاه";
    }
  }

  return NextResponse.json({ ...outcome, saved, savedError, privacyLocal: !parsed.data.consent });
}
