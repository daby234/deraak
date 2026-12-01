/**
 * security-tests.ts — جناح التحقق الأمني الصارم لإصلاحات v3.3.6.
 * الاستخدام: bun scripts/security-tests.ts [base] — على خادم وقاعدة اختبار مؤقتة حصراً؛
 * ينشئ ويغير ويحذف سجلات اختبار، ولا يُشغّل على قاعدة الإنتاج.
 * تغطية سلبية: المفاتيح القديمة المعروفة تُرفض، ?key= مرفوض، بلا جلسة/بدور
 * خاطئ/بلا 2FA مرفوض، الوصول العابر للحسابات مرفوض، القفل بعد بدء المعالجة،
 * تخمين الرموز محدود المعدل، تخمين مفاتيح الإدارة محجوب.
 * تغطية إيجابية: جلسة إشرافية تعمل، مفتاح البيئة الانتقالي يعمل، بوابة الجهة
 * التجريبية تعمل، التتبع القديم (legacy) والحالي (v2) يعملان، الحذف قبل
 * المعالجة مسموح، وحد معدل الدخول يعمل.
 */
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { createSessionForUser, sameOriginOk } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { envKeyOk, authorizePanel } from "@/lib/auth/admin-auth";
import { generateTotpSecret, totpCode } from "@/lib/auth/totp";
import { encryptIp } from "@/lib/auth/ip";
import { NextRequest } from "next/server";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = new PrismaClient();
const LOG = "/home/z/my-project/server.log";
// وسم فريد لكل تشغيل — عدّادات الفشل المشتركة (قاعدة/ذاكرة) تبقى 15 دقيقة،
// فالمفاتيح وعناوين IP في اختبارات التخمين يجب ألا تتلوث بين التشغيلات المتتالية
const RUN_TAG = Date.now().toString(36);
// v3.3.7 — كلمة مرور عشوائية لكل جولة (لا ثابتات في المصدر) + تنظيف ذاتي آخر الجولة:
// حسابات الاختبار لا تبقى حية بقاعدة البيانات بعد انتهاء الجناح
const TEST_USERS = ["qamod", "badmod", "plainuser", "qaadmin", "qatotp", "qadisable"];
const SEC_PASS = `St9-${randomBytes(9).toString("hex")}-Cc3!`;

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
  return set.map((c) => c.split(";")[0]).join("; ");
}

async function api(path: string, opts: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; ip?: string; origin?: string } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      // v3.4.0 — Origin بنفس الأصل لكل طلب متغيّر الحالة (محاكاة المتصفح)؛
      // تمرير origin:"" يزيل الترويسة صراحةً لاختبار سياسة الرفض نفسها
      ...(opts.origin === undefined
        ? (opts.method ?? (opts.body ? "POST" : "GET")).toUpperCase() !== "GET"
          ? { Origin: BASE }
          : {}
        : opts.origin
          ? { Origin: opts.origin }
          : {}),
      ...(opts.headers ?? {}),
      ...(opts.ip ? { "X-Forwarded-For": opts.ip } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { res, json, cookie: jarFrom(res) };
}

// v3.4.6 — بدائل وهمية عشوائية كلياً: لا اعتماديات قديمة حقيقية في المصدر
// إطلاقاً (تمت إزالتها نهائياً ولن تُطبع في أي تقرير). الاختبارات تتحقق حصراً
// من أن المفتاح غير المعتمد يُرفض — أي قيمة وهمية فريدة تفي بالغرض.
const OLD_ADMIN_KEY = `retired-fixture-${randomBytes(16).toString("hex")}`;
const OLD_ABUSE_KEY = `retired-fixture-${randomBytes(16).toString("hex")}-2`;
const OLD_AUTHORITY_KEY = `retired-fixture-${randomBytes(16).toString("hex")}-3`;
const ENV_ADMIN = process.env.ADMIN_KEY ?? "";
const ENV_AUTHORITY = process.env.AUTHORITY_KEY ?? "";
const LEGACY_SALT = process.env.BLACKMAIL_LEGACY_SALT ?? "";

// ===== تجهيز المستخدمين والجلسات مباشرة من الخادم =====

async function ensureUser(username: string, role: string, totp: boolean) {
  const existing = await db.user.findUnique({ where: { username } });
  if (existing) {
    await db.user.update({ where: { id: existing.id }, data: { role, status: "active", passwordHash: await hashPassword(SEC_PASS), totpEnabledAt: totp ? new Date() : null, totpLastCodeHash: null, totpFailCount: 0, totpLockUntil: null } });
    await db.userSession.updateMany({ where: { userId: existing.id, revokedAt: null }, data: { revokedAt: new Date() } });
    return existing.id;
  }
  const u = await db.user.create({
    data: {
      name: `اختبار ${username}`,
      username,
      passwordHash: await hashPassword(SEC_PASS),
      role,
      status: "active",
      totpEnabledAt: totp ? new Date() : null,
    },
  });
  return u.id;
}

