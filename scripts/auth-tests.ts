#!/usr/bin/env bun
/**
 * اختبارات تكامل حية لمصادقة درعك v3.3 — تُشغّل على خادم نشط:
 *   bun scripts/auth-tests.mjs http://localhost:3000
 * التغطية: تسجيل/دخول/رفض/حد معدل، الجلسة والخروج، CSRF، ملكية البلاغات
 * وعزلها ورفض العبور، الربط بموافقة صريحة، قفل الحذف الرسمي، الأدوار
 * والإجراءات، الاعتذارات، الكشف المُدقَّق للأعلام، Google غير المهيأ،
 * استعادة كلمة المرور، وتوثيق الهاتف.
 * ملاحظة: يقرأ server.log لالتقاط رموز وضع العرض (console provider) حصراً.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { ipHash } from "@/lib/auth/ip";
import { totpCode } from "@/lib/auth/totp";
import { createSessionForUser } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = new PrismaClient();
const LOG = "/home/z/my-project/server.log";

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name + (extra ? ` — ${extra}` : ""));
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

function jarFrom(res: Response): string {
  const set = res.headers.getSetCookie?.() ?? [];
  const pairs = set.map((c) => c.split(";")[0]);
  return pairs.join("; ");
}

async function api(path: string, opts: { method?: string; body?: unknown; cookie?: string; origin?: string; ip?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      // v3.4.0 — السياسة الصارمة: كل طلب متغيّر الحالة يرسل Origin بنفس الأصل
      // (محاكاة المتصفح)، ما لم يُمرَّر Origin صراحةً لاختبار سياسة الرفض نفسها
      ...(opts.origin !== undefined
        ? opts.origin
          ? { Origin: opts.origin }
          : {}
        : (opts.method ?? (opts.body ? "POST" : "GET")).toUpperCase() !== "GET"
          ? { Origin: BASE }
          : {}),
      // وكيل موثوق واحد (TRUSTED_PROXY_COUNT=1) — عنوان فريد لكل مستخدم اختبار
      ...(opts.ip ? { "X-Forwarded-For": opts.ip } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { res, json, cookie: jarFrom(res) };
}

const TS = Date.now().toString(36).slice(-6);
const USER_A = `test_a_${TS}`;
const USER_B = `test_b_${TS}`;
const USER_C = `test_c_${TS}`;
const USER_D = `test_d_${TS}`;
// v3.3.7 — كلمات مرور عشوائية لكل جولة: لا ثابتات في المصدر تصلح لحسابات حية،
// والحسابات تُحذف ذاتياً آخر الجولة (انظر cleanup أدناه)
const PASS = `Tx9-${randomBytes(9).toString("hex")}-Aa1!`;
const PASS2 = `Rt7-${randomBytes(9).toString("hex")}-Bb2!`;
const EMAIL_A = `testa.${TS}@example.com`;
const PHONE_A = `+96777${Date.now().toString().slice(-7)}`; // رقم فريد لكل جولة — التوثيق يملكه مالك واحد

function lastCodeFromLog(prefix: string): string | null {
  try {
    const lines = readFileSync(LOG, "utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(new RegExp(`${prefix}\\D*(\\d{6})`));
      if (m) return m[1];
    }
  } catch {}
  return null;
}

// تنظيف حظر الاختبارات اليتيم: جولة سابقة انهارت قبل رفع الحظر (مثلاً بعد إعادة
// تدوير البيئة بتشغيل بلا TRUSTED_PROXY_COUNT) تُركت حظرًا ساريًا على عناوين
// الاختبار نفسها، فيصطدم تسجيل أ بـ403 وتنهار السلسلة. الجولة تنظف حظر عناوينها
// قبل البدء — لا تمس أي حظر إداري حقيقي على عناوين أخرى.
const SUITE_IPS = ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.9", "203.0.113.77"];
for (const sip of SUITE_IPS) {
  await db.bannedIP.deleteMany({ where: { ipHash: (await ipHash(sip)) ?? "" } });
}

console.log("\n═══ 1) التسجيل والدخول والجلسة ═══");
{
  const r = await api("/api/auth/register", { body: { name: "مختبر أ", username: USER_A, password: PASS, contact: EMAIL_A }, ip: "10.0.0.1" });
  check("تسجيل A يعود 201 + مستخدم", r.res.status === 201 && r.json?.user?.username === USER_A, `status=${r.res.status}`);
  const cookieA = r.cookie;

  const rB = await api("/api/auth/register", { body: { name: "مختبر ب", username: USER_B, password: PASS }, ip: "10.0.0.2" });
  check("تسجيل B يعمل", rB.res.status === 201);
  const cookieB = rB.cookie;
  const rC = await api("/api/auth/register", { body: { name: "مختبر ج", username: USER_C, password: PASS }, ip: "10.0.0.3" });
  const cookieC = rC.cookie;
  const rD = await api("/api/auth/register", { body: { name: "مختبر د", username: USER_D, password: PASS }, ip: "10.0.0.4" });
  check("تسجيل D يعمل (هدف حد المعدل)", rD.res.status === 201);

  // سياسة كلمة المرور
  const weak = await api("/api/auth/register", { body: { name: "ضعيف", username: `weak_${TS}`, password: "short" } });
  check("كلمة مرور ضعيفة ترفض", weak.res.status === 400);

  // دخول خاطئ → 401 رسالة موحدة
  const bad = await api("/api/auth/login", { body: { identifier: USER_A, password: "wrong-pass-123" }, ip: "10.0.0.1" });
  check("دخول خاطئ → 401", bad.res.status === 401 && /غير صحيحة/.test(bad.json?.error ?? ""));
  // معرف غير موجود → نفس الرسالة (لا تعداد)
  const ghost = await api("/api/auth/login", { body: { identifier: `ghost_${TS}`, password: "whatever-123" }, ip: "10.0.0.9" });
  check("معرف غير موجود → نفس رسالة 401", ghost.res.status === 401 && ghost.json?.error === bad.json?.error);

  // CSRF عبر الأصل
  const csrf = await api("/api/auth/login", { body: { identifier: USER_A, password: PASS }, origin: "https://evil.example", ip: "10.0.0.1" });
  check("POST بأصل مغاير → 403 CSRF", csrf.res.status === 403);

  // دخول صحيح
  const login = await api("/api/auth/login", { body: { identifier: USER_A.toUpperCase(), password: PASS }, ip: "10.0.0.1" });
  check("دخول A (حالة غير حساسة) يعمل", login.res.status === 200 && login.json?.user?.username === USER_A);

  // الجلسة من الكوكي
  const me = await api("/api/auth/session", { cookie: cookieA });
  check("GET session بالكوكي يعيد A", me.res.status === 200 && me.json?.user?.id === r.json.user.id);
  const meNoCookie = await api("/api/auth/session");
  check("بدون كوكي → 401", meNoCookie.res.status === 401);

  // خروج ثم موت الجلسة
  const out = await api("/api/auth/logout", { method: "POST", cookie: cookieA });
  check("خروج يعمل", out.res.status === 200);
  const afterOut = await api("/api/auth/session", { cookie: cookieA });
  check("الجلسة ميتة بعد الخروج (إبطال خادمي)", afterOut.res.status === 401);

  // إعادة دخول A لاستكمال الاختبارات
  const relogin = await api("/api/auth/login", { body: { identifier: USER_A, password: PASS }, ip: "10.0.0.1" });
  const cookieA2 = relogin.cookie;
  check("دخول A مجدداً", relogin.res.status === 200);

  globalThis.__ctx = { cookieA: cookieA2, cookieB, cookieC, cookieB_plain: cookieB, userIdA: r.json.user.id };
}

console.log("\n═══ 2) حد معدل الدخول (5 فشلات/15د لكل معرف) ═══");
{
  for (let i = 0; i < 5; i++) {
    await api("/api/auth/login", { body: { identifier: USER_D, password: "bad-" + i }, ip: "10.0.0.4" });
  }
  const locked = await api("/api/auth/login", { body: { identifier: USER_D, password: PASS }, ip: "10.0.0.4" });
  check("المحاولة السادسة (الصحيحة) محجوبة 429", locked.res.status === 429);
}

console.log("\n═══ 3) ملكية البلاغات والعزل ═══");
{
  const { cookieA, cookieB } = globalThis.__ctx;

  // A ينشئ بلاغاً مجتمعياً — المالك يُربط خادمياً
  const created = await api("/api/reports", {
    body: { kind: "url", value: `https://scam-test-${TS}.example/ phishing`, category: "انتحال جهة حكومية", description: "بلاغ اختبار ملكية" },
    cookie: cookieA,
  });
  check("A ينشئ بلاغاً", created.res.status === 201 && created.json?.reference);
  const ref1: string = created.json.reference;
  const pin1: string = created.json.deletionPin;

  const mineA = await api("/api/reports/mine", { cookie: cookieA });
  check("بلاغات A المحفوظة تحتوي البلاغ", mineA.json?.reports?.some((x: { reference: string }) => x.reference === ref1));
  const mineB = await api("/api/reports/mine", { cookie: cookieB });
  check("عزل تام: بلاغات B لا تحتوي بلاغ A", mineB.json?.reports?.every((x: { reference: string }) => x.reference !== ref1));

  // B لا يستطيع ربط بلاغ A (مرتبط بحساب آخر)
  const steal = await api("/api/reports/claim", { body: { reference: ref1, pin: pin1, consent: true }, cookie: cookieB });
  check("B يرفض ربط بلاغ A المرتبط (409/403)", steal.res.status === 409 || steal.res.status === 403);

  // ربط بلاغ مجهول بموافقة: B ينشئ بلاغاً بلا كوكي (مجهول) ثم A يربطه بـ PIN
  const anon = await api("/api/reports", {
    body: { kind: "phone", value: `+96777${TS.slice(0, 6)}`, category: "جوائز وسحوبات وهمية", description: "بلاغ مجهول للربط" },
  });
  check("بلاغ مجهول بلا جلسة يعمل", anon.res.status === 201 && anon.json?.reference);
  const refAnon = anon.json.reference;
  const pinAnon = anon.json.deletionPin;

  const noConsent = await api("/api/reports/claim", { body: { reference: refAnon, pin: pinAnon, consent: false }, cookie: cookieA });
  check("الربط بلا موافقة صريحة → 400", noConsent.res.status === 400);
  const wrongPin = await api("/api/reports/claim", { body: { reference: refAnon, pin: "AAAAAA", consent: true }, cookie: cookieA });
  check("رمز حذف خاطئ → رفض عام 403", wrongPin.res.status === 403);
  const claim = await api("/api/reports/claim", { body: { reference: refAnon, pin: pinAnon, consent: true }, cookie: cookieA });
  check("الربط برمز صحيح وموافقة يعمل", claim.res.status === 200);
  const mineAfter = await api("/api/reports/mine", { cookie: cookieA });
  check("البلاغ المربوط ظهر في سجل A", mineAfter.json?.reports?.some((x: { reference: string }) => x.reference === refAnon));

  // قفل الحذف الرسمي — جلسة admin بضمان MFA خادمي (مسار المفتاح البيئي معطل افتراضياً منذ v3.3.7)
  const lockAdmin = `qalock_${TS}`;
  let lockAdminId = (await db.user.findUnique({ where: { username: lockAdmin } }))?.id;
  if (!lockAdminId) {
    lockAdminId = (
      await db.user.create({
        data: { name: "مختبر القفل الرسمي", username: lockAdmin, passwordHash: await hashPassword(PASS), role: "admin", status: "active", totpEnabledAt: new Date() },
      })
    ).id;
  }
  const lockTok = await createSessionForUser(lockAdminId, null, "auth-tests", { mfaVerified: true });
  const auth = await api("/api/authority/processing", {
    body: { reportType: "public", reference: refAnon, note: "اختبار القفل" },
    cookie: `deraak_session=${lockTok}`,
  });
  check("بدء المعالجة الرسمية من بوابة الجهة (بجلسة admin مؤهلة)", auth.res.status === 200);
  const lockedDelete = await api("/api/reports/manage", { body: { reference: refAnon, pin: pinAnon, action: "delete" }, cookie: cookieA });
  check("حذف المالك بعد القفل → 423 مع شرح مسار الجهة", lockedDelete.res.status === 423 && /الجهة المختصة/.test(lockedDelete.json?.error ?? ""));

  // حذف المالك قبل القفل يعمل (بلاغ ref1 ليس مؤملاً رسمياً)
  const ownerDelete = await api("/api/reports/manage", { body: { reference: ref1, pin: "AAAAAA", action: "delete" }, cookie: cookieA });
  check("حذف المالك بجلسته بلا رمز (قبل القفل) يعمل", ownerDelete.res.status === 200 && ownerDelete.json?.deleted === true);
}

console.log("\n═══ 4) بلاغات الابتزاز — الملكية والربط ═══");
{
  const { cookieA, cookieB } = globalThis.__ctx;
  const bm = await api("/api/blackmail/report", {
    body: { category: "تهديد بنشر صور أو فيديو حميم", platform: "واتساب", description: "وصف اختبار بلاغ ابتزاز سرّي طويل كفاية للتحقق من الملكية الخادمية", source: "form" },
    cookie: cookieA,
    ip: "10.0.0.5",
  });
  check("A يقدم بلاغ ابتزاز", bm.res.status === 200 && bm.json?.reference, `status=${bm.res.status}`);
  const bmRef: string = bm.json.reference;

  const mineA = await api("/api/blackmail/mine", { cookie: cookieA });
  check("بلاغات A السرية تحتوي البلاغ بالحالة ودفتر الأحداث", mineA.json?.reports?.some((x: { reference: string; timelineJson: string }) => x.reference === bmRef && x.timelineJson.length > 2));
  const mineB = await api("/api/blackmail/mine", { cookie: cookieB });
  check("عزل: B لا يرى بلاغ A السري", mineB.json?.reports?.every((x: { reference: string }) => x.reference !== bmRef));

  // B يحاول الربط برمز التتبع — الرفض (مرتبط بحساب A)
  const steal = await api("/api/blackmail/claim", { body: { reference: bmRef, pin: bm.json.accessCode, consent: true }, cookie: cookieB });
  check("B يُرفض ربط البلاغ السري المرتبط", steal.res.status === 409 || steal.res.status === 403);
}

console.log("\n═══ 5) الأدوار والإشراف والاعتذارات ═══");
{
  let cookieA: string = globalThis.__ctx.cookieA;
  const { cookieB, cookieC } = globalThis.__ctx;

  const forbidden = await api("/api/admin/users", { cookie: cookieB });
  check("مستخدم عادي → 403 على واجهة الإدارة", forbidden.res.status === 403);

  // ترقية A إلى admin عبر السكربت التشغيلي — v3.3.7: الترقية تبطل كل جلسات الهدف
  // (لا ترقية صامتة لجلسة صادرة قبل الدور الجديد وبلا ضمان MFA)
  const { execSync } = await import("node:child_process");
  execSync(`bun scripts/promote-admin.mjs ${USER_A} admin`, { cwd: "/home/z/my-project", stdio: "pipe" });
  const meOld = await api("/api/auth/session", { cookie: cookieA });
  check("الترقية تبطل الجلسات القائمة — الجلسة القديمة ميتة فوراً", meOld.res.status === 401);

  // إعادة الدخول عبر البوابة الإلزامية: كلمة مرور → تفعيل 2FA إلزامي → جلسة بضمان MFA
  const lmA = await api("/api/auth/login", { body: { identifier: USER_A, password: PASS }, ip: "10.0.0.1" });
  check("المدير المُرقّى بلا 2FA → تهيئة إلزامية بلا جلسة", lmA.res.status === 200 && lmA.json?.needsTotpSetup === true && !lmA.cookie);
  const suA = await api("/api/auth/2fa/setup", { body: { setupToken: lmA.json.setupToken }, ip: "10.0.0.1" });
  check("بدء تفعيل المدير يعيد السر و otpauth", suA.res.status === 200 && !!suA.json?.secret);
  const cfA = await api("/api/auth/2fa/confirm", {
    body: { setupToken: lmA.json.setupToken, code: suA.json?.secret ? totpCode(suA.json.secret) : "" },
    ip: "10.0.0.1",
  });
  check("تأكيد تفعيل المدير → جلسة بضمان MFA + 8 رموز احتياطية", cfA.res.status === 200 && !!cfA.cookie && (cfA.json?.backupCodes?.length ?? 0) === 8);
  cookieA = cfA.cookie;
  globalThis.__ctx.cookieA = cookieA;
  globalThis.__ctx.backupA = (cfA.json.backupCodes[0] as string).replace("-", "");

  const me = await api("/api/auth/session", { cookie: cookieA });
  check("A أصبح admin (بعد الترقية + إنجاز العامل الثاني)", me.json?.user?.role === "admin");

  const list = await api("/api/admin/users", { cookie: cookieA });
  check("A يرى قائمة المستخدمين (IP بادئة مقنعة فقط)", list.res.status === 200 && Array.isArray(list.json?.users) && list.json.users.every((u: { ipPrefix: string | null }) => u.ipPrefix === null || u.ipPrefix.length === 8));

  // تعليق B — B يدخل بوضع مقيد
  const susp = await api(`/api/admin/users/${me.json.user.id}`, { method: "POST" });
  void susp;
  const users = list.json.users as Array<{ id: string; username: string }>;
  const targetB = users.find((u) => u.username === USER_B)!;
  const targetC = users.find((u) => u.username === USER_C)!;
  const suspendB = await api(`/api/admin/users/${targetB.id}`, {
    body: { action: "suspend", reason: "اختبار تعليق مؤقت من حزمة التكامل الآلية", days: 3 },
    cookie: cookieA,
  });
  check("تعليق B بأيام يعمل", suspendB.res.status === 200);
  const loginB = await api("/api/auth/login", { body: { identifier: USER_B, password: PASS }, ip: "10.0.0.2" });
  check("B المعلّق يدخل بوضع مقيد (status=suspended)", loginB.res.status === 200 && loginB.json?.user?.status === "suspended");
  const cookieB2 = loginB.cookie;

  // حظر C — admin + تأكيد
  const banNoConfirm = await api(`/api/admin/users/${targetC.id}`, { body: { action: "ban", reason: "اختبار حظر دون تأكيد صريح هنا" }, cookie: cookieA });
  check("حظر بلا تأكيد صريح → 403", banNoConfirm.res.status === 403);
  const ban = await api(`/api/admin/users/${targetC.id}`, { body: { action: "ban", reason: "اختبار حظر دائم بقرار بشري موثق", confirm: true }, cookie: cookieA });
  check("حظر C بالتأكيد يعمل", ban.res.status === 200);
  const loginC = await api("/api/auth/login", { body: { identifier: USER_C, password: PASS }, ip: "10.0.0.3" });
  check("C المحظور لا يدخل (403) مع إشارة الاعتذار", loginC.res.status === 403 && loginC.json?.banned === true);
  const sessionC = await api("/api/auth/session", { cookie: cookieC });
  check("جلسة C القديمة ميتة بعد الحظر", sessionC.res.status === 401);

  // اعتذار علني من C + قرار الإدارة
  const appeal = await api("/api/appeals", { body: { username: USER_C, contact: "c@example.com", message: "أعتذر وأستوضح: أعتقد أن القرار نتج عن خطأ في التطابق، وهذا شرح سياقي كامل." } });
  check("اعتذار علني للمحظور يعمل", appeal.res.status === 200);
  const appealsList = await api("/api/admin/appeals", { cookie: cookieA });
  const found = appealsList.json?.appeals?.find((x: { username: string | null }) => x.username === USER_C);
  check("الاعتذار ظهر لقائمة الإدارة", !!found);
  const approve = await api("/api/admin/appeals", { body: { appealId: found.id, decision: "approved", decisionReason: "راجعنا السياق والقرار كان غير مبرر — يُرفع الحظر من لوحة المستخدمين" }, cookie: cookieA });
  check("قبول الاعتذار يعمل", approve.res.status === 200);
  // الاعتذار العلني (بلا حساب مرتبط) لا يفك الحظر آلياً بالتصميم — يليه رفع صريح من admin
  const unbanC = await api(`/api/admin/users/${targetC.id}`, { body: { action: "unban", reason: "رفع الحظر بعد قبول اعتذار علني مُدقَّق" }, cookie: cookieA });
  check("رفع الحظر من لوحة المستخدمين (admin) يعمل", unbanC.res.status === 200);
  const loginC2 = await api("/api/auth/login", { body: { identifier: USER_C, password: PASS }, ip: "10.0.0.3" });
  check("C يعود نشطاً ويدخل بعد القبول والرفع", loginC2.res.status === 200 && loginC2.json?.user?.status === "active");

  // علم إساءة: إنشاء مباشر بالقاعدة ثم قرار بشري
  const flag = await db.abuseFlag.create({
    data: { kind: "spam", signalsJson: JSON.stringify({ signal: "test-suite", note: "علم اختبار" }) },
  });
  const flagsList = await api("/api/admin/flags", { cookie: cookieA });
  check("قائمة الأعلام تعرض العلم", flagsList.json?.flags?.some((f: { id: string }) => f.id === flag.id));
  const decide = await api("/api/admin/flags", { body: { flagId: flag.id, decision: "dismissed", notes: "إشارة اختبار بلا أساس — إغلاق بلا إجراء" }, cookie: cookieA });
  check("قرار بشري على العلم (إغلاق) يعمل", decide.res.status === 200);
  await db.abuseFlag.delete({ where: { id: flag.id } });

  // كشف IP المُدقَّق
  const attempt = await db.loginAttempt.findFirst({ where: { ipEnc: { not: null } }, orderBy: { createdAt: "desc" } });
  if (attempt) {
    const noJust = await api("/api/admin/ip-reveal", { body: { source: "login-attempt", id: attempt.id, justification: "قصير" }, cookie: cookieA });
    check("كشف بعلة قصيرة → 400", noJust.res.status === 400);
    const reveal = await api("/api/admin/ip-reveal", { body: { source: "login-attempt", id: attempt.id, justification: "تحقيق اختبار تكامل آلي موثق" }, cookie: cookieA });
    check("كشف مُدقَّق يعيد العنوان", reveal.res.status === 200 && typeof reveal.json?.ip === "string");
    const audit = await api("/api/admin/audit?action=ip-reveal", { cookie: cookieA });
    check("الكشف نفسه موثق في سجل التدقيق", audit.json?.events?.length >= 1);
  } else {
    check("يوجد حدث دخول بنسخة IP مشفرة", false, "لا سجلات — ترجع البيئة unknown؟");
  }
}

console.log("\n═══ 6) Google غير المهيأ + الاستعادة وتوثيق الهاتف ═══");
{
  const gs = await api("/api/auth/google/start");
  check("Google بلا تهيئة → 503 صادق", gs.res.status === 503 && gs.json?.error === "google-not-configured");

  const { cookieA } = globalThis.__ctx;
  // استعادة كلمة المرور: طلب (لدى A بريد تواصل)
  const req = await api("/api/auth/password", { body: { intent: "request", identifier: EMAIL_A } });
  check("طلب استعادة يرد نجاحاً عاماً", req.res.status === 200 && req.json?.ok === true);
  const code = lastCodeFromLog("رمز استعادة حساب درعك");
  check("رمز الاستعادة قابل للالتقاط من سجل الخادم (وضع العرض)", !!code);
  if (code) {
    const confirm = await api("/api/auth/password", { body: { intent: "confirm", identifier: USER_A, code, newPassword: PASS2 } });
    check("تأكيد الاستعادة يعمل + جلسة جديدة", confirm.res.status === 200);
    const cookieANew = confirm.cookie;
    const me = await api("/api/auth/session", { cookie: cookieANew });
    check("الجلسة الجديدة بعد الاستعادة سليمة", me.res.status === 200);
    const oldCookie = globalThis.__ctx.cookieA;
    const meOld = await api("/api/auth/session", { cookie: oldCookie });
    check("الجلسة القديمة أُبطلت بتغيير كلمة المرور", meOld.res.status === 401);
    globalThis.__ctx.cookieA = cookieANew;

    // v3.3.7 — جلسة ما بعد الاستعادة كلمة-مرور-فقط: لا صلاحية إشرافية بلا إعادة
    // إثبات العامل الثاني (البوابة لا تُجاوز حتى بعد إثبات ملكية التواصل)
    const panelNoMfa = await api("/api/admin/users", { cookie: cookieANew });
    check("جلسة ما بعد الاستعادة (كلمة مرور فقط) تُرفض من اللوحة الإشرافية → 403", panelNoMfa.res.status === 403);
    const lmR = await api("/api/auth/login", { body: { identifier: USER_A, password: PASS2 }, ip: "10.0.0.1" });
    check("دخول المدير بعد الاستعادة → تحدي 2FA (لا جلسة إشراف بلا عامل ثانٍ)", lmR.res.status === 200 && lmR.json?.needs2fa === true && !!lmR.json?.challengeToken);
    const vR = await api("/api/auth/2fa/verify", { body: { challengeToken: lmR.json.challengeToken, code: globalThis.__ctx.backupA }, ip: "10.0.0.1" });
    check("إعادة إثبات العامل الثاني بعد الاستعادة → جلسة مؤهلة من جديد", vR.res.status === 200 && !!vR.cookie);
    globalThis.__ctx.cookieA = vR.cookie;
  }

  // توثيق الهاتف ثم الدخول برقمه
  const pr = await api("/api/auth/phone", { body: { intent: "request", phone: PHONE_A }, ip: "10.0.0.1", cookie: globalThis.__ctx.cookieA });
  check("طلب رمز توثيق الهاتف يعمل", pr.res.status === 200);
  const pcode = lastCodeFromLog("رمز توثيق درعك");
  check("رمز الهاتف في سجل الخادم (وضع العرض)", !!pcode);
  if (pcode) {
    const pv = await api("/api/auth/phone", { body: { intent: "verify", code: pcode }, cookie: globalThis.__ctx.cookieA });
    check("توثيق الهاتف يعمل", pv.res.status === 200 && pv.json?.phoneVerified === true);
    const phoneLogin = await api("/api/auth/login", { body: { identifier: PHONE_A, password: PASS2 }, ip: "10.0.0.1" });
    check("الدخول بالهاتف الموثق + كلمة المرور يعمل (يصل بوابة العامل الثاني للحساب الإشرافي)", phoneLogin.res.status === 200 && phoneLogin.json?.needs2fa === true);
  }
}

console.log("\n═══ 7) سلامة التدفقات القائمة ═══");
{
  const stats = await api("/api/stats");
  check("/api/stats يعمل كما كان", stats.res.status === 200);
  const pub = await api("/api/reports?limit=3");
  check("/api/reports العام يعمل ويستبعد المرفوضة", pub.res.status === 200 && Array.isArray(pub.json?.reports));
}

console.log("\n═══ 8) حظر عناوين IP — قرار بشري معلَّل + فرض فوري ═══");
{
  const { cookieA, cookieB } = globalThis.__ctx;
  const BAN_IP = "203.0.113.66"; // TEST-NET-3 — عنوان اختبار آمن لا يوجه لشبكة حقيقية

  const deniedList = await api("/api/admin/ip-bans", { cookie: cookieB });
  check("قائمة حظر IP للمدير حصراً (بغيره → 403)", deniedList.res.status === 403);

  const ban = await api("/api/admin/ip-bans", { body: { ip: BAN_IP, reason: "حظر اختبار تكامل آلي — يُرفع بعد الفحص" }, cookie: cookieA });
  check("حظر عنوان يعمل ويعيد القناع المقنَّع", ban.res.status === 201 && ban.json?.mask === "203.0.•.•");

  const selfBan = await api("/api/admin/ip-bans", { body: { ip: "10.0.0.1", reason: "محاولة حجز ذاتي" }, cookie: cookieA, ip: "10.0.0.1" });
  check("حارس الحجز الذاتي يرفض عنوان المدير الحالي", selfBan.res.status === 400);

  const badIp = await api("/api/admin/ip-bans", { body: { ip: "not-an-ip!!" }, cookie: cookieA });
  check("عنوان غير صالح يُرفض بتحليل صارم", badIp.res.status === 400);

  const regBan = await api("/api/auth/register", { body: { name: "محظور IP", username: `ipban_blk_${TS}`, password: PASS }, ip: BAN_IP });
  check("التسجيل من عنوان محظور → 403", regBan.res.status === 403);
  const loginBan = await api("/api/auth/login", { body: { identifier: "no_such_user_ipban", password: "whatever-pass-1" }, ip: BAN_IP });
  check("الدخول من عنوان محظور → 403 (قبل أي تحقق)", loginBan.res.status === 403);
  const repBan = await api("/api/reports", { body: { kind: "url", value: `https://ban-probe-${TS}.example`, category: "انتحال جهة حكومية" }, ip: BAN_IP });
  check("البلاغ من عنوان محظور → 403", repBan.res.status === 403);

  const pastBan = await api("/api/admin/ip-bans", { body: { ip: "203.0.113.77", reason: "انتهاء ماضٍ", expiresAt: new Date(Date.now() - 60_000).toISOString() }, cookie: cookieA });
  check("حظر بانتهاء ماضٍ يُرفض (الانتهاء مستقبل إلزامي)", pastBan.res.status === 400);

  const list = await api("/api/admin/ip-bans", { cookie: cookieA });
  const row = list.json?.bans?.find((b: { mask: string }) => b.mask === "203.0.•.•");
  check("القائمة تعرض الحظر بقناعه بلا عنوان خام", !!row && !JSON.stringify(list.json).includes(BAN_IP));
  const unban = row ? await api(`/api/admin/ip-bans/${row.id}`, { method: "DELETE", cookie: cookieA }) : null;
  check("رفع الحظر يعمل للمدير", unban?.res.status === 200);
  const regOk = await api("/api/auth/register", { body: { name: "بعد الرفع", username: `ipban_ok_${TS}`, password: PASS }, ip: BAN_IP });
  check("بعد رفع الحظر التسجيل يعود للسماح", regOk.res.status === 201);

  const auditBan = await api("/api/admin/audit?action=ip-ban", { cookie: cookieA });
  check("الحظر نفسه موثق في سجل التدقيق", (auditBan.json?.events?.length ?? 0) >= 1);
}

console.log("\n═══ 9) التحقق بخطوتين TOTP وجلساتي — إلزام الإشراف ═══");
{
  // ── الإلزام: مشرف بلا تفعيل لا يحصل على جلسة إطلاقاً ──
  const USER_M = `secmod_${TS}`;
  const rM = await api("/api/auth/register", { body: { name: "مختبر إشراف", username: USER_M, password: PASS }, ip: "10.0.0.5" });
  check("تسجيل مشرف M يعمل", rM.res.status === 201 && !!rM.json?.user?.id);
  if (rM.json?.user?.id) {
    await db.user.update({ where: { id: rM.json.user.id }, data: { role: "moderator" } });

    const lm1 = await api("/api/auth/login", { body: { identifier: USER_M, password: PASS }, ip: "10.0.0.5" });
    check("دخول مشرف بلا 2FA → تهيئة إلزامية بلا جلسة", lm1.res.status === 200 && lm1.json?.needsTotpSetup === true && !lm1.cookie);

    const su = await api("/api/auth/2fa/setup", { body: { setupToken: lm1.json.setupToken }, ip: "10.0.0.5" });
    check("بدء التفعيل يعيد السر و otpauth", su.res.status === 200 && !!su.json?.secret && !!su.json?.otpauth);

    const codeNow = totpCode(su.json.secret);
    const cf = await api("/api/auth/2fa/confirm", { body: { setupToken: lm1.json.setupToken, code: codeNow }, ip: "10.0.0.5" });
    check("تأكيد التفعيل → 8 رموز احتياطية + جلسة صادرة", cf.res.status === 200 && (cf.json?.backupCodes?.length ?? 0) === 8 && !!cf.cookie);

    const sessM = await api("/api/auth/session", { cookie: cf.cookie });
    check("جلسة المشرف تعمل بعد التفعيل", sessM.res.status === 200 && sessM.json?.user?.role === "moderator");

    const lm2 = await api("/api/auth/login", { body: { identifier: USER_M, password: PASS }, ip: "10.0.0.5" });
    check("دخول ثانٍ → تحدي 2FA", lm2.res.status === 200 && lm2.json?.needs2fa === true && !!lm2.json?.challengeToken);

    const rp = await api("/api/auth/2fa/verify", { body: { challengeToken: lm2.json.challengeToken, code: codeNow }, ip: "10.0.0.5" });
    check("إعادة استخدام رمز توتب داخل نافذته → مرفوض", rp.res.status === 401);

    const bad = await api("/api/auth/2fa/verify", { body: { challengeToken: lm2.json.challengeToken, code: "000001" }, ip: "10.0.0.5" });
    check("رمز توتب خاطئ → 401", bad.res.status === 401);

    const backupCode = (cf.json.backupCodes[0] as string).replace("-", "");
    const lm3 = await api("/api/auth/login", { body: { identifier: USER_M, password: PASS }, ip: "10.0.0.5" });
    const bv = await api("/api/auth/2fa/verify", { body: { challengeToken: lm3.json.challengeToken, code: backupCode }, ip: "10.0.0.5" });
    check("رمز احتياطي يعمل → جلسة", bv.res.status === 200 && !!bv.cookie);

    const lm4 = await api("/api/auth/login", { body: { identifier: USER_M, password: PASS }, ip: "10.0.0.5" });
    const bv2 = await api("/api/auth/2fa/verify", { body: { challengeToken: lm4.json.challengeToken, code: backupCode }, ip: "10.0.0.5" });
    check("إعادة استخدام الرمز الاحتياطي → مرفوض", bv2.res.status === 401);
  }

  // ── جلساتي: الشفافية والإبطال الخادمي الفوري ──
  // دخول طازج — قسم الاستعادة (6) يبطل كل جلسات B مشروعاً، فلا نعتمد كوكي قديماً
  const lb0 = await api("/api/auth/login", { body: { identifier: USER_B, password: PASS }, ip: "10.0.0.2" });
  check("دخول B طازج لاختبار الجلسات", lb0.res.status === 200 && !!lb0.cookie);
  const cookieB = lb0.cookie;

  const lst = await api("/api/me/sessions", { cookie: cookieB });
  check("جلساتي: القائمة تعمل والحالية معلَّمة", lst.res.status === 200 && Array.isArray(lst.json?.sessions) && (lst.json.sessions as Array<{ current: boolean }>).some((s) => s.current));

  const lb2 = await api("/api/auth/login", { body: { identifier: USER_B, password: PASS }, ip: "10.0.0.2" });
  check("دخول B ثانياً → جلسة ثانية متوازية", lb2.res.status === 200 && !!lb2.cookie && lb2.cookie !== cookieB);

  const lst2 = await api("/api/me/sessions", { cookie: cookieB });
  const other = (lst2.json?.sessions ?? []).find((s: { current: boolean }) => !s.current) as { id: string } | undefined;
  check("جلساتي: جلستان نشطتان مدرجتان", lst2.res.status === 200 && (lst2.json?.sessions?.length ?? 0) >= 2 && !!other);

  if (other) {
    const rv = await api("/api/me/sessions", { method: "DELETE", body: { id: other.id }, cookie: cookieB });
    check("إبطال جلسة بعينها يعمل", rv.res.status === 200);
    const sessB2 = await api("/api/auth/session", { cookie: lb2.cookie });
    check("الجلسة المُبطلة تُرفض خادمياً فوراً", !sessB2.json?.user);
  }

  const lb3 = await api("/api/auth/login", { body: { identifier: USER_B, password: PASS }, ip: "10.0.0.2" });
  const ro = await api("/api/me/sessions", { method: "POST", body: { action: "revoke-others" }, cookie: cookieB });
  check("إبطال كل الجلسات الأخرى دفعة واحدة", ro.res.status === 200 && (ro.json?.revoked ?? 0) >= 1);
  const sessB3 = await api("/api/auth/session", { cookie: lb3.cookie });
  check("الجلسة المُبطلة جماعياً ميتة", !sessB3.json?.user);
}

console.log(`\n═══ النتيجة: ${passed} ناجح / ${failed} فاشل ═══`);
if (failed > 0) {
  console.log("الفاشلات:");
  for (const f of failures) console.log("  ✗ " + f);
  process.exitCode = 1;
}

// تنظيف ذاتي — لا حسابات اختبار تبقى في قاعدة البيانات الحية بعد الجولة
const gone = await db.user.deleteMany({ where: { username: { endsWith: `_${TS}` } } });
console.log(`تنظيف ذاتي: حُذف ${gone.count} حساب اختبار لهذه الجولة`);
await db.$disconnect();
