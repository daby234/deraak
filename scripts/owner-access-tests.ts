#!/usr/bin/env bun
/**
 * اختبارات قبول بوابة المالك — v3.3.9 — تُشغّل على خادم نشط:
 *   bun scripts/owner-access-tests.ts http://localhost:3000
 *
 * يُنشئ حساب مالك مؤقتاً (بكلمة عشوائية في الذاكرة فقط) ومستخدماً عادياً
 * مؤقتاً، يجري كل سيناريوهات القبول، ثم ينظف كل بياناته (حساب/جلسات/تدقيق).
 * حارس أمان: يرفض العمل إن وُجد حساب مالك حقيقي مُسند مسبقاً — لا يلمسه أبداً.
 *
 * التغطية: رفض المجهول، رفض كلمة خاطئة برسالة عامة، CSRF، جلسة خادمية
 * بكوكي HttpOnly، اعتراف بوابات الإشراف بالمالك، منع صلاحيات الجهة، منع
 * ترقية المستخدم العادي، /owner كرابط مباشر لا تجاوز، الخروج يبطل، تغيير
 * كلمة المرور يبطل كل الجلسات، حد المعدل المشترك عبر بصمة الاعتماد.
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { createSessionForUser } from "@/lib/auth/session";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = new PrismaClient();

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

async function api(
  path: string,
  opts: { method?: string; body?: unknown; cookie?: string; origin?: string } = {}
) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      // v3.4.0 — السياسة الصارمة: كل طلب متغيّر الحالة يرسل Origin بنفس الأصل
      // (محاكاة المتصفح)، ما لم يُمرَّر Origin صراحةً لاختبار الرفض نفسه
      ...(opts.origin !== undefined
        ? opts.origin
          ? { Origin: opts.origin }
          : {}
        : (opts.method ?? (opts.body ? "POST" : "GET")).toUpperCase() !== "GET"
          ? { Origin: BASE }
          : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    redirect: "manual",
  });
  return res;
}

function cookieFrom(res: Response, name: string): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const m = raw.match(new RegExp(`${name}=([^;]*)`));
  return m ? `${name}=${m[1]}` : null;
}

const TEST_PW = `OwnerGate-${randomBytes(12).toString("base64url")}`;
const NEW_PW = `OwnerGate-${randomBytes(12).toString("base64url")}`;

async function main() {
  console.log(`\n=== اختبارات بوابة المالك v3.3.9 — ${BASE} ===\n`);

  // ═══ التجهيز: حارس + حسابات مؤقتة ═══
  const existing = await db.ownerAccount.findFirst({ select: { id: true } });
  if (existing) {
    console.error("✗ يوجد حساب مالك مُسند مسبقاً — اختبارات القبول تعمل على بيئة بلا حساب فقط (حارس: لا نلمس حساباً حقيقياً)");
    process.exit(1);
  }
  // عدادات بوابة المالك من جولات سابقة (نفس نافذة 15 دقيقة) تفسد القياس —
  // تُنظّف هنا حصراً على بيئة بلا إسناد (الحارس أعلاه يضمن عدم التشغيل على نشر حي مُسند)
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "owner-fail:" } } });
  const testOwner = await db.ownerAccount.create({
    data: { label: "owner-test", passwordHash: await hashPassword(TEST_PW) },
  });
  const testUsername = `ownertest_${randomBytes(4).toString("hex")}`;
  const testUser = await db.user.create({
    data: { name: "مختبر بوابة المالك", username: testUsername, passwordHash: await hashPassword(`UserTest-${randomBytes(8).toString("base64url")}`), role: "user", status: "active" },
  });
  const userToken = await createSessionForUser(testUser.id, null, "owner-tests", { mfaVerified: false });
  const userCookie = `deraak_session=${userToken}`;

  let ownerCookie: string | null = null;

  try {
    // ═══ 1) المجهول مرفوض من كل شيء ═══
    let res = await api("/api/owner/session");
    check("المجهول: /api/owner/session → 401", res.status === 401);

    res = await api("/api/admin/users");
    check("المجهول: /api/admin/users → 403 (البوابة الخادمية بلا تغيير)", res.status === 403);

    // ═══ 2) كلمة خاطئة — رسالة عامة بلا تعداد حالة ═══
    res = await api("/api/owner/auth", { body: { password: "wrong-guess-123" } });
    const wrongBody = (await res.json()) as { error?: string };
    check("كلمة خاطئة → 401 برسالة عامة", res.status === 401 && typeof wrongBody.error === "string");

    // ═══ 3) CSRF: أصل غريب مرفوض ═══
    res = await api("/api/owner/auth", { body: { password: TEST_PW }, origin: "https://evil.example" });
    check("Origin خارجي → 403 CSRF", res.status === 403);

    // ═══ 4) دخول ناجح — جلسة خادمية بكوكي HttpOnly ═══
    res = await api("/api/owner/auth", { body: { password: TEST_PW } });
    const setCookie = res.headers.get("set-cookie") ?? "";
    ownerCookie = cookieFrom(res, "deraak_owner");
    check("كلمة صحيحة → 200 + كوكي جلسة", res.status === 200 && !!ownerCookie);
    check("الكوكي HttpOnly (لا سكربت يقرأه)", /httponly/i.test(setCookie));

    // ═══ 5) فحص الجلسة ═══
    res = await api("/api/owner/session", { cookie: ownerCookie! });
    const sessionBody = (await res.json()) as { ok?: boolean; label?: string };
    check("الجلسة صالحة → ok:true", res.status === 200 && sessionBody.ok === true);

    res = await api("/api/owner/session", { cookie: userCookie });
    check("جلسة مستخدم عادي لا تصلح بوابة المالك → 401", res.status === 401);

    // ═══ 6) بوابات الإشراف تعترف بجلسة المالك ═══
    for (const [path, name] of [
      ["/api/admin/users", "المستخدمون (supervisorOrOwner)"],
      ["/api/admin/audit", "التدقيق (supervisorOrOwner)"],
      ["/api/admin/platform", "صحة المنصة (authorizePanel)"],
      ["/api/admin/verification", "التوثيق (authorizePanel)"],
      ["/api/blackmail/admin", "بلاغات الابتزاز (authorizePanel)"],
    ] as const) {
      res = await api(path, { cookie: ownerCookie! });
      check(`بوابة ${name} تخدم المالك → 200`, res.status === 200, `got ${res.status}`);
    }

    // ═══ 7) صلاحيات الجهة لا تمتد للمالك (فصل صلاحيات صريح) ═══
    res = await api("/api/authority", { cookie: ownerCookie! });
    check("بوابة الجهة ترفض المالك (allowOwner:false)", !res.ok && res.status !== 200, `got ${res.status}`);

    // ═══ 8) /api/me/role يعترف بالمالك بلا حساب مستخدم ═══
    res = await api("/api/me/role", { cookie: ownerCookie! });
    const roleBody = (await res.json()) as { role?: string; canAdmin?: boolean; canAbuse?: boolean; canAuthority?: boolean; authenticated?: boolean };
    check(
      "me/role للمالك: role=owner + canAdmin/canAbuse + authenticated=false + canAuthority=false",
      res.status === 200 && roleBody.role === "owner" && roleBody.canAdmin === true && roleBody.canAbuse === true && roleBody.canAuthority === false && roleBody.authenticated === false
    );

    // ═══ 9) منع الترقية: مستخدم عادي يبقى مرفوضاً في كل شيء ═══
    res = await api("/api/admin/users", { cookie: userCookie });
    check("مستخدم عادي: بوابات الإشراف → 403", res.status === 403);
    res = await api("/api/owner/session", { cookie: userCookie });
    check("مستخدم عادي: جلسة المالك ترفضه → 401 (لا ترقية ذاتية)", res.status === 401);

    // ═══ 10) /owner كرابط مباشر لا يتجاوز الفحص الخادمي ═══
    res = await api("/owner");
    const pageHtml = await res.text();
    check("صفحة /owner تُخدم علناً (قشرة فقط)", res.status === 200 && pageHtml.length > 100);
    res = await api("/api/owner/session");
    check("لكن بياناتها خادمية حصراً — بلا كوكي → 401", res.status === 401);

    // ═══ 11) الخروج يبطل الجلسة خادمياً ═══
    res = await api("/api/owner/logout", { method: "POST", cookie: ownerCookie! });
    check("الخروج → ok", res.status === 200);
    res = await api("/api/owner/session", { cookie: ownerCookie! });
    check("بعد الخروج: الجلسة مُبطلّة → 401", res.status === 401);
    res = await api("/api/admin/users", { cookie: ownerCookie! });
    check("بعد الخروج: بوابات الإشراف ترفض الكوكي الميت → 403", res.status === 403);
    res = await api("/api/admin/users", { cookie: `${userCookie}; ${ownerCookie ?? ""}` });
    check("كوكي مستخدم عادي + كوكي مالك مُبطل معاً → 403 (لا تركيب يمنح شيئاً)", res.status === 403, `got ${res.status}`);

    // ═══ 12) تغيير كلمة المرور يبطل كل الجلسات ═══
    res = await api("/api/owner/auth", { body: { password: TEST_PW } });
    ownerCookie = cookieFrom(res, "deraak_owner");
    check("دخول جديد لتجربة تغيير الكلمة", res.status === 200 && !!ownerCookie);

    res = await api("/api/owner/password", {
      method: "POST",
      cookie: ownerCookie!,
      body: { currentPassword: "totally-wrong-current", newPassword: NEW_PW },
    });
    check("تغيير بكلمة حالية خاطئة → 401", res.status === 401, `got ${res.status} body=${(await res.clone().text().catch(() => "")).slice(0, 140)}`);

    res = await api("/api/owner/password", {
      method: "POST",
      cookie: ownerCookie!,
      body: { currentPassword: TEST_PW, newPassword: "short" },
    });
    check("سياسة الكلمة الجديدة ترفض القصيرة → 400", res.status === 400);

    res = await api("/api/owner/password", {
      method: "POST",
      cookie: ownerCookie!,
      body: { currentPassword: TEST_PW, newPassword: NEW_PW },
    });
    check("تغيير صحيح → 200", res.status === 200, `got ${res.status} body=${(await res.clone().text().catch(() => "")).slice(0, 140)}`);

    res = await api("/api/owner/session", { cookie: ownerCookie! });
    check("بعد التغيير: كل الجلسات القديمة مُبطلّة → 401", res.status === 401, `got ${res.status}`);

    res = await api("/api/owner/auth", { body: { password: TEST_PW } });
    check("الكلمة القديمة لم تعد تعمل → 401", res.status === 401, `got ${res.status}`);

    res = await api("/api/owner/auth", { body: { password: NEW_PW } });
    const newCookie = cookieFrom(res, "deraak_owner");
    check("الكلمة الجديدة تعمل → جلسة جديدة", res.status === 200 && !!newCookie, `got ${res.status}`);

    // ═══ 13) حد المعدل المشترك: تخمين متكرر بكلمة واحدة يُحجب (بصمة الاعتماد 8/15د) ═══
    let saw429 = false;
    let lastStatus = 0;
    for (let i = 0; i < 9; i++) {
      res = await api("/api/owner/auth", { body: { password: "rate-limit-guess-1" } });
      lastStatus = res.status;
      if (res.status === 429) saw429 = true;
    }
    check("9 تخمينات بنفس الكلمة → حجب 429 (بعد السقف)", saw429 && lastStatus === 429, `last=${lastStatus}`);

    res = await api("/api/owner/auth", { body: { password: NEW_PW } });
    check("كلمة صحيحة (بصمة مختلفة) لا يتأثر بها الحجب → 200", res.status === 200, `got ${res.status}`);

    // ═══ 14) سجل التدقيق المخصص سجّل المسارات ═══
    const auditActions = await db.ownerAuditLog.groupBy({ by: ["action"], _count: { _all: true } });
    const actions = new Set(auditActions.map((a) => a.action));
    check(
      "OwnerAuditLog يوثّق: دخول/فشل/خروج/تغيير كلمة",
      actions.has("owner-login") && actions.has("owner-login-fail") && actions.has("owner-logout") && actions.has("owner-password-change")
    );
    const secrets = await db.ownerAuditLog.findMany({ take: 200, select: { metaJson: true } });
    const leaked = secrets.some((s) => s.metaJson.includes(TEST_PW) || s.metaJson.includes(NEW_PW));
    check("لا كلمة مرور خام في أي سجل تدقيق", !leaked);
  } finally {
    // ═══ التنظيف الكامل — لا بيانات اختبار تبقى ═══
    await db.ownerSession.deleteMany({ where: { ownerId: testOwner.id } });
    await db.ownerAuditLog.deleteMany({});
    await db.ownerAccount.delete({ where: { id: testOwner.id } });
    await db.userSession.deleteMany({ where: { userId: testUser.id } });
    await db.user.delete({ where: { id: testUser.id } });
    await db.$disconnect();
  }

  console.log(`\n=== النتيجة: ${passed} نجاح / ${failed} فشل ===`);
  if (failures.length) {
    console.log("فشلت:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error("✗ انهار المشغّل:", err instanceof Error ? err.message : err);
  try {
    await db.$disconnect();
  } catch {}
  process.exit(1);
});
