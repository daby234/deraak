import { writeFileSync } from "node:fs";

export {};
/**
 * قياس أداء أساس — v3.5.1 (تحسين الموجود: قياس قبل/بعد لا اختراع أرقام).
 * الاستخدام: bun scripts/perf-baseline.ts [base-url] [out-file]
 * 30 طلباً لكل نقطة — بيانات اصطناعية حصراً — حمولة صغيرة آمنة على staging.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3000";
const OUT = process.argv[3] ?? "db/perf-baseline.json";
const N = 30;

interface Stat { p50: number; p95: number; mean: number; errors: number }

function stat(ms: number[], errors: number): Stat {
  const s = [...ms].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return { p50: Math.round(q(0.5)), p95: Math.round(q(0.95)), mean: Math.round(s.reduce((a, b) => a + b, 0) / Math.max(s.length, 1)), errors };
}

async function measure(name: string, fn: () => Promise<number>): Promise<{ name: string } & Stat> {
  const ms: number[] = [];
  let errors = 0;
  for (let i = 0; i < N; i++) {
    try {
      ms.push(await fn());
      await new Promise((r) => setTimeout(r, 60)); // إيقاع لطيف — لا ضغط
    } catch {
      errors++;
    }
  }
  return { name, ...stat(ms, errors) };
}

async function timedFetch(url: string, init?: RequestInit): Promise<number> {
  const t0 = performance.now();
  const r = await fetch(`${BASE}${url}`, init);
  await r.arrayBuffer();
  if (!r.ok && r.status >= 500) throw new Error(String(r.status));
  return Math.round(performance.now() - t0);
}

const results: Array<{ name: string } & Stat> = [];

// 1) نقطة الإصدار — أرخص مسار (معمرة + Prisma بلا استعلام تقريباً)
results.push(await measure("GET /api/version", () => timedFetch("/api/version")));

// 2) الحالة العامة للـAI — فحص سطحي مؤقت
results.push(await measure("GET /api/ai/status", () => timedFetch("/api/ai/status")));

// 3) فحص رسالة اصطناعية — القاعدة + الحدود المشتركة
const checkBody = JSON.stringify({ value: "رسالة فحص اصطناعية لقياس الأداء — لا محتوى حقيقي" });
results.push(await measure("POST /api/check", () => timedFetch("/api/check", {
  method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: checkBody,
})));

// 4) الصفحة الرئيسية — RTL كامل
results.push(await measure("GET / (الرئيسية)", () => timedFetch("/")));

// 5) حالة الذكاء العميقة للمالك — تكلفة صفر هنا (بلا جلسة → مرفوض سريعاً؛ نقيس مسار الرفض)
results.push(await measure("GET /api/ai/status?deep=1 (بلا جلسة)", () => timedFetch("/api/ai/status?deep=1")));

const payload = { at: new Date().toISOString(), base: BASE, n: N, results, note: "p50/p95 بالميلي ثانية — قياس فعلي على هذه الآلة بهذا الإيقاع، وليس معياراً عالمياً" };
writeFileSync(OUT, JSON.stringify(payload, null, 2));
console.log(JSON.stringify(payload, null, 2));
console.log(`saved → ${OUT}`);
