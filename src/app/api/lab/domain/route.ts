import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDomain } from "@/lib/ai/ssrf";
import { issueDomainChallenge, logLabEvent } from "@/lib/lab/lab";
import { ipHash, getIP } from "@/lib/auth/ip";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/lab/domain — إصدار تحدّي تحقق ملكية نطاق (v3.4.3).
 *
 * الطلب الأول في سلسلة المختبر: نطاق المستخدم يُطبّع ويُرفض إن كان IP/داخلياً،
 * ثم يُولَّد رمز فريد (`deraak-verify-…`) يجب أن ينشره المالك في TXT DNS أو
 * /.well-known/deraak-verify.txt خلال ساعتين. لا فحص نشط هنا إطلاقاً —
 * التحدي إثبات تحكم بالعلامة فقط، والمربع «أوافق» لا يعوضه.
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
    return NextResponse.json({ error: "بيانات غير صالحة — أدخل نطاقاً مثل example.com" }, { status: 400 });
  }

  const ipHashValue = await ipHash(ip);
  const { token, expiresAt } = await issueDomainChallenge(domain, ipHashValue);
  recordAiCall("lab", { mode: "local" });
  await logLabEvent("verify-request", "allowed", domain, "إصدار تحدٍّ جديد — لا فحص نشط بعد");

  return NextResponse.json({
    ok: true,
    domain,
    token,
    expiresAt: expiresAt.toISOString(),
    instructions: {
      txt: `أنشئ سجل TXT على "${domain}" بقيمة: ${token} (الاسم @ أو نفس النطاق)`,
      wellKnown: `أو انشر ملفاً نصياً على: https://${domain}/.well-known/deraak-verify.txt يحتوي الرمز نفسه`,
    },
    note: "الرمز يثبت تحكمك بالاتصال بالعلامة — لا يمنح أي فحص نشط إلا بعد التحقق الخادمي من ملكية فعالة، وتفعيل المالك للمختبر.",
  });
}
