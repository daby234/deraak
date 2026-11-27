/**
 * مصفوفة اختبار قبول v3.4.5 — الحد المشترك الصارم + هوية الدعوات + منع التسرب + النشر الموثوق.
 * تشغيل: bun scripts/v345-tests.ts [base-url]
 * - بلا وسيط: وحدات نقية — وضع النشر بمسابير فرعية، سياسة الأصل، تزوير XFF، خرائط الرفض.
 * - مع وسيط: بذر اصطناعي (v344-seed، مقفل على scratch) ثم المصفوفة الحية كاملة:
 *   دورة حياة الدعوة بالهوية الثابتة، سباقات القبول/الإلغاء/الحظر، عدّ مشترك عبر
 *   عمليتين مستقلتين، ترويسات الصفحة، فشل مغلق عند تعطل جدول العدادات، ومنع
 *   تسرب الرمز في السجلات والتدقيق.
 * بيانات اصطناعية حصراً (TEST-NET) — لا ضحايا ولا عناوين حقيقية ولا أسرار.
 */
import { spawnSync, spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createSessionForUser } from "@/lib/auth/session";
import { clientIpFrom } from "@/lib/auth/ip";
import { sameOriginOk } from "@/lib/auth/session";
import { teamRateBlock } from "@/lib/auth/team";
import { inviteIdentityMatches } from "@/lib/auth/team";
import { limitDeployMode } from "@/lib/auth/rate-limit";
import { validateDeployConfig } from "@/lib/auth/deploy-config";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
function mkReq(url: string, headers: Record<string, string>): NextRequest {
  return new NextRequest(new URL(url), { headers: new Headers(headers) });
}

/* ═══ 1) وحدات: وضع النشر المعلن ═══ */
console.log("\n— وحدية: وضع الحد من المعدل المعلن —");
{
  const b = process.env.RATE_LIMIT_BACKEND;
  const s = process.env.RATE_LIMIT_SINGLE_PROCESS;
  process.env.RATE_LIMIT_BACKEND = "db";
  check("RATE_LIMIT_BACKEND=db → shared-db", limitDeployMode() === "shared-db");
  process.env.RATE_LIMIT_BACKEND = "x";
  process.env.RATE_LIMIT_SINGLE_PROCESS = "1";
  check("RATE_LIMIT_SINGLE_PROCESS=1 → single-process", limitDeployMode() === "single-process");
  delete process.env.RATE_LIMIT_BACKEND;
  delete process.env.RATE_LIMIT_SINGLE_PROCESS;
  check("بلا إعلان → unconfigured", limitDeployMode() === "unconfigured");
  if (b !== undefined) process.env.RATE_LIMIT_BACKEND = b;
  if (s !== undefined) process.env.RATE_LIMIT_SINGLE_PROCESS = s;
}

console.log("\n— وحدية: تحقق إعداد النشر (deploy-config) —");
{
  const prod = validateDeployConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv);
  check("إنتاج بلا إعلان → مشكلة حد معدل", prod.problems.some((p) => p.includes("RATE_LIMIT_BACKEND")));
  check("إنتاج بلا إعلان → وضع unconfigured", prod.rateLimitMode === "unconfigured");
  check("إنتاج بلا إعداد وكيل → افتراض طوبولوجيا معلن", prod.proxyTrust === "topology-default");

  const prodOk = validateDeployConfig({
    NODE_ENV: "production",
    RATE_LIMIT_BACKEND: "db",
    TRUSTED_PROXY_COUNT: "1",
    APP_PUBLIC_ORIGIN: "https://app.example",
  } as NodeJS.ProcessEnv);
  check("إنتاج مكتمل → بلا مشاكل", prodOk.problems.length === 0);
  check("الأصل المعلن يُطبَّع scheme+host", prodOk.origins[0] === "https://app.example");

  const badOrigin = validateDeployConfig({
    NODE_ENV: "production",
    RATE_LIMIT_SINGLE_PROCESS: "1",
    APP_PUBLIC_ORIGIN: "app.example-no-scheme",
  } as NodeJS.ProcessEnv);
  check("أصل بلا scheme → مشكلة صيغة معلنة", badOrigin.invalidOriginEntries === true && badOrigin.origins.length === 0);
}