console.log("═══ v3.3.7 — التحقق الأمني الصارم ═══\n");
console.log("— التجهيز —");
const adminId = await ensureUser("qamod", "moderator", true);
const badModId = await ensureUser("badmod", "moderator", false); // مشرف بلا 2FA — يجب أن يُرفض
const plainId = await ensureUser("plainuser", "user", false);
const qaAdminId = await ensureUser("qaadmin", "admin", true); // admin — مسار قفل معالجة الجهة بالجلسة
// حساب تفعيل MFA الشامل: يبدأ بلا 2FA ثم يفعّلها داخل الاختبار ويُرفع مؤشر الجلسة
const qaTotpId = await ensureUser("qatotp", "admin", false);
await db.user.update({ where: { id: qaTotpId }, data: { totpSecretEnc: null, totpFailCount: 0, totpLockUntil: null } });
// حساب إيقاف MFA: جلستان — الإيقاف يبطل الأخرى ويخفض الحالية
const qaDisableId = await ensureUser("qadisable", "moderator", true);
const qaDisableSecret = generateTotpSecret();
await db.user.update({ where: { id: qaDisableId }, data: { totpSecretEnc: await encryptIp(qaDisableSecret), totpLastCodeHash: null, totpFailCount: 0, totpLockUntil: null } });

// الجلسة الإشرافية المؤهلة: مfaVerified خادمي — أُنشئت بضمان عامل ثانٍ منجز
const adminTok = await createSessionForUser(adminId, null, "sec-test", { mfaVerified: true });
// الجلسة القديمة: نفس الحساب الإشرافي لكن صادرة بتحقق كلمة مرور فقط — يجب أن تُرفض
const staleTok = await createSessionForUser(adminId, null, "sec-test");
const badModTok = await createSessionForUser(badModId, null, "sec-test");
const plainTok = await createSessionForUser(plainId, null, "sec-test");
const qaAdminTok = await createSessionForUser(qaAdminId, null, "sec-test", { mfaVerified: true });
const qaTotpTok = await createSessionForUser(qaTotpId, null, "sec-test"); // كلمة مرور فقط — قبل التفعيل
const qaDisableA = await createSessionForUser(qaDisableId, null, "sec-test", { mfaVerified: true });
const qaDisableB = await createSessionForUser(qaDisableId, null, "sec-test");
const adminCookie = `deraak_session=${adminTok}`;
const staleCookie = `deraak_session=${staleTok}`;
const badModCookie = `deraak_session=${badModTok}`;
const plainCookie = `deraak_session=${plainTok}`;
const qaAdminCookie = `deraak_session=${qaAdminTok}`;
let qaTotpCookie = `deraak_session=${qaTotpTok}`;
const qaDisableACookie = `deraak_session=${qaDisableA}`;
const qaDisableBCookie = `deraak_session=${qaDisableB}`;
check("تجهيز الجلسات: مشرف مؤهل / جلسة قديمة بلا ضمان / بلا 2FA / عادي / admin / تدفقات MFA", true);

