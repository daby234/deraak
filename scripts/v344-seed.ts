#!/usr/bin/env bun
/**
 * بذر v3.4.4 — بيانات اصطناعية بالكامل على قاعدة الاختبار المؤقتة حصراً.
 * الاستخدام: DATABASE_URL=file:...scratch.db bun scripts/v344-seed.ts
 * - مالك اختبار بكلمة مرور اصطناعية (لا يعني أي مالك حقيقي — قاعدة مؤقتة تُرمى).
 * - مستخدمون اصطناعيون بأحداث اتصال بعناوين TEST-NET (192.0.2.x) — لا IP حقيقي.
 * - يطبع JSON بالمعرفات ورمز جلسة المشرف الاختباري للاختبارات الحية.
 */
export {};

// قفل تشغيلي: البذر يُرفض على أي قاعدة غير قاعدة الاختبار المؤقتة — حماية
// من التشغيل الخاطئ على قاعدة الإنتاج (لا بذر اختبار على بيانات حقيقية أبداً).
if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("❌ البذر يعمل على قاعدة الاختبار المؤقتة حصراً — DATABASE_URL يجب أن يحوي 'scratch'");
  process.exit(1);
}

import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { ipHash, encryptIp, maskIp } from "@/lib/auth/ip";
import { identifierHash } from "@/lib/auth/rate-limit";
import { createSessionForUser } from "@/lib/auth/session";

const OWNER_PW = "v344-scratch-owner-test-ONLY-9f3a";
const USER_PW = "v344-Test-Only-Pass-1";
const IP_ALICE = "192.0.2.11"; // TEST-NET-1 — اصطناعي
const IP_BOB = "192.0.2.22";
const IP_LEGACY = "192.0.2.33";
const IP_SHARED = "192.0.2.44"; // مشترك بين مستخدمين لتجربة تحذير NAT
const IP_BAN_ENFORCE = "192.0.2.99";

async function upsertUser(data: {
  username: string; name: string; role?: string; status?: string; totp?: boolean;
}) {
  const existing = await db.user.findUnique({ where: { username: data.username } });
  if (existing) return existing;
  return db.user.create({
    data: {
      name: data.name,
      username: data.username,
      contact: `${data.username}@test.invalid`,
      contactType: "email",
      passwordHash: await hashPassword(USER_PW),
      role: data.role ?? "user",
      status: data.status ?? "active",
      ...(data.totp ? { totpEnabledAt: new Date() } : {}),
    },
  });
}

async function makeAttempt(opts: {
  kind: string; userId: string | null; username: string | null; ip: string; success: boolean; createdAt?: Date;
}) {
  const h = await ipHash(opts.ip);
  const enc = await encryptIp(opts.ip);
  return db.loginAttempt.create({
    data: {
      kind: opts.kind,
      identifierHash: await identifierHash(opts.username ?? "empty"),
      userId: opts.userId,
      success: opts.success,
      ipMask: maskIp(opts.ip),
      ipHash: h,
      ipEnc: enc,
      createdAt: opts.createdAt, // فاصل زمني صريح — ترتيب "الأحدث" محسوم لا غامض
    },
  });
}

// المالك الاختباري — قاعدة مؤقتة تُرمى بالكامل بعد الاختبار
const ownerPwHash = await hashPassword(OWNER_PW);
const existingOwner = await db.ownerAccount.findFirst();
const owner = existingOwner
  ? await db.ownerAccount.update({ where: { id: existingOwner.id }, data: { passwordHash: ownerPwHash } })
  : await db.ownerAccount.create({ data: { label: "مالك الاختبار المؤقت (اصطناعي)", passwordHash: ownerPwHash } });

const alice = await upsertUser({ username: "v344_alice", name: "مستخدم اختبار أ" });
const bob = await upsertUser({ username: "v344_bob", name: "مستخدم اختبار ب" });
const carol = await upsertUser({ username: "v344_carol", name: "مستخدم اختبار ج" });
const dave = await upsertUser({ username: "v344_dave", name: "مستخدم اختبار د" });
const mod = await upsertUser({ username: "v344_mod", name: "مشرف اختبار", role: "moderator", totp: true });

// تنظيف محاولات قديمة لهؤلاء ثم بذر أحداث جديدة محددة
for (const u of [alice, bob, carol, dave]) {
  await db.loginAttempt.deleteMany({ where: { userId: u.id } });
}
await db.loginAttempt.deleteMany({ where: { identifierHash: await identifierHash("v344_carol"), userId: null } });

const a1 = await makeAttempt({ kind: "login", userId: alice.id, username: "v344_alice", ip: IP_ALICE, success: true, createdAt: new Date(Date.now() - 60_000) });
const b1 = await makeAttempt({ kind: "login", userId: bob.id, username: "v344_bob", ip: IP_BOB, success: true, createdAt: new Date(Date.now() - 30_000) });
const c1 = await makeAttempt({ kind: "login", userId: null, username: "v344_carol", ip: IP_LEGACY, success: true, createdAt: new Date(Date.now() - 25_000) }); // إرث بلا ربط
const d1 = await makeAttempt({ kind: "login", userId: dave.id, username: "v344_dave", ip: IP_SHARED, success: true, createdAt: new Date(Date.now() - 20_000) });
const b2 = await makeAttempt({ kind: "login", userId: bob.id, username: "v344_bob", ip: IP_SHARED, success: true, createdAt: new Date() }); // نفس IP المشترك — الأحدث محسوم
const self1 = await makeAttempt({ kind: "login", userId: bob.id, username: "v344_bob", ip: "127.0.0.1", success: true, createdAt: new Date(Date.now() - 15_000) }); // لحارس الحجز الذاتي

// جلسة مشرف اختبارية — عبر المساعد الرسمي نفسه، بعلامة MFA موثقة
// (الجلسات الإشرافية تتطلب ضمان MFA — v3.3.5)
const modIpH = await ipHash("192.0.2.77");
const modToken = await createSessionForUser(mod.id, modIpH, "v344-test-runner", { mfaVerified: true });

// تنظيف حظر سابق لهذه العناوين
await db.bannedIP.deleteMany({ where: { ipMask: { in: [maskIp(IP_BAN_ENFORCE), maskIp(IP_SHARED)] } } });

console.log(JSON.stringify({
  ownerPassword: OWNER_PW,
  userPassword: USER_PW,
  modToken,
  ids: {
    owner: owner.id, alice: alice.id, bob: bob.id, carol: carol.id, dave: dave.id, mod: mod.id,
    attempts: { alice: a1.id, bob: b1.id, carol: c1.id, dave: d1.id, bobShared: b2.id, selfIp: self1.id },
  },
  ips: { alice: IP_ALICE, bob: IP_BOB, legacy: IP_LEGACY, shared: IP_SHARED, enforce: IP_BAN_ENFORCE },
}));
