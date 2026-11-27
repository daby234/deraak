import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAiRate } from "@/lib/ai/rate-limit";
import type { EnrichVerdict } from "@/lib/ai/intel-enrich";
import { runThreatIntel } from "@/lib/ai/engines";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/ai/threat-intel — تقارير استخبارات التهديدات التعريفية.
 * خصوصية: الاستعلام يمر في الذاكرة فقط ولا يُخزَّن على الخادم إطلاقاً.
 */
const bodySchema = z.object({
  threatName: z.string().trim().min(3, "اكتب اسم التهديد من 3 أحرف على الأقل").max(400),
  /** اختيار محرك الذكاء الاصطناعي — تلقائي افتراضياً */
  engine: z.enum(["auto", "zai", "openai"]).default("auto"),
  /** v3.4.6 — موافقة صريحة على المعالجة الخارجية: false = محلي حصراً */
  consent: z.boolean().default(false),
  /** v3.5.0 — مؤشر عام اختياري للإثراء (نطاق/IP/بصمة/رابط) — يُعقَّم قبل أي إرسال */
  indicator: z.string().trim().max(300).optional().or(z.literal("")),
  /** v3.5.0 — موافقة منفصلة على إرسال المؤشر المعقّم لمزود سمعة خارجي */
  indicatorConsent: z.boolean().default(false),
});

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = checkAiRate(ip, "intel");
  if (!rate.allowed) {
    return bad(`طلبات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية ثم أعد المحاولة`, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("بيانات غير صالحة");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "بيانات غير صالحة");

  try {
    const outcome = await runThreatIntel(parsed.data.threatName, parsed.data.engine, parsed.data.consent);
    // v3.5.0 — إثراء مؤشر عام اختياري: تعقيم قبل أي إرسال + مزودون صادقون
    let indicatorEnrichment: EnrichVerdict | null = null;
    if (parsed.data.indicator) {
      const { enrichIndicator } = await import("@/lib/ai/intel-enrich");
      const ind = parsed.data.indicator;
      // كشف الهاتف أولاً — رقم طويل ليس مؤشراً عاماً ولا IP ولا هاشاً
      const kind = /^\+?\d[\d\s-]{7,}\d$/.test(ind) ? "phone"
        : ind.includes(".") && !/^\d+$/.test(ind)
          ? (ind.startsWith("http") || ind.includes("/") ? "url" : "domain")
          : /^[a-f0-9]{32,64}$/i.test(ind) ? "hash" : "ip";
      indicatorEnrichment = await enrichIndicator(kind as "domain" | "ip" | "hash" | "url" | "phone", ind, parsed.data.indicatorConsent);
    }
    return NextResponse.json({ ...outcome, privacyLocal: !parsed.data.consent, indicatorEnrichment });
  } catch (e) {
    console.error("ai/threat-intel:", e);
    return bad("تعذر إعداد التقرير الآن — أعد المحاولة", 500);
  }
}
