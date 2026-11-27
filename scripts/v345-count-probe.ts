#!/usr/bin/env bun
/**
 * مسبار v3.4.5 — عدّ مشترك من عملية مستقلة (اختبار العمليتين المستقلتين).
 * الاستخدام: DATABASE_URL=file:...scratch.db bun scripts/v345-count-probe.ts <key> <max> <windowMs> <n>
 * يعدّ n محاولة متتابعة على نفس المفتاح ثم يطبع JSON: {allowed, blocked}.
 * العملية الأب تُطلق مسبارين في آنٍ واحد — المجموع عبر العمليتين يجب أن يلتزم
 * السقف بالضبط (دليل أن الخلفية المشتركة تتفق العمليات على العد نفسه).
 */
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";

const key = process.argv[2] ?? "probe";
const max = Number(process.argv[3] ?? 1);
const windowMs = Number(process.argv[4] ?? 60_000);
const n = Number(process.argv[5] ?? 1);

if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("❌ المسبار على قاعدة scratch حصراً");
  process.exit(1);
}

let allowed = 0;
let blocked = 0;
let sawUnavailable = false;
for (let i = 0; i < n; i++) {
  const v = await limitKeyedSharedStrict(key, max, windowMs);
  if (v.allowed) allowed++;
  else {
    blocked++;
    if (v.unavailable) sawUnavailable = true;
  }
}
console.log(JSON.stringify({ allowed, blocked, sawUnavailable }));
process.exit(0);
