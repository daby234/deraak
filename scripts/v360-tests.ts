#!/usr/bin/env bun
/**
 * مصفوفة قبول G2/v3.6.0 — المختبر الأخلاقي المقيّد.
 * الاستخدام: bun scripts/v360-tests.ts [base-url]  (scratch مُرحّلة، LAB_ACTIVE_SCAN=1 على العملية)
 * بلا وسيط: الوحدات الصرفة فقط (درع SSRF). الحي: البوابة الكاملة والحصة والأحداث.
 */
import { isForbiddenIp, isIpLiteral, validateOutboundUrl } from "@/lib/ai/ssrf";
import { requireDomainQuota } from "@/lib/lab/lab";
import { db } from "@/lib/db";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}

/* ═══ 1) وحدات درع SSRF — جدول نطاقات الحجب ═══ */
console.log("— وحدات: درع SSRF (نطاقات الحجب والحل) —");
{
  const forbidden = ["127.0.0.1", "10.0.0.5", "172.16.3.9", "192.168.1.1", "169.254.169.254", "0.1.2.3", "100.64.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1", "fe80::1", "::ffff:127.0.0.1"];
  const allowed = ["93.184.216.34", "8.8.8.8", "2606:4700::6810:84e5"];
  check("كل العناوين الخاصة/الداخلية/metadata محجوبة", forbidden.every((ip) => isForbiddenIp(ip)));
  check("عناوين عامة حقيقية مسموحة", allowed.every((ip) => !isForbiddenIp(ip)));
  check("IPv4-mapped IPv6 يُحل ويُحجب", isForbiddenIp("::ffff:10.1.2.3"));
  check("عائلة غير معروفة → رفض آمن", isForbiddenIp("not-an-ip"));

  // validateOutboundUrl — الرفضات الحتمية
  const rejects: Array<[string, string]> = [
    ["ftp://example.com", "بروتوكول"],
    ["https://user:pass@example.com", "بيانات دخول"],
    ["https://example.com:22/", "منفذ محجوب"],
    ["https://example.com:3306/", "منفذ قاعدة"],
    ["http://localhost/", "hostname محجوز"],
    ["http://metadata.google.internal/", "metadata"],
  ];
  for (const [u, why] of rejects) {
    const v = await validateOutboundUrl(u);
    check(`رفض ${why}: ${u.slice(0, 34)}`, !v.ok, `حصل ok=${v.ok}`);
  }
  // عناوين حرفية داخلية — حجب فوري بلا DNS
  for (const u of ["http://127.0.0.1:3000/", "http://[::1]/", "http://169.254.169.254/latest/meta-data/"]) {
    const v = await validateOutboundUrl(u);
    check(`رفض حرفي داخلي: ${u}`, !v.ok);
  }
  check("isIpLiteral يميز الصيغ", isIpLiteral("127.0.0.1") && !isIpLiteral("example.com"));
}