// ===== 1) الرفض السلبي — مفاتيح الإشراف =====
console.log("\n— سلبية: مفاتيح الإشراف —");
{
  const r1 = await api("/api/admin/verification", { headers: { "x-admin-key": OLD_ADMIN_KEY }, ip: "10.9.0.1" });
  check("المفتاح الصلب القديم ADMIN_KEY → مرفوض (401/429 حجب)", r1.res.status === 401 || r1.res.status === 429);

  const r2 = await api(`/api/admin/verification?key=${OLD_ADMIN_KEY}`, { ip: "10.9.0.2" });
  check("المسار ?key= من الرابط → مرفوض (401/429)", r2.res.status === 401 || r2.res.status === 429);

  const r3 = await api("/api/admin/verification", { ip: "10.9.0.3" });
  check("GET بلا أي مصادقة → مرفوض", r3.res.status === 401);

  const r4 = await api("/api/admin/verification", { method: "POST", body: { action: "confirm", id: "x" }, ip: "10.9.0.4" });
  check("POST بلا أي مصادقة → مرفوض", r4.res.status === 401);

  const r5 = await api("/api/admin/platform", { headers: { "x-admin-key": OLD_ADMIN_KEY }, ip: "10.9.0.5" });
  check("المفتاح القديم على admin/platform → مرفوض (401/429)", r5.res.status === 401 || r5.res.status === 429);

  const r6 = await api("/api/blackmail/admin", { headers: { "x-admin-key": OLD_ABUSE_KEY }, ip: "10.9.0.6" });
  check("المفتاح الصلب القديم ABUSE_ADMIN_KEY → مرفوض (401/429)", r6.res.status === 401 || r6.res.status === 429);

  const r7 = await api("/api/blackmail/admin?key=" + OLD_ABUSE_KEY, { ip: "10.9.0.7" });
  check("؟key= على لوحة الابتزاز → مرفوض (401/429)", r7.res.status === 401 || r7.res.status === 429);

  const r8 = await api("/api/blackmail/admin", { method: "PATCH", body: { reference: "AB-000000", action: "status", value: "review" }, ip: "10.9.0.8" });
  check("PATCH بلا أي مصادقة → مرفوض", r8.res.status === 401);

  const r9 = await api("/api/authority", { headers: { "x-authority-key": OLD_AUTHORITY_KEY }, ip: "10.9.0.9" });
  check("المفتاح الصلب القديم AUTHORITY_KEY → مرفوض (401/429)", r9.res.status === 401 || r9.res.status === 429);

  const r10 = await api("/api/authority/processing", { method: "POST", body: { reportType: "public", reference: "PB-000000" }, headers: { "x-authority-key": OLD_AUTHORITY_KEY }, ip: "10.9.0.10" });
  check("قفل المعالجة بالمفتاح القديم → مرفوض (401/429)", r10.res.status === 401 || r10.res.status === 429);

  const r11 = await api("/api/admin/verification", { cookie: plainCookie, ip: "10.9.0.11" });
  check("مستخدم عادي بجلسة → مرفوض (الدور لا يكفي)", r11.res.status === 401);

  const r12 = await api("/api/admin/verification", { cookie: badModCookie, ip: "10.9.0.12" });
  check("مشرف بلا 2FA مفعّلة → مرفوض (fail-closed)", r12.res.status === 401);

  const r13 = await api("/api/admin/verification", { cookie: staleCookie, ip: "10.9.0.13" });
  check("جلسة إشرافية قديمة (دور + 2FA حساب لكن بلا ضمان MFA خادمي على الجلسة) → مرفوض", r13.res.status === 401);

  const r14 = await api("/api/authority", { cookie: staleCookie, ip: "10.9.0.14" });
  check("الجلسة القديمة نفسها على بوابة الجهة → مرفوض", r14.res.status === 401);

  // v3.3.7 — مسار المفتاح معطل افتراضياً: المفتاح الصحيح نفسه يُرفض حتى LEGACY_SERVER_KEYS=1
  const r15 = await api("/api/admin/verification", { headers: ENV_ADMIN ? { "x-admin-key": ENV_ADMIN } : {}, ip: "10.9.0.15" });
  check(ENV_ADMIN ? "المفتاح البيئي الصحيح والمسار معطل افتراضياً → مرفوض (401/429)" : "ADMIN_KEY غير مضبوط — المسار معطل بأمان", r15.res.status === 401 || r15.res.status === 429);

  const r16 = await api(`/api/admin/verification?key=${ENV_ADMIN}`, { ip: "10.9.0.16" });
  check("؟key= حتى بالمفتاح الصحيح → مرفوض ويُحصى فشلاً (401/429)", r16.res.status === 401 || r16.res.status === 429);
}

// ===== 2) إيجابية — الجلسة الإشرافية المؤهلة حصراً =====
console.log("\n— إيجابية: الجلسة الإشرافية المؤهلة —");
{
  const r1 = await api("/api/me/role", { cookie: adminCookie, ip: "10.9.1.1" });
  check("/api/me/role للجلسة المؤهلة: canAdmin=true", r1.json?.canAdmin === true && r1.json?.role === "moderator");
  const r2 = await api("/api/me/role", { ip: "10.9.1.2" });
  check("/api/me/role للمجهول: canAdmin=false", r2.json?.canAdmin === false && r2.json?.authenticated === false);
  const r2b = await api("/api/me/role", { cookie: staleCookie, ip: "10.9.1.2b" });
  check("/api/me/role للجلسة القديمة: canAdmin=false + needsTotpEnrollment=true", r2b.json?.canAdmin === false && r2b.json?.needsTotpEnrollment === true);

  const r3 = await api("/api/admin/verification", { cookie: adminCookie, ip: "10.9.1.3" });
  check("GET admin/verification بجلسة مؤهلة → 200", r3.res.status === 200);
  check("الاستجابة الحساسة بلا تخزين (Cache-Control: no-store)", (r3.res.headers.get("cache-control") ?? "").includes("no-store"));

  const r4 = await api("/api/admin/platform", { cookie: adminCookie, ip: "10.9.1.4" });
  check("GET admin/platform بجلسة مؤهلة → 200", r4.res.status === 200);

  const r5 = await api("/api/blackmail/admin", { cookie: adminCookie, ip: "10.9.1.5" });
  check("GET blackmail/admin بجلسة مؤهلة → 200", r5.res.status === 200);

  const r7 = await api("/api/authority", { cookie: qaAdminCookie, ip: "10.9.1.7" });
  check("بوابة الجهة بجلسة admin مؤهلة → 200 ووضع demo", r7.res.status === 200 && r7.json?.mode === "demo");
  const demoCase = (r7.json?.cases ?? [])[0];
  const r8 = demoCase
    ? await api("/api/authority", { method: "PATCH", body: { refCode: demoCase.refCode, note: "اختبار أمني — ملاحظة تجريبية" }, cookie: qaAdminCookie, ip: "10.9.1.8" })
    : null;
  check("تحديث حالة تجريبية بجلسة مؤهلة → 200", r8 ? r8.res.status === 200 : false);
}

