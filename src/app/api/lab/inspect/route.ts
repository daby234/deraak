import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDomain, guardedGet, isLabActiveScanEnabled } from "@/lib/ai/ssrf";
import { requireVerifiedDomain, requireDomainQuota, noteLabUsage } from "@/lib/lab/lab";
import { getIP } from "@/lib/auth/ip";
import { checkAiRateShared, type AiRateKind } from "@/lib/ai/rate-limit";
import { chatJson, sanitizeText } from "@/lib/ai/zai";
import { LAB_HEADERS_SYSTEM } from "@/lib/ai/prompts";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";

/**
 * POST /api/lab/inspect — الفحص النشط الوحيد المسموح: مراجعة ترويسات الأمان
 * (v3.4.3). القيود الصارمة:
 * - نطاق مُتحقَّق من ملكيته خلال 24 ساعة + مختبر مفعّل من المالك (مفتاح إيقاف).
 * - GET واحد مصان (درع SSRF: بروتوكول/منفذ/حل DNS/عناوين خاصة/metadata)،
 *   بلا متابعة توجيه أعمى، بلا قراءة جسم كامل، بلا مسح منافذ ولا محاولات دخول
 *   ولا استغلال — مراجعة ترويسات حصراً.
 * - كل مهمة تسجَّل كحدث بلا محتوى، وتحدّث «آخر استخدام» للتفويض.
 */
const bodySchema = z.object({
  domain: z.string().max(253),
  /** موافقة إرسال الترويسات لقراءة خبير عبر النموذج — false = قواعد محلية حصراً */
  consent: z.boolean().default(false),
});

interface HeaderFinding {
  name: string;
  status: "good" | "weak" | "missing";
  detail: string;
}

function analyzeHeaders(h: Record<string, string>, isHttps: boolean): HeaderFinding[] {
  const get = (k: string) => h[k.toLowerCase()];
  const out: HeaderFinding[] = [];

  const hsts = get("strict-transport-security");
  out.push(
    isHttps
      ? { name: "Strict-Transport-Security", status: hsts ? "good" : "missing", detail: hsts ? "ترويسة HSTS موجودة — تفرض الاتصال الآمن." : "مفقودة — المتصفح قد يقبل اتصالاً غير مشفر في أول زيارة. أضف max-age مع includeSubDomains." }
      : { name: "البروتوكول", status: "weak", detail: "اتصال HTTP غير مشفر — اشتغل HSTS في الوضع الآمن فقط؛ انقل الخدمة إلى HTTPS أولاً." },
  );

  const csp = get("content-security-policy");
  out.push({
    name: "Content-Security-Policy",
    status: !csp ? "missing" : csp.includes("'unsafe-inline'") ? "weak" : "good",
    detail: !csp
      ? "مفقودة — أقوى درع متصفحي ضد XSS. ابدأ بسياسة تقيّد script-src."
      : csp.includes("'unsafe-inline'")
        ? "موجودة لكنها تسمح inline — تُضعف الحماية كثيراً. استبدلها بأصناف nonce/hash."
        : "موجودة وتبدو مقيدة — راجعها دورياً مع كل إضافة.",
  });

  const xcto = get("x-content-type-options");
  out.push({ name: "X-Content-Type-Options", status: xcto?.toLowerCase() === "nosniff" ? "good" : xcto ? "weak" : "missing", detail: xcto?.toLowerCase() === "nosniff" ? "مفعّلة (nosniff)." : "غيابها/قيمتها غير الصحيحة يسمح بتفسير خاطئ للأنواع — أضف nosniff." });

  const xfo = get("x-frame-options");
  const frameAncestors = csp?.toLowerCase().includes("frame-ancestors");
  out.push({ name: "حماية التأطير (X-Frame-Options/frame-ancestors)", status: xfo || frameAncestors ? "good" : "missing", detail: xfo || frameAncestors ? "موجودة — يصعب تأطير الموقع (clickjacking)." : "مفقودة — أضف DENY أو SAMEORIGIN أو frame-ancestors في CSP." });

  const rp = get("referrer-policy");
  out.push({ name: "Referrer-Policy", status: rp ? (rp.includes("no-referrer") || rp.includes("strict") ? "good" : "weak") : "missing", detail: rp ? `موجودة (${rp}) — القيم الصارمة أفضل.` : "مفقودة — قد تسرب روابط داخلية للجهات الخارجية." });

  const pp = get("permissions-policy");
  out.push({ name: "Permissions-Policy", status: pp ? "good" : "missing", detail: pp ? "موجودة." : "مفقودة — تقيّد الكاميرا/الموقع/الميكروفون للوثائق الخارجية." });

  const server = get("server");
  if (server && /\d+\.\d+/.test(server)) {
    out.push({ name: "كشف إصدار الخادم", status: "weak", detail: `ترويسة Server تكشف رقم الإصدار (${server.slice(0, 20)}) — يسهّل استهداف ثغرات معروفة. أخفها.` });
  }

  const cookies = get("set-cookie");
  if (cookies) {
    const lower = cookies.toLowerCase();
    if (!lower.includes("secure") || !lower.includes("httponly")) {
      out.push({ name: "علامات الكوكيز", status: "weak", detail: "كوكي بلا Secure/HttpOnly — عرضة للسرقة عبر شبكة أو سكربت. أضف العلامتين مع SameSite." });
    }
  }

  const xp = get("x-powered-by");
  if (xp) {
    out.push({ name: "X-Powered-By", status: "weak", detail: "تكشف التقنية المستخدمة — أزلها لتقليص بصمة الخادم." });
  }

  return out;
}

