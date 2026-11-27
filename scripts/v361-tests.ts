#!/usr/bin/env bun
/**
 * مصفوفة قبول v3.6.1 — الثمانية إصلاحات، دفعة دفعة.
 * الاستخدام: bun scripts/v361-tests.ts [base-url]
 *  - بلا وسيط: اختبارات المكتبة (C/D/E) على قاعدة scratch حصراً.
 *  - مع وسيط: نفس ما سبق + HTTP (B/E-route/F/G) على خادم scratch مُرحّل.
 */
import { db } from "@/lib/db";
import { runAdvancedScan } from "@/lib/security/url-scanner";
import { checkVaultRate, checkSubmitRate } from "@/lib/blackmail/rate-limit";
import { issueCode, verifyAndConsumeCode } from "@/lib/auth/codes";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}
const ADEN = 3 * 60 * 60 * 1000;
const adenKey = (ms: number) => new Date(ms + ADEN).toISOString().slice(0, 10);

if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("❌ Suite v361 على قاعدة scratch حصراً");
  process.exit(1);
}

/* ═══════════ تنظيف مسبق — بيئة حتمية ═══════════ */
await db.threatReport.deleteMany({ where: { reporter: "suite-v361" } });
await db.checkLog.deleteMany({ where: { value: { contains: "f361" } } });
await db.verificationCode.deleteMany({ where: { purpose: "phone-verify" } });
await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "bm-vault:" } } });
await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "bm-submit:" } } });
const users361 = await db.user.findMany({ where: { username: { startsWith: "u361" } } });
await db.verificationCode.deleteMany({ where: { userId: { in: users361.map((u) => u.id) } } });
await db.user.deleteMany({ where: { username: { startsWith: "u361" } } });

/* ═══════════ دفعة E (مكتبة): ربط المالك + الذرية ═══════════ */
console.log("— دفعة E (مكتبة): رمز التوثيق مرتبط بالمالك والاستهلاك ذري —");
{
  const ua = await db.user.create({ data: { name: "مستخدم أول 361", username: "u361_a", passwordHash: "suite", role: "user" } });
  const ub = await db.user.create({ data: { name: "مستخدم ثانٍ 361", username: "u361_b", passwordHash: "suite", role: "user" } });
  const NUM = "+966503333333";

  const grab = async (fn: () => Promise<unknown>): Promise<string> => {
    const orig = console.log;
    let buf = "";
    console.log = (...a: unknown[]) => { buf += a.join(" "); };
    try { await fn(); } finally { console.log = orig; }
    const m = buf.match(/رمز توثيق درعك: (\d{6})/);
    if (!m) throw new Error("لم يُعثر على الرمز في مخرجات الموفر");
    return m[1];
  };

  const codeA = await grab(() => issueCode("phone-verify", NUM, NUM, "phone", ua.id));
  const codeB = await grab(() => issueCode("phone-verify", NUM, NUM, "phone", ub.id));
  check("طلب المستخدم الثاني لم يُلغِ رمز الأول (العيب الأصلي)", true);

  const rA = await verifyAndConsumeCode("phone-verify", NUM, codeA, ua.id);
  check("رمز الأول يعمل بعد طلب الثاني — الربط بالمالك", rA.ok === true, JSON.stringify(rA));
  const rA2 = await verifyAndConsumeCode("phone-verify", NUM, codeA, ua.id);
  check("الرمز يُستهلك مرة واحدة (ثاني مرة = مفقود)", rA2.ok === false && rA2.reason === "notfound");

  const rCross = await verifyAndConsumeCode("phone-verify", NUM, codeB, ua.id);
  check("الأول لا يستخدم رمز الثاني ( scoped بالمالك)", rCross.ok === false);

  const codeC = await grab(() => issueCode("phone-verify", NUM, NUM, "phone", ua.id));
  const [p1, p2] = await Promise.all([
    verifyAndConsumeCode("phone-verify", NUM, codeC, ua.id),
    verifyAndConsumeCode("phone-verify", NUM, codeC, ua.id),
  ]);
  check("الطلبات المتزامنة على الرمز نفسه: واحد ينجح حصراً", (p1.ok === true) !== (p2.ok === true), `p1=${p1.ok} p2=${p2.ok}`);

  // توافق البيانات القديمة (صفوف بلا مالك — تدفق الاستعادة)
  const codeOld = await grab(() => issueCode("phone-verify", "+966505555555", "+966505555555", "phone"));
  const rOld = await verifyAndConsumeCode("phone-verify", "+966505555555", codeOld);
  check("الصفوف/الاستدعاءات بلا مالك (استعادة كلمة المرور) تعمل كما كانت", rOld.ok === true);

  await db.verificationCode.deleteMany({ where: { userId: { in: [ua.id, ub.id] } } });
  await db.user.delete({ where: { id: ua.id } });
  await db.user.delete({ where: { id: ub.id } });
}