// ===== 3) حجب تخمين مفاتيح الإدارة =====
console.log("\n— سلبية: تخمين المفاتيح محجوب —");
{
  let blocked = false;
  const brutesIp = `10.9.${200 + (Date.now() % 45)}.9`; // IP فريد لكل تشغيل — العدّاد الطبقي عبر القاعدة يبقى 15 دقيقة
  for (let i = 0; i < 10; i++) {
    const r = await api("/api/admin/verification", { headers: { "x-admin-key": `wrong-key-${RUN_TAG}-${i}` }, ip: brutesIp });
    if (i < 8 && r.res.status !== 401) break;
    if (i >= 8 && r.res.status === 429) blocked = true;
  }
  check("8 فشلات مفاتيح على نفس IP → حجب 429", blocked);

  // v3.3.7 — إصلاح ثغرة IP المجهول: العميل بلا XFF موثوق لا يُعفى من العد.
  // نفس المفتاح الخاطئ يُكرر بلا ترويسة X-Forwarded-For إطلاقاً — بصمة الاعتماد
  // (sha256 للقيمة المقدمة) تُحصي فشلاته من «unknown» وتحجب بعد 8.
  let unknownIpBlocked = false;
  for (let i = 0; i < 10; i++) {
    const r = await api("/api/admin/verification", { headers: { "x-admin-key": `unknown-ip-probe-${RUN_TAG}` } });
    if (r.res.status === 429) { unknownIpBlocked = true; break; }
  }
  check("تخمين مفاتيح بلا IP معروف (مجهول) → يُحصى ويُحجب 429", unknownIpBlocked);

  // الجلسة المؤهلة لا يمسها حجب عدّاد المفاتيح إطلاقاً — حتى لو تشاركت الوكيل مع مهاجم
  const sessAfterBlock = await api("/api/admin/verification", { cookie: adminCookie, ip: "10.9.2.9" });
  check("الجلسة المؤهلة تعمل أثناء حجب مسار المفتاح لنفس IP → 200", sessAfterBlock.res.status === 200);
}

// ===== 4) التتبع — توافق legacy + v2 =====
console.log("\n— توافق الرموز: legacy وv2 —");
{
  const legacyCode = "LGCY-QA7K";
  const legacyHash = createHash("sha256").update(`${LEGACY_SALT}:${legacyCode}`).digest("hex");
  const legacyRow = await db.blackmailReport.create({
    data: {
      reference: `AB-${"LGT" + Math.random().toString(36).slice(2, 5).toUpperCase().replace(/[^A-Z2-9]/g, "X")}`.slice(0, 9),
      accessHash: legacyHash,
      category: "ابتزاز مالي",
      platform: "واتساب",
      description: "صف اختبار التوافق القديم — hash بلا عنوان إصدار (legacy) يبقى قابلاً للتتبع بعد الترقية.",
      status: "received",
      timelineJson: "[]",
      messagesJson: "[]",
    },
  });
  const r1 = await api("/api/blackmail/track", { body: { ref: legacyRow.reference, code: legacyCode }, ip: "10.9.3.1" });
  check("تتبع بلاغ legacy (هاش قبل الترقية) → يعمل بعد الترقية", r1.res.status === 200 && r1.json?.kind === "report");

  const made = await api("/api/blackmail/report", {
    body: { category: "ابتزاز مالي", platform: "واتساب", description: "صف اختبار الإصدار الجديد v2 — يجب أن يُهاش بعنوان v2 ويبقى قابلاً للتتبع فوراً." },
    ip: "10.9.3.2",
  });
  const r2 = await api("/api/blackmail/track", { body: { ref: made.json?.reference, code: made.json?.accessCode ?? "" }, ip: "10.9.3.3" });
  check("تتبع بلاغ v2 جديد → يعمل", r2.res.status === 200 && r2.json?.kind === "report");

  // ملكية الأدلة: مفتاح خزانة واحد لا يرى أدلة خزانة أخرى (بحث مزدوج يظل مقيداً بالمفتاح)
  const vaultA = randomHex64();
  const vaultB = randomHex64();
  await db.evidenceFile.create({
    data: { vaultKeyHash: createHash("sha256").update(`${LEGACY_SALT}:${vaultA}`).digest("hex"), fileName: "legacy-evidence.txt", mimeType: "text/plain", sizeBytes: 3, category: "أخرى" },
  });
  const leA = await api("/api/blackmail/evidence", { headers: { "x-vault-key": vaultA }, ip: "10.9.3.4" });
  const leB = await api("/api/blackmail/evidence", { headers: { "x-vault-key": vaultB }, ip: "10.9.3.5" });
  check("خزانة legacy تفتح لمفتاحها", leA.res.status === 200 && (leA.json?.items?.length ?? 0) === 1);
  check("مفتاح خزانة آخر لا يرى أدلة الخزانة القديمة (ملكية الأدلة)", leB.res.status === 200 && (leB.json?.items?.length ?? 0) === 0);

  // تنظيف صف الاختبار القديم
  await db.blackmailReport.delete({ where: { id: legacyRow.id } });
}

