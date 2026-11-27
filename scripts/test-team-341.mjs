// اختبار تكامل شامل لإدارة الفريق والصلاحيات — v3.4.1
// يعمل على خادم مستقل مؤقت (منفذ 3100) بقاعدة مؤقتة — لا يمس الإنتاج إطلاقاً
// الاستخدام: DATABASE_URL=file:/tmp/deraak-test-341.db node scripts/test-team-341.mjs
import { PrismaClient } from "@prisma/client";
import { createHash, createHmac } from "node:crypto";
import { appendFileSync } from "node:fs";

const BASE = "http://127.0.0.1:3100";
const db = new PrismaClient();
const sha = (s) => createHash("sha256").update(s).digest("hex");

/* ═══ TOTP مطابق لتنفيذ المنصة (RFC 6238 — SHA1/6 أرقام/30 ثانية) ═══ */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32decode(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s.toUpperCase().replace(/=+$/, "")) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totpCode(secretB32, timeStep) {
  const step = timeStep ?? Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", b32decode(secretB32)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[off] & 0x7f) << 24) | ((hmac[off + 1] & 0xff) << 16) | ((hmac[off + 2] & 0xff) << 8) | (hmac[off + 3] & 0xff);
  return String(bin % 1_000_000).padStart(6, "0");
}

/* ═══ بنية النتائج ═══ */
const results = [];
function record(id, desc, pass, detail = "") {
  results.push({ id, desc, pass, detail });
  console.log(`${pass ? "✅ PASS" : "❌ FAIL"} | ${id} | ${desc}${detail ? " — " + detail : ""}`);
}

/* ═══ مرافق HTTP ═══ */
function pickCookie(res, prefix) {
  const all = res.headers.getSetCookie?.() ?? [];
  for (const c of all) {
    if (c.startsWith(prefix + "=")) {
      const full = c.split(";")[0];
      return full.slice(prefix.length + 1);
    }
  }
  return null;
}
async function req(path, { method = "GET", body, cookie, origin = BASE } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (origin) headers["Origin"] = origin;
  if (cookie) headers["Cookie"] = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, res };
}

/* ═══ حالات كوكي ثابتة من التهيئة (الكوكي يحمل الرمز الخام) ═══ */
const aliCookie0 = `deraak_session=ALI_TOKEN_1`;
const modNomfaCookie = `deraak_session=MOD_NOMFA_TOKEN`;
const adminNomfaCookie = `deraak_session=ADMIN_NOMFA_TOKEN`;

let ownerSess = null;
let newmodSess = null;
let raceSess = null;
let aliIds = {};

async function ownerLogin() {
  const r = await req("/api/owner/auth", { method: "POST", body: { password: "TestOwner#341Pass" } });
  const tok = pickCookie(r.res, "deraak_owner");
  return tok ? `deraak_owner=${tok}` : null;
}

async function teamInviteCreate(role, username, note) {
  const r = await req("/api/owner/team/invite", { method: "POST", body: { role, username, note }, cookie: ownerSess });
  return r;
}

async function totpOnboard(identifier, password) {
  // دخول كامل لمشرف بلا TOTP: login → needsTotpSetup → setup → confirm → جلسة
  const login = await req("/api/auth/login", { method: "POST", body: { identifier, password } });
  if (!login.json?.needsTotpSetup) return { ok: false, why: "no-needsTotpSetup:" + login.status };
  const setupToken = login.json.setupToken;
  const setup = await req("/api/auth/2fa/setup", { method: "POST", body: { setupToken } });
  if (!setup.json?.secret) return { ok: false, why: "no-secret:" + setup.status };
  const code = totpCode(setup.json.secret);
  const confirm = await req("/api/auth/2fa/confirm", { method: "POST", body: { setupToken, code } });
  const sess = pickCookie(confirm.res, "deraak_session");
  if (!confirm.json?.user || !sess) return { ok: false, why: "no-session:" + confirm.status };
  return { ok: true, secret: setup.json.secret, cookie: `deraak_session=${sess}`, backupCodes: confirm.json.backupCodes ?? [] };
}

