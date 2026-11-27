import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDomain } from "@/lib/ai/ssrf";
import { verifyDomainOwnership, logLabEvent } from "@/lib/lab/lab";
import { getIP } from "@/lib/auth/ip";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/lab/domain/verify — التحقق الفعلي من تحدّي الملكية (v3.4.3).
 * يبحث خادمياً عن الرمز في TXT DNS ثم في ملف .well-known عبر GET مصان
 * (حماية SSRF كاملة). النجاح يفتح «تفويضاً نشطاً» لنطاق واحد محدد لمدة
 * 24 ساعة — أي استبدال نطاق لاحقاً يعني رفضاً فورياً لأن المفتاح المخزن
 * هو النطاق المتحقَّق منه نفسه لا ما يكتبه الطلب.
 */
const bodySchema = z.object({ domain: z.string().max(253) });

export async function POST(req: NextRequest) {
  const ip = getIP(req);
  const rate = await checkAiRateShared(ip, "lab" as AiRateKind);
  if (!rate.allowed) {
    recordAiReject("lab", "rate-limit");
    return NextResponse.json({ error: `طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية` }, { status: 429 });
  }

  let domain: string;
  try {
    const body = bodySchema.parse(await req.json());
    const norm = normalizeDomain(body.domain);
    if (!norm.ok) {
      recordAiReject("lab", "validation");
      return NextResponse.json({ error: norm.reason }, { status: 400 });
    }
    domain = norm.domain;
  } catch {
    recordAiReject("lab", "validation");
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }

  recordAiCall("lab", { mode: "local" });
  const result = await verifyDomainOwnership(domain);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.reason }, { status: 400 });
  }
  await logLabEvent("headers-inspect", "allowed", domain, `الملكية مثبتة بالطريقة: ${result.method} — تفويض 24 ساعة`);
  return NextResponse.json({
    ok: true,
    domain,
    method: result.method,
    note: "الملكية مثبتة — الفحص النشط المسموح (مراجعة ترويسات بطلب GET واحد) متاح على هذا النطاق تحديداً خلال 24 ساعة، وبشرط أن يكون المختبر مفعّلاً من المالك.",
  });
}