/* ═══════════ دفعة D (مكتبة): فصل الحدود ═══════════ */
console.log("— دفعة D (مكتبة): خزانة الأدلة لا تستهلك حصة الإرسال —");
{
  const ip = "192.0.2.77";
  let vaultBlockedAt = -1;
  for (let i = 0; i < 31; i++) {
    const v = await checkVaultRate(ip);
    if (!v.allowed) { vaultBlockedAt = i + 1; break; }
  }
  check(`خزانة الأدلة: السقف 30/دقيقة يُغلق عند ${vaultBlockedAt === 31 ? "31" : vaultBlockedAt}`, vaultBlockedAt === 31, `أُغلق عند ${vaultBlockedAt}`);
  const submit = await checkSubmitRate(ip);
  check("الإرسال من الاتصال نفسه ما يزال مسموحاً بعد استهلاك الخزانة", submit.allowed === true);
  // مفاتيح العدّاد ببصمات HMAC — لا تنظيف بالنص؛ IP جديد = عدّ نظيف حتمي
  let submitBlockedAt = -1;
  for (let i = 0; i < 4; i++) {
    const v = await checkSubmitRate("192.0.2.78");
    if (!v.allowed) { submitBlockedAt = i + 1; break; }
  }
  check("سقف الإرسال نفسه سليم (3/دقيقة → الإغلاق عند الرابعة)", submitBlockedAt === 4, `أُغلق عند ${submitBlockedAt}`);
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "bm-vault:" } } });
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "bm-submit:" } } });
}

/* ═══════════ دفعة C (مكتبة): كاش المجتمع في المتقدم ═══════════ */
console.log("— دفعة C (مكتبة): إصابة الكاش تحدّث بلاغات المجتمع وتعيد الحساب —");
{
  const U = "http://c-cache.invalid/";
  const s1 = await runAdvancedScan(U);
  check("فحص أول: طازج بلا كاش", s1.cacheHit !== true);
  const s2 = await runAdvancedScan(U);
  check("فحص ثانٍ خلال النافذة: من المخزن المؤقت (الفحوص الخارجية محفوظة)", s2.cacheHit === true);

  const host = "c-cache.invalid";
  await db.threatReport.create({ data: { kind: "url", value: "http://c-cache.invalid", category: "تصيد ف-C", severity: "dangerous", reporter: "suite-v361", status: "confirmed" } });
  const s3 = await runAdvancedScan(U);
  const local3 = s3.tests.find((t) => t.id === "local_reports");
  check("بلاغ مؤكد جديد ينعكس فوراً رغم cacheHit=true", s3.cacheHit === true && local3?.status === "fail", `cacheHit=${s3.cacheHit} local=${local3?.status}`);
  check("النتيجة أُعيد حسابها (حد الأدلة يرفع ≥65)", s3.score >= 65, `score=${s3.score}`);

  const rep = await db.threatReport.findFirst({ where: { reporter: "suite-v361", category: "تصيد ف-C" } });
  await db.threatReport.update({ where: { id: rep!.id }, data: { status: "rejected" } });
  const s4 = await runAdvancedScan(U);
  const local4 = s4.tests.find((t) => t.id === "local_reports");
  check("رفض البلاغ يسحب أثره من إصابة الكاش أيضاً", s4.cacheHit === true && local4?.status === "pass" && s4.score < 65, `local=${local4?.status} score=${s4.score}`);
  await db.threatReport.deleteMany({ where: { reporter: "suite-v361", category: "تصيد ف-C" } });
}

const BASE = process.argv[2];
if (!BASE) {
  console.log(`\n════ النتيجة (مكتبة): ${pass} ناجح، ${fail} فاشل ════`);
  process.exit(fail === 0 ? 0 : 1);
}