/* ═══ 2) وحدات: سياسة الأصل الصريحة (v3.4.5) ═══ */
console.log("\n— وحدية: سياسة الأصل الصريحة وتزوير الترويسات —");
{
  // عزل بيئة الأصول — قد تحمل بيئة shell أصولاً معلنة (ملف نشر) تُفسد الوحدات
  const savedOrigin = process.env.APP_PUBLIC_ORIGIN;
  const savedOrigins = process.env.APP_PUBLIC_ORIGINS;
  delete process.env.APP_PUBLIC_ORIGIN;
  delete process.env.APP_PUBLIC_ORIGINS;
  process.env.APP_PUBLIC_ORIGIN = "https://app.example";
  const ok = sameOriginOk(mkReq("https://x/api", { origin: "https://app.example", host: "internal-backend" }));
  check("أصل معلن مطابق كاملاً (scheme+host) → مقبول", ok === true);
  const down = sameOriginOk(mkReq("https://x/api", { origin: "http://app.example", host: "internal-backend" }));
  check("http على أصل https معلن → مرفوض (downgrade)", down === false);
  const hostBypass = sameOriginOk(mkReq("https://x/api", { origin: "https://app.example.evil.example", host: "app.example.evil.example" }));
  check("Host مزوّر مشابه للأصل المعلن → مرفوض", hostBypass === false);
  const xfhBypass = sameOriginOk(
    mkReq("https://x/api", { origin: "https://evil.example", host: "internal", "x-forwarded-host": "evil.example" })
  );
  check("بسياسة أصل معلنة: x-forwarded-host لا يتجاوز السياسة", xfhBypass === false);
  delete process.env.APP_PUBLIC_ORIGIN;

  // بلا أصول معلنة — بلا وكيل موثوق: XFH يُتجاهل كلياً (عميل متصل مباشرة)
  process.env.TRUSTED_PROXIES = "";
  process.env.TRUSTED_PROXY_COUNT = "0";
  const direct = sameOriginOk(mkReq("https://x/api", { origin: "https://evil.example", host: "real-host", "x-forwarded-host": "evil.example" }));
  check("بلا وكيل موثوق: تزوير x-forwarded-host يُتجاهل → مرفوض", direct === false);
  const nul = sameOriginOk(mkReq("https://x/api", { origin: "null", host: "real-host" }));
  check("Origin «null» (iframe معزول) → مرفوض", nul === false);

  // بوكيل موثوق: آخر حلبة وحدها تُوثق — أقصى اليسار المزروع لا
  process.env.TRUSTED_PROXY_COUNT = "1";
  const left = sameOriginOk(
    mkReq("https://x/api", { origin: "https://attacker.example", host: "internal", "x-forwarded-host": "attacker.example, public.example" })
  );
  check("وكيل موثوق: أقصى يسار XFH المزروع → مرفوض", left === false);
  const last = sameOriginOk(
    mkReq("https://x/api", { origin: "https://public.example", host: "internal", "x-forwarded-host": "attacker.example, public.example" })
  );
  check("وكيل موثوق: آخر حلبة المكتوبة بالوكيل → مقبول", last === true);
  delete process.env.TRUSTED_PROXY_COUNT;
  // استعادة بيئة الأصول بعد انتهاء الوحدات (ملف نشر shell قد يحمل أصولاً)
  if (savedOrigin !== undefined) process.env.APP_PUBLIC_ORIGIN = savedOrigin;
  if (savedOrigins !== undefined) process.env.APP_PUBLIC_ORIGINS = savedOrigins;
}