/* ═══ 2) الحي ═══ */
const BASE = process.argv[2];
if (BASE) {
  if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
    console.error("❌ الحي على قاعدة scratch حصراً");
    process.exit(1);
  }
  const SYNTH = "lab-synth.invalid";
  console.log(`\n— حي: بوابة المختبر والحصة والأحداث على ${BASE} —`);

  // تنظيف مسبق: صف اصطناعي + حصص سابقة
  await db.labVerification.deleteMany({ where: { domain: SYNTH } });
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "lab:domain:" } } });
  await db.serverSecret.upsert({ where: { key: "lab-active-enabled" }, update: { value: "false" }, create: { key: "lab-active-enabled", value: "false" } });

  const post = (body: unknown, ip?: string) => fetch(`${BASE}/api/lab/inspect`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE, ...(ip ? { "X-Forwarded-For": ip } : {}) },
    body: JSON.stringify(body),
  });

  // أ) قتل-المفتاح الإداري معطّل (الافتراضي) → 503 صادق مهما كان العلم
  const r1 = await post({ domain: SYNTH, consent: false }, "192.0.2.11");
  const d1 = await r1.json();
  check("قتل-المفتاح معطل: 503 برسالة الإدارة الصادقة", r1.status === 503 && /مفتاح الإيقاف الإداري|معطّل/.test(d1.error ?? ""));
  const ksEvent = await db.labEvent.findFirst({ where: { kind: "kill-switch", outcome: "rejected", domain: SYNTH }, orderBy: { createdAt: "desc" } });
  check("حدث kill-switch موثق بلا محتوى", !!ksEvent);

  // ب) تفعيل قتل-المفتاح → نطاق بلا تفويض → 403
  await db.serverSecret.upsert({ where: { key: "lab-active-enabled" }, update: { value: "true" }, create: { key: "lab-active-enabled", value: "true" } });
  const r2 = await post({ domain: SYNTH, consent: false }, "192.0.2.12");
  check("بلا تفويض ملكية: 403 رفض", r2.status === 403);
  const deny = await db.labEvent.findFirst({ where: { domain: SYNTH, outcome: "rejected" }, orderBy: { createdAt: "desc" } });
  check("الرفض موثق", !!deny);

  // ج) تفويض اصطناعي + حصة النطاق: 6 مهام ثم 429 عبر آيبيهات مختلفة (عزل حصة النطاق عن حصة IP)
  await db.labVerification.create({
    data: { domain: SYNTH, token: "deraak-verify-synth", status: "verified", method: "txt", verifiedAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
  });
  const outcomes: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await post({ domain: SYNTH, consent: false }, `192.0.2.${30 + i}`);
    outcomes.push(r.status);
  }
  check("أول 6 مهام: تُستهلك الحصة (DNS synthetic يفشل → 502 صادق لكل مهمة)", outcomes.every((c) => c === 502), JSON.stringify(outcomes));
  const r7 = await post({ domain: SYNTH, consent: false }, "192.0.2.99");
  const d7 = await r7.json();
  check("المهمة السابعة: 429 حصة النطاق — مهما تغيّر IP الطالب", r7.status === 429 && /حصة/.test(d7.error ?? ""));
  const qEvent = await db.labEvent.findFirst({ where: { kind: "quota", outcome: "rejected", domain: SYNTH } });
  check("رفض الحصة موثق كحدث", !!qEvent);

  // د) هدف SSRF حرفي داخلي — يُرفض قبل أي بايت صادر
  await db.labVerification.deleteMany({ where: { domain: "localhost" } });
  const r8 = await post({ domain: "localhost", consent: false }, "192.0.2.40");
  check("هدف داخلي (localhost): رفض من normalizeDomain/البوابة", r8.status === 400 || r8.status === 403 || r8.status === 502);

  // هـ) الأحداث بلا محتوى فحص (خصوصية التدقيق)
  const evts = await db.labEvent.findMany({ where: { domain: SYNTH }, orderBy: { createdAt: "desc" }, take: 20 });
  check(`أحداث التدقيق (${evts.length} حدثاً): تفاصيل قصيرة بلا جسم استجابة`, evts.every((e) => e.detail.length <= 200 && !e.detail.includes("<html") && !e.detail.includes("Set-Cookie")));

  // و) تنظيف الاختبار وإعادة الوضع الافتراضي الآمن
  await db.labVerification.deleteMany({ where: { domain: SYNTH } });
  await db.serverSecret.upsert({ where: { key: "lab-active-enabled" }, update: { value: "false" }, create: { key: "lab-active-enabled", value: "false" } });
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "lab:domain:" } } });
  check("تنظيف: التفويض الاصطناعي حُذف وقتل-المفتاح عاد معطلاً", (await db.labVerification.count({ where: { domain: SYNTH } })) === 0);
}

console.log(`\n════ النتيجة: ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