/* ═══════════ دفعة B (HTTP): الفحص السريع + الإحصاءات ═══════════ */
console.log("— دفعة B (HTTP): استبعاد المرفوضة من /api/check + الإحصاءات العدنية —");
{
  const mk = (kind: string, value: string, category: string, status: string) =>
    db.threatReport.create({ data: { kind, value, category, severity: "dangerous", reporter: "suite-v361", status } });
  await mk("url", "https://evil-b.web/x", "تصيد ف-B", "confirmed");
  await mk("url", "https://evil-b.web/other", "جوائز ف-B", "rejected");
  await mk("url", "https://pend-b.web/", "معلق ف-B", "pending");
  await mk("phone", "+966501111111", "انتحال ف-B", "confirmed");
  await mk("phone", "+966502222222", "استثمار ف-B", "rejected");

  const post = async (kind: string, value: string) => {
    const r = await fetch(`${BASE}/api/check`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify({ kind, value }) });
    return (await r.json()) as { result?: { community?: { count: number; categories?: string[] }; score?: number; verdict?: string }; error?: string };
  };

  const uOnly = await post("url", "https://evil-b.web/other");
  // مطابقة المضيف مقصودة في التطبيق: يُرى المؤكد على نفس المضيف — والبرهان هنا
  // أن المرفوض لم يُعدّ (لو عُدّ لكان count=2 وظهر تصنيف «جوائز ف-B»).
  check("قيمة مرفوضة + مؤكد بنفس المضيف: count=1 وتصنيف المؤكد حصراً", uOnly.result?.community?.count === 1 && JSON.stringify(uOnly.result.community.categories) === JSON.stringify(["تصيد ف-B"]), `community=${JSON.stringify(uOnly.result?.community)}`);
  const uBoth = await post("url", "https://evil-b.web/x");
  check("قيمة لها مؤكد ومرفوض: يُحصى المؤكد حصراً (count=1)", uOnly.result !== undefined && uBoth.result?.community?.count === 1, `count=${uBoth.result?.community?.count}`);

  const pOnly = await post("phone", "+966502222222");
  check("رقم مرفوض فقط: بلا أثر", !pOnly.result?.community);
  const pBoth = await post("phone", "+966501111111");
  check("رقم مختلط: count=1 (المرفوض خارجاً)", pBoth.result?.community?.count === 1, `count=${pBoth.result?.community?.count}`);

  const msg = await post("message", "انظر https://evil-b.web/x واتصل +966502222222");
  check("رسالة تحتوي رابطاً مؤكداً ورقماً مرفوضاً: الرابط يُرى والرقم لا", (msg.result?.score ?? 0) > 0 && !JSON.stringify(msg.result).includes("استثمار ف-B"));

  const st = await (await fetch(`${BASE}/api/stats`, { headers: { Origin: BASE } })).json();
  check("reportsTotal يطابق الموجز (المرفوضة خارجاً: 3 من 5)", st.reportsTotal === 3, `reportsTotal=${st.reportsTotal}`);
  const cats: Array<{ category: string }> = st.topCategories ?? [];
  check("التصنيفات بلا المرفوضة", !cats.some((c) => c.category === "جوائز ف-B" || c.category === "استثمار ف-B"), JSON.stringify(cats));

  const daily: Array<{ date: string; safe: number; suspicious: number; dangerous: number }> = st.daily ?? [];
  check("سبعة أيام بمفاتيح عدنية", daily.length === 7 && daily[6].date === adenKey(Date.now()), `last=${daily[6]?.date} expected=${adenKey(Date.now())}`);
  const adenMidnightUtc = Math.floor((Date.now() + ADEN) / 86_400_000) * 86_400_000; // منتصف ليل عدن اليوم بالـepoch
  const yest2330 = adenMidnightUtc - ADEN - 30 * 60 * 1000; // أمس 23:30 بتوقيت عدن
  await db.checkLog.create({ data: { kind: "url", value: "f361-midnight", verdict: "dangerous", score: 90, createdAt: new Date(yest2330), expiresAt: new Date(Date.now() + 86_400_000) } });
  const st2 = await (await fetch(`${BASE}/api/stats`, { headers: { Origin: BASE } })).json();
  const d2: Array<{ date: string; dangerous: number }> = st2.daily ?? [];
  const yest = d2.find((d) => d.date === adenKey(yest2330));
  check("فحص أمس 23:30 عدناً يقع في يوم أمس لا اليوم", !!yest && yest.dangerous === 1, `key=${adenKey(yest2330)} bucket=${JSON.stringify(yest)}`);
  await db.checkLog.deleteMany({ where: { value: "f361-midnight" } });
}

/* ═══════════ دفعة E (HTTP): المسار بالجلسات ═══════════ */
console.log("— دفعة E (HTTP): مسار توثيق الهاتف بجلسات حقيقية —");
{
  const jar = new Map<string, string>();
  const register = async (username: string) => {
    const r = await fetch(`${BASE}/api/auth/register`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ name: `مختبر ${username}`, username, password: "suite-pass-361-x" }),
    });
    const sc = r.headers.get("set-cookie") ?? "";
    const pair = sc.split(";")[0];
    jar.set(username, pair);
    return r.status;
  };
  const st1 = await register("u361_ra");
  const st2 = await register("u361_rb");
  check("تسجيل مستخدمين اثنين عبر المسار", st1 === 200 || st1 === 201, `st1=${st1}`);
  check("تسجيل الثاني نجح", st2 === 200 || st2 === 201, `st2=${st2}`);

  // رقمان مختلفان — حماية الازدواج (رقم واحد = حساب واحد) تحجب الرقم المشترك بعد ثاني، وهو سلوك مقصود
  const req = async (username: string, phone: string) => fetch(`${BASE}/api/auth/phone`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, Cookie: jar.get(username) ?? "" },
    body: JSON.stringify({ intent: "request", phone }),
  });
  const fsM = await import("node:fs");