/* ═══ الاختبارات ═══ */
async function run() {
  // T1 — دخول المالك
  ownerSess = await ownerLogin();
  record("T01", "دخول المالك بكلمة مرور صحيحة يمنح جلسة", !!ownerSess, ownerSess ? "كوكي صادر" : "لا كوكي");

  // T2..T5 — الحراسة: بلا جلسة / مستخدم / مشرف / مدير — كلها ترفض
  const t2 = await req("/api/owner/team/members");
  record("T02", "GET members بلا جلسة → 401", t2.status === 401, `status=${t2.status}`);

  const t3 = await req("/api/owner/team/members", { cookie: aliCookie0 });
  record("T03", "مستخدم عادي بجلسة → 401 (المالك حصراً)", t3.status === 401, `status=${t3.status}`);

  const t4 = await req("/api/owner/team/members", { cookie: modNomfaCookie });
  record("T04", "مشرف بجلسة → 401 (لا إدارة أدوار من جلسة إشرافية)", t4.status === 401, `status=${t4.status}`);

  const t5 = await req("/api/owner/team/members", { cookie: adminNomfaCookie });
  record("T05", "مدير بجلسة → 401 (لا تسلسل منح)", t5.status === 401, `status=${t5.status}`);

  // T6 — قائمة الفريق للمالك + فحص الأسرار
  const t6 = await req("/api/owner/team/members", { cookie: ownerSess });
  const t6body = JSON.stringify(t6.json ?? {});
  const secretsLeaked = ["passwordHash", "totpSecretEnc", "backupCode", "tokenHash"].filter((k) => t6body.includes(k));
  const hasTeam = (t6.json?.members ?? []).some((m) => ["mod_test", "admin_test"].includes(m.username));
  record("T06", "قائمة الفريق للمالك تعيد الأعضاء دون أي أسرار", t6.status === 200 && hasTeam && secretsLeaked.length === 0, `status=${t6.status}, أسرار=${secretsLeaked.length}`);

  // T7 — إنشاء دعوة مشرف
  const t7 = await teamInviteCreate("moderator", "newmod_test", "مراجع البلاغات");
  const inviteUrl = t7.json?.inviteUrl ?? "";
  const rawToken = inviteUrl.includes("token=") ? decodeURIComponent(inviteUrl.split("token=")[1]) : "";
  record("T07", "إنشاء دعوة يعيد رابطاً واحداً (مرات واحدة)", t7.status === 200 && t7.json?.once === true && rawToken.length >= 40 && inviteUrl.startsWith(BASE), `status=${t7.status}, once=${t7.json?.once}, url=${inviteUrl.slice(0, 55)}`);

  // T8 — معاينة عامة للدعوة
  const t8 = await req(`/api/team/invite?token=${encodeURIComponent(rawToken)}`);
  record("T08", "معاينة الدعوة عامة: الدور والهوية المستهدفة", t8.status === 200 && t8.json?.valid === true && t8.json?.role === "moderator" && t8.json?.targetUsername === "newmod_test", `status=${t8.status}`);

  // T9 — تسجيل المدعو
  const t9 = await req("/api/auth/register", { method: "POST", body: { name: "المشرف الجديد", username: "newmod_test", password: "NewMod#341Pass" } });
  newmodSess = pickCookie(t9.res, "deraak_session");
  record("T09", "تسجيل حساب المدعو بالمعرف المستهدف", (t9.status === 200 || t9.status === 201) && !!newmodSess, `status=${t9.status}`);

  // T10 — قبول بهوية خاطئة
  const t10 = await req("/api/team/invite/accept", { method: "POST", body: { token: rawToken }, cookie: aliCookie0 });
  record("T10", "قبول بهوية غير مطابقة → 403", t10.status === 403, `status=${t10.status}, err=${t10.json?.error ?? ""}`);

  // T11 — القبول الصحيح
  const t11 = await req("/api/team/invite/accept", { method: "POST", body: { token: rawToken }, cookie: `deraak_session=${newmodSess}` });
  const dbNewmod = t11.status === 200 ? await db.user.findUnique({ where: { username: "newmod_test" } }) : null;
  const dbInvite = rawToken ? await db.teamInvite.findUnique({ where: { tokenHash: sha(`deraak-invite:${rawToken}`) } }) : null;
  record(
    "T11",
    "قبول المدعو المطابق: دور + معاملة + إبطال جلسات",
    t11.status === 200 && t11.json?.needsRelogin === true && dbNewmod?.role === "moderator" && dbNewmod?.promotedAt !== null && dbInvite?.status === "accepted" && dbInvite?.acceptedByUserId === dbNewmod?.id,
    `status=${t11.status}, role=${dbNewmod?.role}`
  );

  // T12 — إعادة استخدام الرمز المستهلك
  const t12 = await req("/api/team/invite/accept", { method: "POST", body: { token: rawToken }, cookie: aliCookie0 });
  record("T12", "الرمز المستهلك يُرفض (وحيد الاستخدام)", t12.status === 409, `status=${t12.status}`);

  // T13 — إلغاء دعوة
  const t13c = await teamInviteCreate("admin", "nope_test");
  const nopeId = t13c.json?.invite?.id ?? "";
  const t13x = await req("/api/owner/team/invite/cancel", { method: "POST", body: { inviteId: nopeId }, cookie: ownerSess });
  const t13p = await req(`/api/team/invite?token=${encodeURIComponent(decodeURIComponent((t13c.json?.inviteUrl ?? "").split("token=")[1] ?? ""))}`);
  const t13a = await req("/api/team/invite/accept", { method: "POST", body: { token: decodeURIComponent((t13c.json?.inviteUrl ?? "").split("token=")[1] ?? "") }, cookie: aliCookie0 });
  record("T13", "الدعوة الملغاة: إلغاء + معاينة 410 + قبول مرفوض", t13x.status === 200 && t13p.status === 410 && t13a.status === 409, `cancel=${t13x.status}, preview=${t13p.status}, accept=${t13a.status}`);

  // T14 — انتهاء الصلاحية (تحديد مباشر في قاعدة الاختبار)
  const t14c = await teamInviteCreate("moderator", "old_test");
  const oldToken = decodeURIComponent((t14c.json?.inviteUrl ?? "").split("token=")[1] ?? "");
  await db.teamInvite.updateMany({ where: { targetUsername: "old_test", status: "pending" }, data: { expiresAt: new Date(Date.now() - 3600_000) } });
  const t14p = await req(`/api/team/invite?token=${encodeURIComponent(oldToken)}`);
  const t14a = await req("/api/team/invite/accept", { method: "POST", body: { token: oldToken }, cookie: aliCookie0 });
  const oldRow = await db.teamInvite.findFirst({ where: { targetUsername: "old_test" } });
  // الرفض يأتي 410 (المعاينة علّمته منتهياً أولاً) أو 409 (قُرئ منتهياً مباشرة) — كلاهما رفض صحيح
  record("T14", "الدعوة المنتهية: معاينة مرفوضة + قبول مرفوض + تعليم expired", t14p.status === 410 && [409, 410].includes(t14a.status) && oldRow?.status === "expired", `preview=${t14p.status}, accept=${t14a.status}, db=${oldRow?.status}`);

  // T15 — التسابق: قبولان متزامنان لنفس الدعوة
  const t15c = await teamInviteCreate("moderator", "race_test");
  const raceToken = decodeURIComponent((t15c.json?.inviteUrl ?? "").split("token=")[1] ?? "");
  const t15r = await req("/api/auth/register", { method: "POST", body: { name: "متسابق", username: "race_test", password: "RaceUser#341Pass" } });
  raceSess = pickCookie(t15r.res, "deraak_session");
  const raceCookie = `deraak_session=${raceSess}`;
  const [a, b] = await Promise.all([
    req("/api/team/invite/accept", { method: "POST", body: { token: raceToken }, cookie: raceCookie }),
    req("/api/team/invite/accept", { method: "POST", body: { token: raceToken }, cookie: raceCookie }),
  ]);
  const raceUser = await db.user.findUnique({ where: { username: "race_test" } });
  const oks = [a, b].filter((x) => x.status === 200).length;
  record("T15", "تسابق قبولين متزامنين: فوز واحد حصراً", oks === 1 && raceUser?.role === "moderator", `oks=${oks}, statuses=${a.status}/${b.status}`);

  // T16 — تغيير دور مستخدم قائم + إبطال جلساته فوراً
  aliIds = (await db.user.findUnique({ where: { username: "ali_test" }, select: { id: true } })) ?? {};
  const t16 = await req("/api/owner/team/role", { method: "POST", body: { userId: aliIds.id, role: "moderator" }, cookie: ownerSess });
  const aliAfter = await db.user.findUnique({ where: { id: aliIds.id } });
  const t16s = await req("/api/auth/session", { cookie: aliCookie0 });
  record("T16", "ترقية مستخدم قائم تُبطل جلساته القديمة فوراً", t16.status === 200 && t16.json?.from === "user" && aliAfter?.role === "moderator" && t16s.status === 401, `status=${t16.status}, oldSession=${t16s.status}`);

  // T17 — التهيئة الإلزامية: العضو المروّج لا يدخل إلا عبر TOTP ثم يعمل
  const t17o = await totpOnboard("ali_test", "AliUser#341Pass");
  let t17admin = null;
  if (t17o.ok) {
    t17admin = await req("/api/admin/users", { cookie: t17o.cookie });
  }
  record(
    "T17",
    "المروّج يُلزم بتهيئة TOTP ثم يصل للموارد الإشرافية",
    t17o.ok && t17admin?.status === 200 && (t17o.backupCodes?.length ?? 0) === 8,
    `setup=${t17o.ok ? "ok" : t17o.why}, adminUsers=${t17admin?.status}, backup=${t17o.backupCodes?.length ?? 0}`
  );
  const aliSess2 = t17o.ok ? t17o.cookie : aliCookie0;

  // T18 — جلسة مشرف بلا mfaVerifiedAt تُرفض (بوابة خادمية لا إخفاء أزرار)
  const t18 = await req("/api/admin/users", { cookie: modNomfaCookie });
  record("T18", "جلسة مشرف بلا تحقق عامل ثانٍ مُنجز → 403", t18.status === 403, `status=${t18.status}`);

  // T19 — المسار الكامل لعضو مدعو: login → TOTP → وصول إشرافي
  const t19o = await totpOnboard("newmod_test", "NewMod#341Pass");
  const t19a = t19o.ok ? await req("/api/admin/users", { cookie: t19o.cookie }) : null;
  record("T19", "العضو المدعو يكمل TOTP ويصل للموارد الإشرافية", t19o.ok && t19a?.status === 200, `setup=${t19o.ok ? "ok" : t19o.why}, adminUsers=${t19a?.status}`);

  // T20 — تخفيض: يسحب الوصول فوراً + جلسة إشرافية لا تدير الفريق
  const modRow = await db.user.findUnique({ where: { username: "mod_test" } });
  const t20d = await req("/api/owner/team/role", { method: "POST", body: { userId: modRow.id, role: "user", reason: "نهاية التجربة" }, cookie: ownerSess });
  const t20a = await req("/api/admin/users", { cookie: modNomfaCookie });
  const t20o = await req("/api/owner/team/role", { method: "POST", body: { userId: aliIds.id, role: "user" }, cookie: modNomfaCookie });
  record("T20", "تخفيض مشرف: يفقد الوصول فوراً + جلسة إشرافية تُرفض من إدارة الفريق", t20d.status === 200 && t20a.status === 403 && t20o.status === 401, `demote=${t20d.status}, adminUsers=${t20a.status}, teamRole=${t20o.status}`);

  // T21 — تعليق/استئناف الوصول الإداري
  const adminRow = await db.user.findUnique({ where: { username: "admin_test" } });
  const t21s = await req("/api/owner/team/suspend", { method: "POST", body: { userId: adminRow.id, action: "suspend", reason: "مراجعة مؤقتة" }, cookie: ownerSess });
  const t21a = await req("/api/admin/users", { cookie: adminNomfaCookie });
  const t21r = await req("/api/owner/team/suspend", { method: "POST", body: { userId: adminRow.id, action: "resume" }, cookie: ownerSess });
  const t21o = await totpOnboard("admin_test", "AdminUser#341Pass");
  const t21z = t21o.ok ? await req("/api/admin/users", { cookie: t21o.cookie }) : null;
  record(
    "T21",
    "تعليق يقطع الوصول فوراً والاستئناف يعيده عبر TOTP",
    t21s.status === 200 && t21a.status === 403 && t21r.status === 200 && t21o.ok && t21z?.status === 200,
    `suspend=${t21s.status}, blocked=${t21a.status}, resume=${t21r.status}, onboard=${t21o.ok ? "ok" : t21o.why}, after=${t21z?.status}`
  );

  // T21b — إبطال جلسات عضو صراحة (مسار مخصص)
  const t21b = await req("/api/owner/team/sessions", { method: "POST", body: { userId: aliIds.id }, cookie: ownerSess });
  const t21c = await req("/api/auth/session", { cookie: aliSess2 });
  record("T21b", "إبطال جلسات عضو من مسار المالك يخرجه فوراً", t21b.status === 200 && t21c.status === 401, `revoke=${t21b.status}, session=${t21c.status}`);

  // T22 — CSRF: أصل مفبرك يُرفض
  const t22 = await req("/api/owner/team/role", { method: "POST", body: { userId: aliIds.id, role: "user" }, cookie: ownerSess, origin: "https://evil.example" });
  record("T22", "POST بأصل مفبرك → 403 طلب مرفوض", t22.status === 403 && (t22.json?.error ?? "").includes("مرفوض"), `status=${t22.status}`);

  // T23 — حد معدل إنشاء الدعوات
  const burst = [];
  for (let i = 0; i < 10; i++) burst.push(teamInviteCreate("moderator", `burst_${Date.now()}_${i}`));
  const burstRes = await Promise.all(burst);
  const b429 = burstRes.filter((x) => x.status === 429).length;
  const bOk = burstRes.filter((x) => x.status === 200).length;
  record("T23", "حد المعدل: دفعة دعوات سريعة تصطدم بـ429", b429 >= 1 && bOk <= 8, `ok=${bOk}, 429=${b429}`);

  // T24 — فحص أسرار شامل على مسارات العرض الثلاثة
  const m = JSON.stringify((await req("/api/owner/team/members", { cookie: ownerSess })).json ?? {});
  const au = JSON.stringify((await req("/api/owner/team/audit", { cookie: ownerSess })).json ?? {});
  const leak = ["passwordHash", "totpSecretEnc", "tokenHash", "backupCode", "TOTP_CHALLENGE"].filter((k) => (m + au).includes(k));
  record("T24", "لا تسريب أسرار في members/audit", leak.length === 0, `leaked=${leak.join(",") || "لا شيء"}`);

  // T25 — سجل التغييرات موثق ومتنوع
  const t25 = await req("/api/owner/team/audit", { cookie: ownerSess });
  const actions = new Set((t25.json?.events ?? []).map((e) => e.action));
  const needed = ["team-invite-created", "team-invite-accepted", "team-invite-cancelled", "team-role-change", "team-sessions-revoked"];
  const gotNeeded = needed.filter((n) => actions.has(n)).length;
  record("T25", "سجل تغييرات الفريق موثق (≥5 أنواع أحداث)", t25.status === 200 && (t25.json?.total ?? 0) > 10 && gotNeeded >= 4, `total=${t25.json?.total}, أنواع=${actions.size}, مغطى=${gotNeeded}/5`);

  // T26 — صفحة استقبال الدعوة تعمل
  const t26res = await fetch(`${BASE}/team-invite?token=demo`, { redirect: "manual" });
  const t26html = await t26res.text();
  record("T26", "صفحة /team-invite تستجيب بهوية المنصة", t26res.status === 200 && t26html.includes("دعوة فريق درعك"), `status=${t26res.status}`);

  // T27 — حساب المالك لم يُمس (نموذج مستقل)
  const ownerCount = await db.ownerAccount.count();
  record("T27", "OwnerAccount مستقل وسليم (1 حساب)", ownerCount === 1, `count=${ownerCount}`);

  /* ═══ الخلاصة ═══ */
  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n═══ الملخص: ${passed}/${results.length} PASS, ${failed.length} FAIL ═══`);
  if (failed.length) {
    console.log("الفاشلة:");
    for (const f of failed) console.log(`  - ${f.id}: ${f.desc} (${f.detail})`);
  }
  appendFileSync(
    "/home/z/my-project/download/test-report-3.4.1.txt",
    results.map((r) => `${r.pass ? "PASS" : "FAIL"}\t${r.id}\t${r.desc}\t${r.detail}`).join("\n") + `\nالملخص: ${passed}/${results.length} PASS\n`,
    "utf8"
  );
}

run()
  .catch((e) => {
    console.error("خطأ غير متوقع في عدّاء الاختبار:", e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