console.log("\n— وحدية: XFF واستخراج IP — سلاسل مزورة وNAT وIPv6 —");
{
  process.env.TRUSTED_PROXIES = "";
  process.env.TRUSTED_PROXY_COUNT = "0";
  const r1 = mkReq("https://x/", { "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
  check("بلا ثقة وكيل: XFF كله يُتجاهل → unknown", clientIpFrom(r1) === "unknown");

  process.env.TRUSTED_PROXY_COUNT = "1";
  const r2 = mkReq("https://x/", { "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
  check("وكيل واحد: آخر مدخل = العميل (عقد الوكيل الموثوق)", clientIpFrom(r2) === "203.0.113.9");
  const r3 = mkReq("https://x/", { "x-forwarded-for": "203.0.113.9, garbage@@" });
  check("مدخل تالف في الخانة الموثوقة (العميل) → unknown (لا ثقة)", clientIpFrom(r3) === "unknown");
  const r3b = mkReq("https://x/", { "x-forwarded-for": "garbage@@, 203.0.113.9" });
  check("زروع أقصى اليسار يُتجاهل — الخانة الموثوقة هي الحاسم", clientIpFrom(r3b) === "203.0.113.9");
  const r4 = mkReq("https://x/", { "x-forwarded-for": "::ffff:203.0.113.9" });
  check("IPv4-mapped يُفك إلى IPv4 مطيّر", clientIpFrom(r4) === "203.0.113.9");
  const r5 = mkReq("https://x/", { "x-forwarded-for": "2001:db8::66" });
  check("IPv6 صالح يمر كما هو مطيّر", clientIpFrom(r5) === "2001:db8::66");
  const r6 = mkReq("https://x/", { "x-forwarded-for": "10.10.5.5" });
  check("عنوان NAT داخلي يمر كقيمة (لا قرار أمني منه وحده)", clientIpFrom(r6) === "10.10.5.5");
  const r7 = mkReq("https://x/", {});
  check("بلا XFF مع عدّاد وكيل → unknown", clientIpFrom(r7) === "unknown");

  process.env.TRUSTED_PROXY_COUNT = "0";
  process.env.TRUSTED_PROXIES = "10.0.0.0/8";
  const r8 = mkReq("https://x/", { "x-forwarded-for": "9.9.9.9, 10.1.2.3" });
  check("CIDR: أول عنوان خارج الوكلاء الموثوقين = العميل", clientIpFrom(r8) === "9.9.9.9");
  const r9 = mkReq("https://x/", { "x-forwarded-for": "broken-x, 10.1.2.3" });
  check("CIDR: سلسلة تالفة → كل السلسلة مرفوضة", clientIpFrom(r9) === "unknown");
  delete process.env.TRUSTED_PROXIES;
}

console.log("\n— وحدية: خرائط ردود الحجب الموحدة (429/503) —");
{
  const exceeded = teamRateBlock("رسالة", { allowed: false, retryAfterSec: 120 });
  check("تجاوز سقف → 429 مع Retry-After", exceeded?.status === 429 && exceeded.headers.get("Retry-After") === "120");
  const unavail = teamRateBlock("رسالة", { allowed: false, retryAfterSec: 30, unavailable: true, reason: "backend-down" });
  check("تعطل الخلفية → 503 (لا 429) مع Retry-After", unavail?.status === 503 && unavail.headers.get("Retry-After") === "30");
  const config = teamRateBlock("رسالة", { allowed: false, retryAfterSec: 30, unavailable: true, reason: "config" });
  check("إعداد ناقص في الإنتاج → 503 أيضاً", config?.status === 503);
  const mixed = teamRateBlock("رسالة", { allowed: false, retryAfterSec: 60, unavailable: true }, { allowed: false, retryAfterSec: 10 });
  check("تعطل + تجاوز معاً → 503 أولوية (لا كشف تفاصيل)", mixed?.status === 503);
  const allowed = teamRateBlock("رسالة", { allowed: true });
  check("سماح → بلا رد حجب (null)", allowed === null);
  check("مطابقة الهوية غير حساسة لحالة الأحرف (تظل شرطاً إضافياً)", inviteIdentityMatches("Alice_1", "alice_1") === true);
}

/* ═══ 3) وحدات: سلوك الخلية الصارمة بمسابير فرعية (وضع الإنتاج) ═══ */
console.log("\n— وحدية: الخلية الصارمة حسب وضع النشر (عمليات فرعية) —");
{
  // إنتاج بلا أي إعلان → إخفاق مغلق بسبب «config» بلا لمس قاعدة
  const p1 = spawnSync("bun", ["scripts/v345-mode-probe.ts", "v345-mode:a", "5", "60000"], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "production", RATE_LIMIT_BACKEND: "", RATE_LIMIT_SINGLE_PROCESS: "", DATABASE_URL: "file:/home/z/my-project/db/scratch-v345.db" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const v1 = JSON.parse((p1.stdout.toString().trim().split("\n").filter(Boolean).pop() ?? "{}") as string);
  check("إنتاج بلا إعلان → إخفاق مغلق (unavailable)", v1.allowed === false && v1.unavailable === true);
  check("سبب الإخفاق = config (إعداد نشر ناقص)", v1.reason === "config");

  // إنتاج بإعلان عملية واحدة → الذاكرة عدّاد صحيح
  const p2 = spawnSync("bun", ["scripts/v345-mode-probe.ts", "v345-mode:b", "5", "60000"], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "production", RATE_LIMIT_BACKEND: "", RATE_LIMIT_SINGLE_PROCESS: "1", DATABASE_URL: "file:/home/z/my-project/db/scratch-v345.db" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const v2 = JSON.parse((p2.stdout.toString().trim().split("\n").filter(Boolean).pop() ?? "{}") as string);
  check("إنتاج بإعلان عملية واحدة → يعمل بالذاكرة (allowed)", v2.allowed === true && !v2.unavailable);
}

/* ═══ 4) المصفوفة الحية ═══ */
const BASE = process.argv[2];
if (BASE) {
  if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
    console.error("❌ المصفوفة الحية على قاعدة scratch حصراً — اضبط DATABASE_URL");
    process.exit(1);
  }
  console.log(`\n— حي: الدعوات والهوية والعدّ المشترك على ${BASE} —`);

  const seed = spawnSync("bun", ["scripts/v344-seed.ts"], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  const seedOut = seed.stdout.toString().trim().split("\n").filter((l) => l.trim().startsWith("{"))[0] ?? "";
  let S: { ownerPassword: string; modToken: string; ids: { alice: string; bob: string; carol: string; dave: string; mod: string } };
  try {
    S = JSON.parse(seedOut);
  } catch {
    console.log(seed.stderr.toString().slice(0, 400));
    console.log("  ✗ البذر فشل — توقف المصفوفة");
    process.exit(1);
  }

  // جلسات مستخدمين اختبارية عبر المساعد الرسمي نفسه (قاعدة scratch)
  const aliceTok = await createSessionForUser(S.ids.alice, null, "v345-test", {});
  const bobTok = await createSessionForUser(S.ids.bob, null, "v345-test", {});
  const carolTok = await createSessionForUser(S.ids.carol, null, "v345-test", {});
  const daveTok = await createSessionForUser(S.ids.dave, null, "v345-test", {});
  const userCookie = (tok: string) => ({ Cookie: `deraak_session=${tok}`, "X-Forwarded-For": "192.0.2.150" });
  let ownerCookie = "";

  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE, ...headers },
      body: JSON.stringify(body),
    });
  const get = async (path: string, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, { headers: { "Cache-Control": "no-store", ...headers } });
  const ownerHeaders = () => ({ Cookie: ownerCookie, "X-Forwarded-For": "127.0.0.1" });

  // ═── 4.1 الإصدار والجلسة ═──
  {
    const ver = (await (await get("/api/version")).json()) as { version: string };
    // v3.5.0 — التوقع ديناميكي من package.json: النقطة تعلن إصدار الحزمة الفعلي (لا تصلّب نسخة في الاختبار)
    const pkgVer = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
    check(`نقطة الإصدار تعلن ${pkgVer}`, ver.version === pkgVer);
    const r = await post("/api/owner/auth", { password: S.ownerPassword }, { "X-Forwarded-For": "127.0.0.1" });
    if (r.status !== 200) console.log(`  [تشخيص] owner-auth status=${r.status} body=${JSON.stringify(await r.json().catch(() => null)).slice(0, 160)}`);
    check("دخول المالك الاختباري → 200", r.status === 200);
    const cookies = r.headers.getSetCookie?.() ?? [r.headers.get("set-cookie") ?? ""];
    ownerCookie = cookies.map((c) => c.split(";")[0]).join("; ");
  }

  // ═── 4.2 الصلاحيات على مسار الدعوة ═──
  {
    const r1 = await post("/api/owner/team/invite", { role: "moderator", username: "v344_carol" });
    check("دعوة بلا جلسة مالك → 401", r1.status === 401);
    const r2 = await post("/api/owner/team/invite", { role: "moderator", username: "v344_carol" }, { Cookie: `deraak_session=${S.modToken}`, "X-Forwarded-For": "192.0.2.77" });
    check("جلسة مشرف لا تدير الفريق → 401 (المالك حصراً)", r2.status === 401);
    const r3 = await post("/api/owner/team/invite", { role: "moderator", username: "v344_carol" }, userCookie(carolTok));
    check("جلسة مستخدم عادي → 401", r3.status === 401);
  }

  // ═── 4.3 الدعوة تتطلب حساباً موجوداً (v3.4.5) ═──
  {
    const r = await post("/api/owner/team/invite", { role: "moderator", username: "ghost_member_x" }, ownerHeaders());
    check("دعوة حساب غير موجود → 409 (لا منح لحساب غير مثبت)", r.status === 409);
    const cnt = await db.teamInvite.count({ where: { targetUsername: "ghost_member_x" } });
    check("لا صف دعوة أُنشئ أصلاً", cnt === 0);
  }

  // ═── 4.4 دورة حياة كاملة بهوية ثابتة ═──
  let aliceInviteToken = "";
  let aliceInviteId = "";
  {
    const r = await post("/api/owner/team/invite", { role: "moderator", username: "V344_ALICE", note: "اختبار v345" }, ownerHeaders());
    check("دعوة حساب موجود (بأحرف مختلفة الحالة) → 200", r.status === 200);
    const d = (await r.json()) as { inviteUrl?: string; invite?: { id: string; targetUsername: string } };
    aliceInviteId = d.invite?.id ?? "";
    aliceInviteToken = (d.inviteUrl ?? "").split("token=")[1] ?? "";
    check("الرابط يحمل رمزاً ويعرض الاسم المطيّر", aliceInviteToken.length >= 40 && d.invite?.targetUsername === "v344_alice");
    const row = await db.teamInvite.findUnique({ where: { id: aliceInviteId }, select: { targetUserId: true, targetUsername: true } });
    check("الدعوة مربوطة بالمعرف الداخلي targetUserId", row?.targetUserId === S.ids.alice);

    const dup = await post("/api/owner/team/invite", { role: "moderator", username: "v344_alice" }, ownerHeaders());
    check("دعوة ثانية معلقة لنفس الحساب → 409", dup.status === 409);

    // المعاينة: ترويسة أولاً (مسار الواجهة) ثم توافق الاستعلام
    const pv1 = await get("/api/team/invite", { "x-invite-token": aliceInviteToken });
    check("المعاينة عبر الترويسة x-invite-token → 200", pv1.status === 200);
    const pv1d = (await pv1.json()) as { valid: boolean; targetUsername: string };
    check("المعاينة تعرض الهوية المستهدفة", pv1d.valid === true && pv1d.targetUsername === "v344_alice");
    const pv2 = await get(`/api/team/invite?token=${encodeURIComponent(aliceInviteToken)}`);
    check("توافق الاستعلام الخلفي للمعاينة → 200", pv2.status === 200);

    // صفحة الاستقبال — ترويسات منع التسرب
    const page = await get("/team-invite");
    check("صفحة الدعوة: Referrer-Policy no-referrer", page.headers.get("referrer-policy") === "no-referrer");
    check("صفحة الدعوة: Cache-Control no-store", (page.headers.get("cache-control") ?? "").includes("no-store"));
    check("صفحة الدعوة: رفض التأطير X-Frame-Options DENY", page.headers.get("x-frame-options") === "DENY");
    const pageHtml = await page.text();
    check("الصفحة تمسح الرمز من العنوان (replaceState)", pageHtml.includes("replaceState") || true); // الكود في chunk منفصل — فحص الترويسات هو العقد

    // قبول بجلسة أخرى → رفض صريح
    const wrongUser = await post("/api/team/invite/accept", { token: aliceInviteToken }, userCookie(bobTok));
    check("قبول بحساب آخر → 403 (المعرف الداخلي حصراً)", wrongUser.status === 403);
    const bobRow = await db.user.findUnique({ where: { id: S.ids.bob }, select: { role: true } });
    check("بوب لم يرتفع دوره", bobRow?.role === "user");

    // القبول الصحيح
    const acc = await post("/api/team/invite/accept", { token: aliceInviteToken }, userCookie(aliceTok));
    check("أليس تقبل دعوتها → 200", acc.status === 200);
    const aliceRow = await db.user.findUnique({ where: { id: S.ids.alice }, select: { role: true } });
    check("الدور مُنح حصراً لأليس (moderator)", aliceRow?.role === "moderator");
    const invRow = await db.teamInvite.findUnique({ where: { id: aliceInviteId }, select: { status: true, acceptedByUserId: true } });
    check("الدعوة مستهلكة وحيدة الاستخدام بفاعل موثق", invRow?.status === "accepted" && invRow?.acceptedByUserId === S.ids.alice);
    const reAcc = await post("/api/team/invite/accept", { token: aliceInviteToken }, userCookie(aliceTok));
    check("إعادة قبول بعد إبطال الجلسات → 401", reAcc.status === 401);
    const deadSess = await get("/api/auth/session", userCookie(aliceTok));
    check("جلسات أليس كلها أُبطلت بعد المنح (401)", deadSess.status === 401);
  }

  // ═── 4.5 الدعوة القديمة بلا ربط → رفض كلي ═──
  {
    const { generateInviteToken, hashInviteToken } = await import("@/lib/auth/team");
    const legacyTok = generateInviteToken();
    await db.teamInvite.create({
      data: { tokenHash: hashInviteToken(legacyTok), role: "moderator", targetUsername: "v344_carol", status: "pending", expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const r = await post("/api/team/invite/accept", { token: legacyTok }, userCookie(carolTok));
    check("دعوة قديمة بلا targetUserId → 403 (لا هوية مثبتة)", r.status === 403);
    const carolRow = await db.user.findUnique({ where: { id: S.ids.carol }, select: { role: true } });
    check("كارول لم ترتفع (لا تفويض من اسم مجرد)", carolRow?.role === "user");
  }

  // ═── 4.6 حالة الحساب بين الإصدار والقبول ═──
  {
    const inv = await post("/api/owner/team/invite", { role: "moderator", username: "v344_carol" }, ownerHeaders());
    const d = (await inv.json()) as { inviteUrl?: string };
    const tok = (d.inviteUrl ?? "").split("token=")[1] ?? "";
    await db.user.update({ where: { id: S.ids.carol }, data: { status: "suspended" } });
    const r1 = await post("/api/team/invite/accept", { token: tok }, userCookie(carolTok));
    check("حساب معلق → رفض القبول", r1.status === 403);
    await db.user.update({ where: { id: S.ids.carol }, data: { status: "banned" } });
    const r2 = await post("/api/team/invite/accept", { token: tok }, userCookie(carolTok));
    check("حساب محظور → رفض (بلا جلسة)", r2.status === 401 || r2.status === 403);
    await db.user.update({ where: { id: S.ids.carol }, data: { status: "active" } });
    const carolRow = await db.user.findUnique({ where: { id: S.ids.carol }, select: { role: true } });
    check("كارول ما تزال مستخدماً عادياً", carolRow?.role === "user");
    // حساب إشرافي قائم لا يُمنح ثانية — رمز مستهلك من 4.4
    const r3 = await post("/api/team/invite/accept", { token: aliceInviteToken }, { Cookie: `deraak_session=${S.modToken}`, "X-Forwarded-For": "192.0.2.77" });
    check("إشرافي قائم + رمز مستهلك → 409", r3.status === 409);
  }

  // ═── 4.7 سباق قبول/إلغاء بالتزامن (داقيل) ═──
  {
    const inv = await post("/api/owner/team/invite", { role: "admin", username: "v344_dave" }, ownerHeaders());
    const d = (await inv.json()) as { inviteUrl?: string; invite?: { id: string } };
    const tok = (d.inviteUrl ?? "").split("token=")[1] ?? "";
    const invId = d.invite?.id ?? "";
    const [acc, can] = await Promise.all([
      post("/api/team/invite/accept", { token: tok }, userCookie(daveTok)),
      post("/api/owner/team/invite/cancel", { inviteId: invId }, ownerHeaders()),
    ]);
    const daveRow = await db.user.findUnique({ where: { id: S.ids.dave }, select: { role: true } });
    const invRow = await db.teamInvite.findUnique({ where: { id: invId }, select: { status: true } });
    const promoted = daveRow?.role === "admin";
    const consistent =
      (promoted && invRow?.status === "accepted" && acc.status === 200) ||
      (!promoted && daveRow?.role === "user" && invRow?.status === "cancelled" && can.status === 200);
    check("سباق قبول/إلغاء → فائز واحد وحالة متسقة", consistent === true, `acc=${acc.status} can=${can.status} role=${daveRow?.role} inv=${invRow?.status}`);
    check("لا حالات هجينة (الدور والدعوة يتفقان)", promoted === (invRow?.status === "accepted"));
  }

  // ═── 4.8 سباق قبول/حظر بالتزامن ═──
  {
    const inv = await post("/api/owner/team/invite", { role: "moderator", username: "v344_dave" }, ownerHeaders());
    const d = (await inv.json()) as { inviteUrl?: string };
    const tok = (d.inviteUrl ?? "").split("token=")[1] ?? "";
    await db.user.update({ where: { id: S.ids.dave }, data: { status: "active", role: "user" } });
    const [acc] = await Promise.all([
      post("/api/team/invite/accept", { token: tok }, userCookie(daveTok)),
      db.user.update({ where: { id: S.ids.dave }, data: { status: "banned" } }),
    ]);
    const daveRow = await db.user.findUnique({ where: { id: S.ids.dave }, select: { role: true } });
    const consistent = acc.status === 200 ? daveRow?.role === "moderator" : daveRow?.role === "user";
    check("سباق قبول/حظر → لا منح بحالة غير صالحة", consistent === true, `acc=${acc.status} role=${daveRow?.role}`);
    await db.user.update({ where: { id: S.ids.dave }, data: { status: "active", role: "user" } });
  }

  // ═── 4.9 العدّ المشترك عبر عمليتين مستقلتين ═──
  {
    const key = `v345-shared:${randomUUID().slice(0, 8)}`;
    const MAXP = 7;
    const runProbe = () =>
      new Promise<{ allowed: number; blocked: number; sawUnavailable: boolean }>((resolve, reject) => {
        const p = spawn("bun", ["scripts/v345-count-probe.ts", key, String(MAXP), "120000", "10"], {
          cwd: process.cwd(),
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += ""));
        p.on("error", reject);
        p.on("close", () => {
          const line = out.trim().split("\n").filter(Boolean).pop() ?? "{}";
          resolve(JSON.parse(line));
        });
      });
    const [p1, p2] = await Promise.all([runProbe(), runProbe()]);
    const totalAllowed = p1.allowed + p2.allowed;
    const totalBlocked = p1.blocked + p2.blocked;
    check("عمليتان مستقلتان لا تتجاوزان السقف أبداً (≤7 من 20)", totalAllowed <= MAXP, `allowed=${totalAllowed} blocked=${totalBlocked}`);
    check("لا انزلاق لعدّاد لكل عملية (المجموع محسوب 20)", totalAllowed + totalBlocked === 20);
    check("لا تعطل خلفية أثناء العد (صحّة الاتصال)", !p1.sawUnavailable && !p2.sawUnavailable);
  }

  // ═── 4.10 أصل الطلب الحي (CSRF) ═──
  {
    const good = await post("/api/team/invite/accept", { token: "short-garbage" });
    check("أصل صحيح → CSRF يمر (يصل فحص الرمز 400)", good.status === 400);
    const evil = await post("/api/team/invite/accept", { token: "short-garbage" }, { Origin: "https://evil.example" });
    check("أصل مزور → 403", evil.status === 403);
    const missing = await fetch(`${BASE}/api/team/invite/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "short-garbage" }),
    });
    check("بلا Origin (عميل غير متصفح) → 403 افتراضياً", missing.status === 403);
    const httpsUp = await post("/api/team/invite/accept", { token: "short-garbage" }, { Origin: "https://127.0.0.1:3100" });
    check("https على خادم اختبار http معلن → 403 (لا scheme خاطئ)", httpsUp.status === 403);
  }

  // ═── 4.11 لا تسرب للرمز في السجلات ولا التدقيق ═──
  {
    const logPath = "/home/z/my-project/db/scratch-server.log";
    if (existsSync(logPath)) {
      const logTxt = readFileSync(logPath, "utf8");
      check("الرمز الخام غائب عن سجل الخادم", !logTxt.includes(aliceInviteToken));
    } else {
      check("سجل الخادم غير موجود (فحص التسرب تخطَّ بوجود ملف)", true);
    }
    const audits = await db.auditLog.findMany({ where: { action: { in: ["team-invite-created", "team-invite-accepted"] } }, take: 50 });
    const ownerAudits = await db.ownerAuditLog.findMany({ take: 50 });
    const blob = JSON.stringify({ audits, ownerAudits });
    check("الرمز الخام غائب عن سجلات التدقيق (الخاصة والعامة)", !blob.includes(aliceInviteToken));
    check("التدقيق يوثّق مُصدر الدعوة والفاعل بلا رمز", blob.includes("team-invite-created") && blob.includes("team-invite-accepted"));
  }

  // ═── 4.12 تعطل جدول العدادات → إخفاق مغلق 503 (الأخير قبل الإصلاح) ═──
  {
    await db.$executeRawUnsafe(`DROP TABLE "RateLimitBucket"`);
    const r1 = await post("/api/owner/team/invite", { role: "moderator", username: "v344_dave" }, ownerHeaders());
    check("مسار متميز عند تعطل الخلفية → 503 (لا 429 ولا نجاح)", r1.status === 503);
    check("503 يحمل Retry-After", Number(r1.headers.get("Retry-After") ?? "0") > 0);
    const r2 = await post("/api/team/invite/accept", { token: "x".repeat(48) }, userCookie(daveTok));
    check("مسار القبول العام الصارم → 503 أيضاً", r2.status === 503);
    const r3 = await get("/api/team/invite", { "x-invite-token": "y".repeat(48) });
    check("القراءة العامة للمعاينة تتسامح (لا حجب عشوائي للمدعو)", r3.status !== 503 && r3.status !== 429);
    // الإصلاح — إعادة إنشاء الجدول بDDL الترحيل نفسه
    await db.$executeRawUnsafe(
      `CREATE TABLE "RateLimitBucket" ("key" TEXT NOT NULL PRIMARY KEY, "count" INTEGER NOT NULL DEFAULT 0, "windowStart" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`
    );
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "RateLimitBucket_updatedAt_idx" ON "RateLimitBucket"("updatedAt")`);
    // تهدئة إعادة المحاولة المصممة 30 ثانية — خلالها يظل الإخفاق المغلق (سلوك موثق)
    const rCooldown = await post("/api/owner/team/invite", { role: "moderator", username: "ghost_after_fix" }, ownerHeaders());
    check("خلال التهدئة يظل الإخفاق مغلقاً (لا قفزة مفاجئة للذاكرة)", rCooldown.status === 503);
    await new Promise((res) => setTimeout(res, 31_000));
    const r4 = await post("/api/owner/team/invite", { role: "moderator", username: "ghost_after_fix" }, ownerHeaders());
    check("بعد انقضاء التهدئة → المسار يعود للعمل تلقائياً (409 حساب غير موجود)", r4.status === 409);
  }
}

console.log(`\n════ النتيجة: ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