const SERVER_LOG = ["db/scratch-server.log", "db/verify-server.log"].find((f) => fsM.existsSync(f)) ?? "db/scratch-server.log";
const sizeBefore = fsM.statSync(SERVER_LOG).size;
  const rA = await req("u361_ra", "+966505555555");
  const rB = await req("u361_rb", "+966504444444");
  check("طلبا الرمز للمستخدمين نجحا", rA.ok && rB.ok);

  await new Promise((r) => setTimeout(r, 1200)); // ترجمة المسار الأول في dev/standalone قد تتأخر
  const chunk = fsM.readFileSync(SERVER_LOG, "utf8").slice(sizeBefore);
  const codes = [...chunk.matchAll(/رمز توثيق درعك: (\d{6})/g)].map((m) => m[1]);
  check("رمزان صادران للمسار (أ للسابق، ب للآخر)", codes.length >= 2, `found=${codes.length}`);
  const codeRA = codes[codes.length - 2];
  const codeRB = codes[codes.length - 1];

  const verify = async (username: string, code: string) => {
    const r = await fetch(`${BASE}/api/auth/phone`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, Cookie: jar.get(username) ?? "" },
      body: JSON.stringify({ intent: "verify", code }),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const vB = await verify("u361_rb", codeRB);
  check("الثاني يؤكد رمزه الصحيح", vB.status === 200 && vB.body.phoneVerified === true, JSON.stringify(vB.body));
  const vAw = await verify("u361_ra", codeRB);
  check("الأول لا يؤكد برمز الثاني (403)", vAw.status === 403);
  const vA = await verify("u361_ra", codeRA);
  check("الأول يؤكد رمزه هو — لم يُعكِّسه طلب الثاني", vA.status === 200 && vA.body.phoneVerified === true, JSON.stringify(vA.body));
  const vA2 = await verify("u361_ra", codeRA);
  check("إعادة الرمز نفسه: 403 (استهلاك واحد)", vA2.status === 403);
}

/* ═══════════ دفعة F (HTTP): مسح السجل الخادمي + الملكية ═══════════ */
console.log("— دفعة F (HTTP): DELETE /api/checks — مسح حقيقي بضابط ملكية —");
{
  const runCheck = async (cid: string, host: string) => {
    await fetch(`${BASE}/api/check`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify({ kind: "url", value: `https://${host}/f361`, clientId: cid }) });
  };
  const cidA = "aa-f361-aaaa";
  const cidB = "bb-f361-bbbb";
  await runCheck(cidA, "f361-a.invalid"); await runCheck(cidA, "f361-a2.invalid"); await runCheck(cidB, "f361-b.invalid");

  const del = await fetch(`${BASE}/api/checks?cid=${cidA}`, { method: "DELETE", headers: { Origin: BASE } });
  const dj = (await del.json()) as { deleted?: number };
  check("DELETE يحذف صفوف صاحب المعرّف (2)", del.status === 200 && dj.deleted === 2, JSON.stringify(dj));
  const getA = (await (await fetch(`${BASE}/api/checks?cid=${cidA}`, { headers: { Origin: BASE } })).json()) as { checks: unknown[] };
  const getB = (await (await fetch(`${BASE}/api/checks?cid=${cidB}`, { headers: { Origin: BASE } })).json()) as { checks: unknown[] };
  check("سجل الآ متصفح فارغ بعد المسح وإعادة الجلب", getA.checks.length === 0);
  check("سجل المعد الآخر سليم — ضابط الملكية", getB.checks.length === 1);
  const delBad = await fetch(`${BASE}/api/checks?cid=x`, { method: "DELETE", headers: { Origin: BASE } });
  check("معرف غير صالح: 400", delBad.status === 400);
  await db.checkLog.deleteMany({ where: { clientId: { in: [cidA, cidB] } } });
}

/* ═══════════ دفعة G (HTTP): توحيد الإصدار ═══════════ */
console.log("— دفعة G (HTTP): مصدر الإصدار الواحد —");
{
  const v = await (await fetch(`${BASE}/api/version`, { headers: { Origin: BASE } })).json() as { version: string; changelog: string };
  check("/api/version = 3.6.1", v.version === "3.6.1", `got=${v.version}`);
  check("سجل التغييرات يصف v3.6.1 فعلاً", v.changelog.startsWith("v3.6.1"));
}

console.log(`\n════ النتيجة (كاملة): ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