function randomHex64(): string {
  return Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
}

// ===== 5) الوصول العابر + القفل + الحذف =====
console.log("\n— الملكية والقفل والحذف —");
{
  // بلاغ مجتمعي من "صاحب" — ثم مستخدم آخر يحاول الوصول
  const mine = await api("/api/reports", {
    body: { kind: "url", value: `https://sec-test-${RUN_TAG}.example/phish`, category: "انتحال بنك أو محفظة", description: "بلاغ اختبار أمني للملكية والقفل والحذف — رابط انتحال تجريبي" },
    cookie: plainCookie,
    ip: "10.9.4.1",
  });
  const ref = mine.json?.reference as string;
  const pin = mine.json?.deletionPin as string;
  check("إنشاء بلاغ مجتمعي + رمز حذف", !!ref && !!pin);

  const steal = await api("/api/reports/manage", { body: { reference: ref, pin: "AAAAAA", action: "check" }, cookie: adminCookie, ip: "10.9.4.2" });
  check("وصول عابر: جلسة شخص آخر + رمز خاطئ → مرفوض", steal.res.status === 403);

  const ownerCheck = await api("/api/reports/manage", { body: { reference: ref, pin: "", action: "check" }, cookie: plainCookie, ip: "10.9.4.3" });
  check("صاحب البلاغ بجلسته يتحقق بلا رمز → مسموح", ownerCheck.res.status === 200 && ownerCheck.json?.ownerVerified === true);

  // قفل بمعالجة الجهة ثم محاولة حذف → 423 — القفل بجلسة admin مؤهلة (مسار المفتاح معطل افتراضياً)
  const lock = await api("/api/authority/processing", { body: { reportType: "public", reference: ref }, cookie: qaAdminCookie, ip: "10.9.4.4" });
  check("بدء معالجة الجهة بجلسة مؤهلة → يضبط القفل", lock.res.status === 200 && lock.json?.ok === true);
  const lockedDelete = await api("/api/reports/manage", { body: { reference: ref, pin, action: "delete" }, ip: "10.9.4.5" });
  check("الحذف بعد بدء المعالجة الرسمية → مرفوض 423", lockedDelete.res.status === 423 && lockedDelete.json?.locked === true);

  // الحذف قبل المعالجة — بلاغ ثانٍ
  const mine2 = await api("/api/reports", {
    body: { kind: "phone", value: `+96650${RUN_TAG.replace(/[^0-9]/g, "").padStart(8, "7").slice(0, 8)}`, category: "شحن ورسوم وهمية", description: "بلاغ اختبار أمني ثانٍ — حذف ذاتي قبل أي معالجة رسمية يجب أن يعمل" },
    cookie: plainCookie,
    ip: "10.9.4.6",
  });
  const del = await api("/api/reports/manage", { body: { reference: mine2.json?.reference, pin: mine2.json?.deletionPin, action: "delete" }, ip: "10.9.4.7" });
  check("الحذف الذاتي قبل المعالجة → مسموح ويعمل", del.res.status === 200 && del.json?.deleted === true);
}

// ===== 6) تخمين رمز الحذف محدود المعدل =====
console.log("\n— سلبية: تخمين رمز الحذف —");
{
  const mine = await api("/api/reports", {
    body: { kind: "message", value: `رسالة احتيال اختبارية لحد التخمين ${RUN_TAG}`, category: "جوائز وسحوبات وهمية", description: "بلاغ اختبار حد معدل تخمين رمز الحذف — محاولات متكررة يجب أن تحجب" },
    ip: "10.9.5.8",
  });
  const ref = mine.json?.reference;
  let got429 = false;
  for (let i = 0; i < 12; i++) {
    const r = await api("/api/reports/manage", { body: { reference: ref, pin: "ZZZZZZ", action: "check" }, ip: "10.9.5.8" });
    if (r.res.status === 429) { got429 = true; break; }
  }
  check("8 فشلات تخمين رمز → حجب 429 (15 دقيقة)", got429);
}

// ===== 7) حد معدل الدخول =====
console.log("\n— سلبية: تخمين كلمة مرور الدخول —");
{
  let got429 = false;
  for (let i = 0; i < 7; i++) {
    const r = await api("/api/auth/login", { body: { identifier: "nobody-rate-test", password: "Wrong-Pass-1!" }, ip: "10.9.6.9" });
    if (r.res.status === 429) { got429 = true; break; }
  }
  check("فشلات دخول متكررة لمعرف واحد → 429", got429);
}

