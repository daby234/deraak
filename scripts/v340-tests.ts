#!/usr/bin/env bun
/**
 * اختبارات v3.4.0 — الوحدات النقية الجديدة + سياسات الأمان المحدثة.
 * تشغيل: bun scripts/v340-tests.ts [base-url]
 * - بدون وسيط: اختبارات وحدية (الإيماءة النقية، سياسة Origin الصارمة) + مسبار
 *   fail-closed للخلفية المشتركة (عملية فرعية بقاعدة معطوبة عمداً).
 * - مع وسيط: + فحوصات حية ضد الخادم (رفض غياب/عبور Origin على بوابة المالك،
 *   وصول الطلب السليم لفحص الاعتماد). لا يستخدم أي كلمة مالك حقيقية أبداً.
 */
import { NextRequest } from "next/server";
import { spawnSync } from "node:child_process";
import { ownerGestureTaps, OWNER_GESTURE_WINDOW_MS } from "../src/components/owner/use-owner-gesture";
import { sameOriginOk } from "@/lib/auth/session";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`);
  }
}

function mkReq(url: string, headers: Record<string, string>): NextRequest {
  return new NextRequest(new URL(url), { headers: new Headers(headers) });
}

// ═══ 1) الإيماءة النقية — ownerGestureTaps ═══
console.log("\n— وحدية: إيماءة النقرات الخمس (منطق نقي v3.4.0) —");
{
  const t0 = 1_000_000;
  // خمس نقرات متتابعة خلال النافذة → فتح
  let r = { taps: [] as number[], open: false };
  for (let i = 0; i < 5; i++) r = ownerGestureTaps(r.taps, t0 + i * 300);
  check("خمس نقرات متتابعة (فواصل 300ms) → تفتح البوابة", r.open === true);
  check("الفتح يصفّر عدّاد التتابع", r.taps.length === 0);
  // أربع نقرات لا تفتح
  r = { taps: [], open: false };
  for (let i = 0; i < 4; i++) r = ownerGestureTaps(r.taps, t0 + i * 300);
  check("أربع نقرات فقط → لا تفتح", r.open === false && r.taps.length === 4);
  // انقطاع التتابع (فجوة أطول من النافذة) يصفّر العدّ
  r = { taps: [], open: false };
  for (let i = 0; i < 4; i++) r = ownerGestureTaps(r.taps, t0 + i * 300);
  r = ownerGestureTaps(r.taps, t0 + 3 * 300 + OWNER_GESTURE_WINDOW_MS + 1);
  check("انقطاع التتابع بعد النافذة → يبدأ العدّ من جديد", !r.open && r.taps.length === 1);
  // حد النافذة: النقرة عند 4000ms بالضبط تُرشَّح (now - t < window صارم)
  r = ownerGestureTaps([], t0);
  r = ownerGestureTaps(r.taps, t0 + 4000);
  check("النقرة عند حد النافذة 4000ms بالضبط → خارج التتابع", r.taps.length === 1);
  // النقرة عند 3999ms تبقى داخل التتابع
  r = ownerGestureTaps([], t0);
  r = ownerGestureTaps(r.taps, t0 + 3999);
  check("النقرة قبل حد النافذة بملي ثانية → داخل التتابع", r.taps.length === 2);
  // إعادة التتابع الكامل بعد تصفير تفتح من جديد
  r = { taps: [], open: false };
  for (let i = 0; i < 5; i++) r = ownerGestureTaps(r.taps, t0 + 10_000 + i * 100);
  for (let i = 0; i < 5; i++) r = ownerGestureTaps(r.taps, t0 + 20_000 + i * 100);
  check("تتابع كامل ثانٍ بعد فتح سابق → يفتح مجدداً", r.open === true);
}

// ═══ 2) سياسة Origin الصارمة (v3.4.0) ═══
console.log("\n— وحدية: سياسة CSRF الصارمة —");
process.env.APP_PUBLIC_ORIGINS = "https://deraak.example";
{
  const noOrigin = sameOriginOk(mkReq("http://localhost:3000/api/owner/auth", { host: "localhost:3000" }));
  check("غياب Origin → مرفوض افتراضياً", noOrigin === false);
  const noOriginOpt = sameOriginOk(mkReq("http://localhost:3000/api/owner/auth", { host: "localhost:3000" }), { allowMissingOrigin: true });
  check("غياب Origin مع استثناء صريح (مسار مفتاح) → مقبول", noOriginOpt === true);
  const evil = sameOriginOk(mkReq("http://localhost:3000/api/owner/auth", { origin: "https://evil.example", host: "localhost:3000" }));
  check("Origin عابر للأصل → مرفوض", evil === false);
  // v3.4.5 — بوجود أصل معلن تصبح السياسة صريحة حصراً: Host غير معلن يُرفض
  const strictHost = sameOriginOk(mkReq("http://localhost:3000/api/owner/auth", { origin: "http://localhost:3000", host: "localhost:3000" }));
  check("v3.4.5 — بسياسة أصل معلنة: Host غير معلن يُرفض (لا fallback)", strictHost === false);
  const viaList = sameOriginOk(
    mkReq("http://localhost:3000/api/owner/auth", {
      origin: "https://deraak.example",
      host: "internal-backend",
    })
  );
  check("Origin من APP_PUBLIC_ORIGINS المعلنة → مقبول", viaList === true);
  const schemeDown = sameOriginOk(
    mkReq("http://localhost:3000/api/owner/auth", {
      origin: "http://deraak.example",
      host: "internal-backend",
    })
  );
  check("http على أصل https معلن → مرفوض (لا downgrade)", schemeDown === false);
}
delete process.env.APP_PUBLIC_ORIGINS;
{
  const same = sameOriginOk(mkReq("http://localhost:3000/api/owner/auth", { origin: "http://localhost:3000", host: "localhost:3000" }));
  check("بلا أصول معلنة: host-of-record يقبل الأصل المطابق", same === true);
  const xfh = sameOriginOk(
    mkReq("http://localhost:3000/api/owner/auth", { origin: "https://public-gateway.example" }),
    // mkReq لا يضبط ثقة وكيل هنا — x-forwarded-host يُتجاهل بلا وكيل موثوق
  );
  check("بلا أصول معلنة وبلا وكيل موثوق: Origin خارج Host → مرفوض", xfh === false);
}

// ═══ 3) مسبار fail-closed — عملية فرعية بقاعدة معطوبة عمداً ═══
console.log("\n— وحدية: fail-closed عند تعطل الخلفية المشتركة —");
{
  const probe = spawnSync("bun", ["scripts/v340-rate-probe.ts"], {
    cwd: process.cwd(), // يُشغَّل من جذر المشروع (bun scripts/v340-tests.ts)
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = probe.stdout.toString().trim().split("\n").filter((l) => l.trim().length > 0);
  const out = lines[lines.length - 1] ?? "";
  try {
    const data = JSON.parse(out) as { strictUnavailable: boolean; strictAllowed: boolean; softAllowed: boolean };
    check("المسار الصارم: تعطل الخلفية → unavailable (fail-closed)", data.strictUnavailable === true && data.strictAllowed === false);
    check("المسار العام: تعطل الخلفية → تخفيض موثق للذاكرة (لا تعطيل)", data.softAllowed === true);
  } catch {
    check(`المسبار الفرعي أعاد نتيجة قابلة للقراءة (الخرج: ${out.slice(0, 120) || probe.stderr.toString().slice(0, 120)})`, false);
  }
}

// ═══ 4) فحوصات حية ضد الخادم (اختيارية — تطلب وسيط base) ═══
const BASE = process.argv[2];
if (BASE) {
  console.log(`\n— حي: بوابة المالك على ${BASE} —`);
  const post = async (headers: Record<string, string>, body: unknown) =>
    fetch(`${BASE}/api/owner/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  // غياب Origin — عميل غير متصفح → CSRF يرفض قبل فحص الاعتماد
  const noOrigin = await post({ host: new URL(BASE).host }, { password: "__v340_probe__" });
  check(`غياب Origin → 403 (رفض CSRF الصارم، حصل ${noOrigin.status})`, noOrigin.status === 403);

  // Origin عدوّي → 403
  const evil = await post({ Origin: "https://evil.example" }, { password: "__v340_probe__" });
  check(`Origin عابر للأصل → 403 (حصل ${evil.status})`, evil.status === 403);

  // Origin سليم + كلمة خاطئة → 401 (وصل لفحص الاعتماد فعلاً)
  const wrongPw = await post({ Origin: BASE }, { password: "__v340_probe_not_real__" });
  check(`Origin سليم + كلمة خاطئة → 401 (وصل للتحقق، حصل ${wrongPw.status})`, wrongPw.status === 401);

  // المسارات الجديدة للمالك: بلا جلسة → 401
  const ov = await fetch(`${BASE}/api/owner/overview`, { cache: "no-store" });
  check(`GET /api/owner/overview بلا جلسة → 401 (حصل ${ov.status})`, ov.status === 401);
  const au = await fetch(`${BASE}/api/owner/audit`, { cache: "no-store" });
  check(`GET /api/owner/audit بلا جلسة → 401 (حصل ${au.status})`, au.status === 401);
  const se = await fetch(`${BASE}/api/owner/sessions`, { cache: "no-store" });
  check(`GET /api/owner/sessions بلا جلسة → 401 (حصل ${se.status})`, se.status === 401);

  // بلا جلسة على نقاط تغيير الحالة الجديدة → رفض (بعد CSRF السليم)
  const rev = await fetch(`${BASE}/api/owner/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ others: true }),
  });
  check(`POST /api/owner/sessions بلا جلسة → 401 (حصل ${rev.status})`, rev.status === 401);
}

console.log(`\n=== النتيجة: ${pass} ناجح، ${fail} فاشل ===`);
process.exit(fail === 0 ? 0 : 1);