export async function POST(req: NextRequest) {
  const ip = getIP(req);
  const rate = await checkAiRateShared(ip, "lab" as AiRateKind);
  if (!rate.allowed) {
    recordAiReject("lab", "rate-limit");
    return NextResponse.json({ error: `فحوصات كثيرة — انتظر ${rate.retryAfterSec ?? 60} ثانية` }, { status: 429 });
  }

  let domain: string;
  let consent = false;
  try {
    const body = bodySchema.parse(await req.json());
    consent = body.consent;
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

  // البوابة الحاسمة: مفتاح إيقاف + تفويض ساري على هذا النطاق بالذات
  const gate = await requireVerifiedDomain(domain);
  if (!gate.ok) {
    recordAiReject("lab", "disabled");
    return NextResponse.json({ error: gate.reason }, { status: gate.code });
  }

  // v3.4.6 — بوابة الفحص النشط: معطل افتراضياً في النشر (LAB_ACTIVE_SCAN=1
  // لتشغيله صراحةً بعد تأكيد عزل الشبكة) — التحقق بالملكية عبر TXT يبقى متاحاً.
  if (!isLabActiveScanEnabled()) {
    recordAiReject("lab", "disabled");
    return NextResponse.json(
      { error: "الفحص النشط معطل افتراضياً في هذا النشر — تفعيله يتطلب LAB_ACTIVE_SCAN=1 من بيئة النشر بعد تأكيد عزل الشبكة الصادر" },
      { status: 503 }
    );
  }

  // v3.6.0 — حصة الموارد لكل نطاق: 6 مهام/ساعة مهما تعددت الآيبيهات (fail-closed)
  const quota = await requireDomainQuota(domain);
  if (!quota.ok) {
    recordAiReject("lab", "rate-limit");
    return NextResponse.json({ error: quota.reason }, { status: quota.status, headers: { "Retry-After": "300" } });
  }

  // الطلب النشط الوحيد المسموح: GET واحد عبر درع SSRF الكامل (بحل مزدوج ضد rebinding)
  const started = Date.now();
  const res = await guardedGet(`https://${domain}/`, { timeoutMs: 9000, maxBytes: 2048, accept: "text/html" });
  const durationMs = Date.now() - started;

  if (!res.ok) {
    await noteLabUsage(gate.recordId, domain, "headers-inspect", "failed", res.reason?.slice(0, 120) ?? "");
    recordAiReject("lab", "validation");
    return NextResponse.json({ error: `تعذر الفحص: ${res.reason}` }, { status: 502 });
  }

  // v3.6.0 — الفحص الثاني المقيّد: security.txt (قناة الإبلاغ المسؤول) — GET محدود
  // بلا تنفيذ ولا تحليل خارجي، وقراره بالقواعد المحلية حصراً.
  const stx = await guardedGet(`https://${domain}/.well-known/security.txt`, { timeoutMs: 6000, maxBytes: 1024, accept: "text/plain" });
  const stxBody = (stx.ok ? stx.bodySample ?? "" : "").toLowerCase();
  const securityTxt = {
    present: stx.ok && stx.status === 200,
    hasContact: stxBody.includes("contact:"),
    hasExpires: stxBody.includes("expires:"),
    note: stx.ok && stx.status === 200
      ? "منشورة — قناة إبلاغ مسؤول معلنة. تأكد أن Contact يصل لصندوق مُدار فعلاً."
      : "غير منشورة (أو غير قابلة للجلب) — يُنصح بنشر /.well-known/security.txt مع Contact وExpires لقناة إبلاغ مسؤولة واضحة.",
  };

  await noteLabUsage(gate.recordId, domain, "headers-inspect", "completed", `GETان مقيّدان، حالة ${res.status}، ${durationMs}ms`);

  const headers = res.headers ?? {};
  const findings = analyzeHeaders(headers, true);
  const score = Math.round((findings.filter((f) => f.status === "good").length / findings.length) * 100);

  recordAiCall("lab", { mode: "local" });

  // قراءة خبير اختيارية عبر النموذج — بموافقة صريحة حصراً (الترويسات تُرسل للخارج)
  if (consent) {
    const payload =
      `النطاق المُصرَّح: ${domain} — طلب GET واحد، حالة ${res.status}.\n` +
      `ترويسات ملاحظة:\n${Object.entries(headers).slice(0, 25).map(([k, v]) => `${k}: ${v}`).join("\n")}\n` +
      `تقييم القواعد المحلية:\n${findings.map((f) => `- ${f.name}: ${f.status} — ${f.detail}`).join("\n")}`;
    const advisory = await chatJson<{ advisory?: string; headers?: unknown; priorities?: unknown; note?: string }>(LAB_HEADERS_SYSTEM, payload, 30_000);
    if (advisory && typeof advisory.advisory === "string") {
      const pickHeaders = Array.isArray(advisory.headers)
        ? advisory.headers
            .map((x) => {
              const o = x as Record<string, unknown>;
              const st = String(o?.status ?? "");
              return { name: sanitizeText(String(o?.name ?? ""), 80), status: (["good", "weak", "missing"].includes(st) ? st : "weak") as HeaderFinding["status"], detail: sanitizeText(String(o?.detail ?? ""), 220) };
            })
            .filter((x) => x.name)
            .slice(0, 10)
        : [];
      const priorities = Array.isArray(advisory.priorities)
        ? advisory.priorities
            .map((x) => {
              const o = x as Record<string, unknown>;
              return { title: sanitizeText(String(o?.title ?? ""), 120), detail: sanitizeText(String(o?.detail ?? ""), 300) };
            })
            .filter((x) => x.title)
            .slice(0, 4)
        : [];
      recordAiCall("lab", { mode: "ai" });
      return NextResponse.json({
        ok: true,
        domain,
        request: { status: res.status ?? 0, durationMs, method: "GETان مقيّدان (درع SSRF كامل)", url: `https://${domain}/`, redirects: res.redirects ?? 0, finalUrl: res.finalUrl },
        securityTxt,
        score,
        findings,
        expert: { mode: "ai", advisory: sanitizeText(advisory.advisory, 900), headers: pickHeaders, priorities },
        authorization: { method: "ملكية مثبتة خادمياً (TXT أو .well-known)", scope: "GETان مقيّدان — ترويسات + security.txt حصراً", note: "هذه مراجعة تحصين — ليست اختبار اختراق ولا مسح ثغرات." },
      });
    }
  }

  return NextResponse.json({
    ok: true,
    domain,
    request: { status: res.status ?? 0, durationMs, method: "GETان مقيّدان (درع SSRF كامل)", url: `https://${domain}/`, redirects: res.redirects ?? 0, finalUrl: res.finalUrl },
    securityTxt,
    score,
    findings,
    expert: { mode: "local", advisory: "", headers: [], priorities: [], note: consent ? "قراءة الخبير غير متاحة الآن — النتيجة من قواعد الترويسات المحلية." : "وضع الخصوصية المحلي: الترويسات لم تُرسل لأي خدمة خارجية — التقييم بقواعد محلية." },
    authorization: { method: "ملكية مثبتة خادمياً (TXT أو .well-known)", scope: "GETان مقيّدان — ترويسات + security.txt حصراً", note: "هذه مراجعة تحصين — ليست اختبار اختراق ولا مسح ثغرات." },
  });
}