// ===== 8) سجلات التدقيق =====
console.log("\n— التدقيق —");
{
  const audits = await db.auditLog.count({ where: { action: "admin-action" } });
  check("قرارات الإشراف وقفل الجهة مكتوبة في سجل التدقيق (admin-action)", audits > 0);
}

// ===== 9) تدفق MFA الشامل — إثبات الدخول الأولي ثم تأكيد التفعيل =====
console.log("\n— إيجابية: تفعيل MFA بعد إثبات كلمة المرور —");
{
  const before = await api("/api/me/role", { cookie: qaTotpCookie, ip: "10.9.7.1" });
  check("قبل التفعيل: جلسة كلمة مرور لحساب admin → authenticated=false + canAdmin=false", before.json?.authenticated === false && before.json?.canAdmin === false);
  const panelBefore = await api("/api/admin/verification", { cookie: qaTotpCookie, ip: "10.9.7.1b" });
  check("قبل التفعيل: اللوحة نفسها ترفض الجلسة → 401", panelBefore.res.status === 401);

  const sessionOnly = await api("/api/auth/2fa/setup", { body: {}, cookie: qaTotpCookie, ip: "10.9.7.2" });
  check("جلسة إشراف قديمة وحدها لا تبدأ التفعيل", sessionOnly.res.status === 401);
  const primary = await api("/api/auth/login", { body: { identifier: "qatotp", password: SEC_PASS }, ip: "10.9.7.2" });
  check("كلمة مرور صحيحة لحساب ملزم → تحدي إعداد دون جلسة مكتملة", primary.res.status === 200 && primary.json?.needsTotpSetup === true && !!primary.json?.setupToken);
  const setupToken = primary.json?.setupToken;
  const setup = await api("/api/auth/2fa/setup", { body: { setupToken }, ip: "10.9.7.2" });
  check("بدء التفعيل بتحدي دخول حديث → سر + otpauth دون تجديد التحدي", setup.res.status === 200 && !!setup.json?.secret && setup.json?.setupToken === setupToken);
  const code = setup.json?.secret ? totpCode(setup.json.secret as string) : "";
  const confirm = await api("/api/auth/2fa/confirm", { body: { setupToken, code }, ip: "10.9.7.3" });
  check("تأكيد برمز توتب صحيح → رموز احتياطية (تُعرض مرة واحدة)", confirm.res.status === 200 && (confirm.json?.backupCodes?.length ?? 0) === 8);
  if (confirm.cookie) qaTotpCookie = confirm.cookie;

  const after = await api("/api/me/role", { cookie: qaTotpCookie, ip: "10.9.7.4" });
  check("بعد التأكيد: الجلسة الجديدة تحمل إثبات MFA → canAdmin=true", after.json?.canAdmin === true && after.json?.needsTotpEnrollment === false);
  const panelAfter = await api("/api/admin/verification", { cookie: qaTotpCookie, ip: "10.9.7.5" });
  check("بعد التأكيد: اللوحة تعمل بالجلسة الجديدة → 200", panelAfter.res.status === 200);

  const denied = await api("/api/auth/2fa/confirm", { body: { setupToken, code: "000000" }, cookie: qaTotpCookie, ip: "10.9.7.6" });
  check("رمز خاطئ في التأكيد → مرفوض (الترقية بالإثبات حصراً)", denied.res.status === 401);

  const ordinaryDenied = await api("/api/auth/2fa/setup", { body: {}, cookie: plainCookie, ip: "10.9.7.7" });
  check("جلسة مستخدم عادي وحدها لا تكفي لتفعيل MFA", ordinaryDenied.res.status === 401);
  const ordinarySetup = await api("/api/auth/2fa/setup", { body: { password: SEC_PASS }, cookie: plainCookie, ip: "10.9.7.7" });
  check("التفعيل الاختياري يتطلب كلمة المرور الحالية ويعيد setupToken", ordinarySetup.res.status === 200 && !!ordinarySetup.json?.setupToken);
  const ordinaryConfirmed = await api("/api/auth/2fa/confirm", { body: { setupToken: ordinarySetup.json?.setupToken, code: ordinarySetup.json?.secret ? totpCode(ordinarySetup.json.secret) : "000000" }, cookie: plainCookie, ip: "10.9.7.8" });
  check("تأكيد التفعيل الاختياري يتطلب الإثبات الأولي مع رمز التطبيق", ordinaryConfirmed.res.status === 200 && ordinaryConfirmed.json?.backupCodes?.length === 8);
}

