#!/usr/bin/env bun
/**
 * تنظيف حسابات الاختبار من قاعدة البيانات الحية — v3.3.7 أمني.
 * الحسابات التي أنشأتها حلقات auth-tests/security-tests بكلمة مرور ثابتة
 * ظهرت في الحزمة المنشورة — تُحذف كافة أنماط الاختبار، وتُبقى الحسابات
 * بلا معرف (username=null) لأنها حسابات حقيقية سابقة (Google/ترحيل).
 */
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const TEST_PREFIXES = ["test_", "secmod_", "ipban_", "qalock_", "weak_", "p0tp_", "ghost_", "qadisable_"];
const TEST_EXACT = ["qaadmin", "qatotp", "qadisable", "qamod", "badmod", "plainuser"];

const before = await db.user.count();
const targets = await db.user.findMany({
  where: {
    OR: [
      ...TEST_PREFIXES.map((p) => ({ username: { startsWith: p } })),
      { username: { in: TEST_EXACT } },
    ],
  },
  select: { id: true, username: true, role: true },
});
const adminsGone = targets.filter((t) => t.role !== "user").length;
console.log(`قبل: ${before} مستخدم | مستهدف الحذف: ${targets.length} | منها بحق إشرافي: ${adminsGone}`);

// الحذف — الجلسات والتوكنات و2FA تتكفّل عليها Cascade في المخطط
const res = await db.user.deleteMany({
  where: {
    OR: [
      ...TEST_PREFIXES.map((p) => ({ username: { startsWith: p } })),
      { username: { in: TEST_EXACT } },
    ],
  },
});
const after = await db.user.count();
console.log(`حُذف فعليًا: ${res.count} | بعد: ${after}`);
const remaining = await db.user.findMany({ select: { username: true, role: true, status: true } });
console.log("المتبقون:", JSON.stringify(remaining));
await db.$disconnect();
