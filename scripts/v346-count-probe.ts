#!/usr/bin/env bun
/**
 * مسبار v3.4.6 — عدّ تقديم الابتزاز المشترك من عملية مستقلة.
 * الاستخدام: DATABASE_URL=file:...scratch.db bun scripts/v346-count-probe.ts <ip-fixture> <n>
 * يعيد JSON: {allowed, blocked} — العمليتان معاً يجب أن تلتزما سقف التقديم بالضبط.
 */
import { checkSubmitRate } from "@/lib/blackmail/rate-limit";

const ip = process.argv[2] ?? "192.0.2.50";
const n = Number(process.argv[3] ?? 10);

if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("❌ المسبار على قاعدة scratch حصراً");
  process.exit(1);
}

let allowed = 0;
let blocked = 0;
let sawUnavailable = false;
for (let i = 0; i < n; i++) {
  const v = await checkSubmitRate(ip);
  if (v.allowed) allowed++;
  else {
    blocked++;
    if (v.unavailable) sawUnavailable = true;
  }
}
console.log(JSON.stringify({ allowed, blocked, sawUnavailable }));
process.exit(0);