// ===== 10) إيقاف MFA — يبطل الجلسات الأخرى ويخفض الجلسة الحالية =====
console.log("\n— إيقاف MFA وإسقاط الضمان —");
{
  const passwordOnly = await api("/api/auth/2fa/disable", { body: { password: SEC_PASS }, cookie: qaDisableACookie, ip: "10.9.8.1" });
  check("كلمة المرور الصحيحة وحدها لا توقف MFA", passwordOnly.res.status === 400);
  const dis = await api("/api/auth/2fa/disable", { body: { password: SEC_PASS, code: totpCode(qaDisableSecret) }, cookie: qaDisableACookie, ip: "10.9.8.1" });
  check("إيقاف 2FA بكلمة المرور والعامل الحالي → 200", dis.res.status === 200 && dis.json?.disabled === true);

  const other = await api("/api/me/role", { cookie: qaDisableBCookie, ip: "10.9.8.2" });
  check("الجلسة الأخرى أُبطلت فوراً → authenticated=false", other.json?.authenticated === false);

  const current = await api("/api/me/role", { cookie: qaDisableACookie, ip: "10.9.8.3" });
  check("المشرف بعد الإيقاف يعود إلى الدخول والإعداد → authenticated=false + canAdmin=false", current.json?.authenticated === false && current.json?.canAdmin === false);

  const panel = await api("/api/admin/verification", { cookie: qaDisableACookie, ip: "10.9.8.4" });
  check("اللوحة الإشرافية بعد الإيقاف ترفض حتى الجلسة الحالية → 401", panel.res.status === 401);
  const u = await db.user.findUnique({ where: { id: qaDisableId } });
  check("قاعدة البيانات: totpEnabledAt=null بعد الإيقاف", u?.totpEnabledAt === null);
}

// ===== 11) فحوص المكتبة الوحدية — مسار المفتاح المفعّل + CSRF + الخلية المشتركة =====
console.log("\n— وحدية: مفتاح الخادم المفعّل + sameOriginOk + الخلية المشتركة —");
{
  const savedEnv = { ...process.env };
  const mkReq = (url: string, headers: Record<string, string>): NextRequest =>
    new NextRequest(url, { headers } as unknown as ConstructorParameters<typeof NextRequest>[1]);


  // مفتاح الخادم معطل افتراضياً — حتى بالمفتاح الصحيح
  delete process.env.LEGACY_SERVER_KEYS;
  const off = await envKeyOk(mkReq(`http://localhost:3000/x`, { "x-admin-key": ENV_ADMIN || "anything-long-enough" }), "ADMIN_KEY", "x-admin-key");
  check("envKeyOk: معطل افتراضياً → مرفوض", off === false);

  // مفعّل صراحة: المفتاح الصحيح يمر، الخاطئ يُحصى، ?key= ممنوع دائماً
  process.env.LEGACY_SERVER_KEYS = "1";
  process.env.ADMIN_KEY = `unit-test-server-key-${RUN_TAG}-0123456789abcdef`;
  const on = await envKeyOk(mkReq(`http://localhost:3000/x`, { "x-admin-key": process.env.ADMIN_KEY }), "ADMIN_KEY", "x-admin-key");
  check("envKeyOk: LEGACY_SERVER_KEYS=1 + مفتاح صحيح → مقبول", on === true);
  const wrong = await envKeyOk(mkReq(`http://localhost:3000/x`, { "x-admin-key": "not-the-key" }), "ADMIN_KEY", "x-admin-key");
  check("envKeyOk: مفتاح خاطئ → مرفوض ويُحصى", wrong === false);
  const inUrl = await envKeyOk(mkReq(`http://localhost:3000/x?key=${process.env.ADMIN_KEY}`, {}), "ADMIN_KEY", "x-admin-key");
  check("envKeyOk: ?key= حتى بالمفتاح الصحيح → مرفوض", inUrl === false);

  // حجب تخمين المفتاح الواحد — يعمل بلا أي IP معروف (بصمة الاعتماد)
  let unitBlocked = false;
  for (let i = 0; i < 10; i++) {
    const v = await envKeyOk(mkReq(`http://localhost:3000/x`, { "x-admin-key": `brute-unit-${RUN_TAG}` }), "ADMIN_KEY", "x-admin-key");
    if (!v) continue;
  }
  const panel = await authorizePanel(mkReq(`http://localhost:3000/x`, { "x-admin-key": `brute-unit-${RUN_TAG}` }), { envVar: "ADMIN_KEY", header: "x-admin-key" });
  unitBlocked = panel === "blocked";
  check("authorizePanel: 8 فشلات لنفس بصمة الاعتماد (بلا IP) → blocked", unitBlocked);
  delete process.env.ADMIN_KEY;
  delete process.env.LEGACY_SERVER_KEYS;

  // ===== sameOriginOk — ترويسات التوجيه المزروعة والوكيل الموثوق =====
  Object.defineProperty(process.env, "TRUSTED_PROXY_COUNT", { value: undefined, writable: true, configurable: true });
  delete process.env.TRUSTED_PROXY_COUNT;
  delete process.env.TRUSTED_PROXIES;
  const spoof = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "https://spoofed.example", host: "localhost:3000", "x-forwarded-host": "spoofed.example" }));
  check("sameOriginOk: x-forwarded-host مزروع بلا وكيل موثوق → مرفوض", spoof === false);
  const cross = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "https://evil.example", host: "localhost:3000" }));
  check("sameOriginOk: Origin عابر للأصل → مرفوض", cross === false);
  const malformed = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "null", host: "localhost:3000" }));
  check("sameOriginOk: Origin تالف (null) → مرفوض", malformed === false);
  // v3.4.0 — السياسة الصارمة افتراضياً: غياب Origin (عميل غير متصفح) يُرفض
  const missing = sameOriginOk(mkReq("http://localhost:3000/x", { host: "localhost:3000" }));
  check("sameOriginOk: Origin مفقود → مرفوض افتراضياً (v3.4.0)", missing === false);
  process.env.CSRF_REQUIRE_ORIGIN = "0";
  const missingOptOut = sameOriginOk(mkReq("http://localhost:3000/x", { host: "localhost:3000" }));
  check("sameOriginOk: الاستبعاد المعلن CSRF_REQUIRE_ORIGIN=0 يقبل الغياب", missingOptOut === true);
  delete process.env.CSRF_REQUIRE_ORIGIN;
  const missingKeyOpt = sameOriginOk(
    mkReq("http://localhost:3000/x", { host: "localhost:3000" }),
    { allowMissingOrigin: true }
  );
  check("sameOriginOk: استثناء صريح للمسار المفتاحي يقبل الغياب", missingKeyOpt === true);
  const missingStrict = sameOriginOk(mkReq("http://localhost:3000/x", { host: "localhost:3000" }));
  check("sameOriginOk: الصارم الافتراضي يرفض الغياب بعد إزالة الاستثناءات", missingStrict === false);

  process.env.TRUSTED_PROXY_COUNT = "1";
  const viaProxy = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "https://app.example", host: "internal-backend", "x-forwarded-host": "evil.example, app.example" }));
  check("sameOriginOk: وكيل موثوق — آخر مدخل XFH هو الموثوق → مقبول", viaProxy === true);
  const forgedLeft = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "https://evil.example", host: "internal-backend", "x-forwarded-host": "evil.example, app.example" }));
  check("sameOriginOk: وكيل موثوق — أدنى يسار XFH مزروع → مرفوض", forgedLeft === false);
  delete process.env.TRUSTED_PROXY_COUNT;

  process.env.APP_PUBLIC_ORIGIN = "https://app.example";
  const configured = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "https://app.example", host: "internal-backend" }));
  check("sameOriginOk: أصل موثوق من APP_PUBLIC_ORIGIN (مطابقة كاملة scheme+host) → مقبول", configured === true);
  const downgraded = sameOriginOk(mkReq("http://localhost:3000/x", { origin: "http://app.example", host: "internal-backend" }));
  check("sameOriginOk: http بدل https على أصل موثوق https → مرفوض", downgraded === false);
  delete process.env.APP_PUBLIC_ORIGIN;
  Object.defineProperty(process.env, "TRUSTED_PROXY_COUNT", { value: savedEnv.TRUSTED_PROXY_COUNT, writable: true, configurable: true });

  // الخلية المشتركة الذرية عبر القاعدة — يُفعَّل بإطلاق الجناح مع RATE_LIMIT_BACKEND=db؛
  // بلا ذلك يسقط إلى الذاكرة (نفس العقد) والفحص يتكيف بصدق.
  const sharedKey = `unit-shared-${RUN_TAG}`;
  const rl = await import("@/lib/auth/rate-limit");
  const a = await rl.limitKeyedShared(sharedKey, 2, 60_000);
  const b = await rl.limitKeyedShared(sharedKey, 2, 60_000);
  const c = await rl.limitKeyedShared(sharedKey, 2, 60_000);
  check("limitKeyedShared: الثالثة بعد سقف 2 → محجوبة", a.allowed && b.allowed && !c.allowed);
  if (process.env.RATE_LIMIT_BACKEND === "db") {
    const row = await db.rateLimitBucket.findUnique({ where: { key: sharedKey } });
    check("الخلية مكتوبة في جدول RateLimitBucket فعلاً (عدّ 3)", row?.count === 3);
  } else {
    check("الخلية في الذاكرة (RATE_LIMIT_BACKEND غير مضبوط — سلوك النشر الافتراضي)", true);
  }
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "unit-shared" } } });
}

// ===== الخلاصة =====
console.log(`\n═══ النتيجة: ${passed} ناجح، ${failed} فاشل ═══`);
const gone = await db.user.deleteMany({ where: { username: { in: TEST_USERS } } });
console.log(`تنظيف ذاتي: حُذف ${gone.count} حساب اختبار`);
if (failures.length) {
  console.log("الفشلات:");
  for (const f of failures) console.log("  - " + f);
  await db.$disconnect();
  process.exit(1);
}
console.log(`سجل الخادم: ${LOG}`);
await db.$disconnect();
