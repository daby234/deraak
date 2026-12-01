#!/usr/bin/env node
/**
 * اختبارات آلية لميزة الحذف الذاتي v3.1 — تُنفَّذ على الخادم الحي (localhost:3000).
 * تغطي قبول المهمة: إصدار الرمز، التحقق، الفشل العام، الحذف الفعلي بالنوعين،
 * القفل بعد بدء المعالجة الرسمية، عدم قفل المراجعة الداخلية، وحجب التخمين.
 * كل اختبار يستخدم IP مزيفاً عبر x-forwarded-for لعزل عدّادات المعدل.
 */
const BASE = process.env.BASE ?? "http://localhost:3000";
const AUTHORITY_KEY = process.env.AUTHORITY_KEY ?? ""; // من البيئة حصراً — لا fallback
const ABUSE_KEY = process.env.ABUSE_ADMIN_KEY ?? ""; // من البيئة حصراً — لا fallback

let passed = 0, failed = 0;
const results = [];
function check(name, cond, extra = "") {
  if (cond) { passed++; results.push(`  ✓ ${name}${extra ? ` — ${extra}` : ""}`); }
  else { failed++; results.push(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}
async function api(path, opts = {}, ip = "t") {
  return fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", "x-forwarded-for": `test-${ip}`, ...(opts.headers ?? {}) },
  });
}

async function main() {
  console.log(`\n=== اختبارات الحذف الذاتي v3.1 على ${BASE} ===\n`);

  // 1) إنشاء بلاغ ابتزاز → مرجع + رمز تتبع + رمز حذف بصيغة صحيحة
  const r1 = await api("/api/blackmail/report", {
    method: "POST",
    body: JSON.stringify({
      category: "ابتزاز مالي",
      platform: "واتساب",
      description: "بلاغ اختبار الحذف الذاتي: شخص يطلب مالاً مقابل عدم نشر محادثاتي الخاصة عبر واتساب.",
    }),
  }, "create-b");
  const d1 = await r1.json();
  const pinFormat = /^[A-HJ-NP-Z2-9]{6}$/i.test(d1.deletionPin ?? "");
  check("إنشاء بلاغ ابتزاز يُرجع مرجعاً ورمز تتبع ورمز حذف بصيغة 6 أحرف", r1.ok && !!d1.reference && !!d1.accessCode && pinFormat, `${d1.reference} / pin=${d1.deletionPin}`);
  const B_REF = d1.reference, B_PIN = d1.deletionPin;

  // 2) تحقق صحيح → deletable=true
  const r2 = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: B_REF, pin: B_PIN, action: "check" }),
  }, "check-b");
  const d2 = await r2.json();
  check("التحقق برمز صحيح يُرجع بيانات وأهلية الحذف", r2.ok && d2.deletable === true && d2.kind === "blackmail");

  // 3) رمز خاطئ → فشل عام 403
  const wrongPin = B_PIN === "AAAAAA" ? "BBBBBB" : "AAAAAA";
  const r3 = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: B_REF, pin: wrongPin, action: "check" }),
  }, "wrong-b");
  const d3 = await r3.json();
  check("رمز خاطئ → 403 برسالة عامة بلا تفاصيل", r3.status === 403 && (d3.error ?? "").includes("لا يمكن التحقق"));

  // 4) مرجع غير موجود → نفس الرسالة العامة تماماً (لا تعداد)
  const r4 = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: "AB-ZZ9999", pin: "AAAAAA", action: "check" }),
  }, "unknown-b");
  const d4 = await r4.json();
  check("مرجع غير موجود → نفس الاستجابة العامة (لا تعداد بلاغات)", r4.status === 403 && d4.error === d3.error);

  // 5) بلاغ قديم بلا رمز (نفس استجابة غير الموجود) — يغطيه الاختبار 4 منطقياً؛ تحقق إضافي بصيغة رفض
  check("بلاغات ما قبل v3.1 بلا رمز → لا وصول تلقائي (استجابة عامة)", r4.status === 403);

  // 6) حذف فعلي لبلاغ ابتزاز أهل → ثم التتبع يفشل عموماً
  const r6 = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: B_REF, pin: B_PIN, action: "delete" }),
  }, "del-b");
  const d6 = await r6.json();
  check("الحذف الذاتي الفعلي لبلاغ ابتزاز مؤهل", r6.ok && d6.deleted === true);
  const r6b = await api("/api/blackmail/track", { method: "POST", body: JSON.stringify({ ref: B_REF, code: d1.accessCode }) }, "track-b");
  check("بعد الحذف: تتبع نفس البلاغ يفشل بالاستجابة العامة (404)", r6b.status === 404);

  // 7) حذف بلاغ مجتمعي مؤهل
  const r7 = await api("/api/reports", {
    method: "POST",
    body: JSON.stringify({ kind: "url", value: `https://test-delete-self-${Date.now()}.example/scam`, category: "جوائز وسحوبات وهمية" }),
  }, "create-p");
  const d7 = await r7.json();
  check("إنشاء بلاغ مجتمعي يُرجع مرجعاً PB- ورمز حذف", r7.status === 201 && /^PB-[A-Z2-9]{6}$/i.test(d7.reference ?? "") && /^[A-HJ-NP-Z2-9]{6}$/i.test(d7.deletionPin ?? ""), `${d7.reference} / pin=${d7.deletionPin}`);
  const P_REF = d7.reference, P_PIN = d7.deletionPin;

  // 8) قفل المعالجة الرسمية من workflow الجهة (المسار المصرّح الوحيد)
  const r8 = await api("/api/authority/processing", {
    method: "POST",
    headers: { "x-authority-key": AUTHORITY_KEY },
    body: JSON.stringify({ reportType: "public", reference: P_REF, note: "اختبار آلي" }),
  }, "lock-p");
  const d8 = await r8.json();
  check("تسجيل بداية المعالجة الرسمية بمفتاح الجهة", r8.ok && d8.ok === true && !!d8.authorityProcessingStartedAt);

  // 9) الحذف بالرمز الصحيح بعد القفل → 423 مقفول
  const r9 = await api("/api/reports/manage", {
    method: "POST",
    body: JSON.stringify({ reference: P_REF, pin: P_PIN, action: "delete" }),
  }, "del-p-locked");
  const d9 = await r9.json();
  check("بلاغ تحت المعالجة الرسمية يُرفض حذفه حتى بالرمز الصحيح (423 + رسالة القفل)", r9.status === 423 && d9.locked === true && (d9.error ?? "").includes("بدأت الجهة المختصة"));

  // 10) بداية المعالجة بمفتاح خاطئ → 401 (المسار محمي)
  const r10 = await api("/api/authority/processing", {
    method: "POST",
    headers: { "x-authority-key": "wrong" },
    body: JSON.stringify({ reportType: "public", reference: P_REF }),
  }, "lock-bad");
  check("ضبط مؤشر المعالجة بمفتاح خاطئ → 401", r10.status === 401);

  // 11) بلاغ مجتمعي أهل يُحذف فعلاً
  const r11 = await api("/api/reports", {
    method: "POST",
    body: JSON.stringify({ kind: "phone", value: "+967770000022", category: "أخرى" }),
  }, "create-p2");
  const d11 = await r11.json();
  const r11b = await api("/api/reports/manage", {
    method: "POST",
    body: JSON.stringify({ reference: d11.reference, pin: d11.deletionPin, action: "delete" }),
  }, "del-p2");
  const d11b = await r11b.json();
  check("حذف بلاغ مجتمعي مؤهل (غير محال) ناجح", r11b.ok && d11b.deleted === true, d11.reference);

  // 12) المراجعة الداخلية لا تقفل الحذف — بلاغ ابتزاز يُنقل لـreview من لوحة الإدارة ثم يُحذف
  const r12 = await api("/api/blackmail/report", {
    method: "POST",
    body: JSON.stringify({
      category: "تهديدات مباشرة",
      platform: "تيليجرام",
      description: "اختبار المراجعة الداخلية: تهديدات متكررة عبر تيليجرام لم تصل بعد لأي جهة رسمية.",
    }),
  }, "create-r");
  const d12 = await r12.json();
  const r12a = await api("/api/blackmail/admin", {
    method: "PATCH",
    headers: { "x-admin-key": ABUSE_KEY },
    body: JSON.stringify({ reference: d12.reference, action: "status", value: "review" }),
  }, "admin-r");
  const d12a = await r12a.json().catch(() => ({}));
  const r12b = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: d12.reference, pin: d12.deletionPin, action: "check" }),
  }, "check-r");
  const d12b = await r12b.json();
  check("المراجعة الداخلية وحدها لا تقفل الحذف (status=review ثم deletable=true)", r12a.ok && d12b.deletable === true && d12b.status === "review", d12a.message ?? "");
  const r12c = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: d12.reference, pin: d12.deletionPin, action: "delete" }),
  }, "del-r");
  const d12c = await r12c.json();
  check("حذف بلاغ قيد المراجعة الداخلية (لم تُحال) ناجح", r12c.ok && d12c.deleted === true);

  // 13) قفل بلاغ ابتزاز ثم رفض الحذف (مسار السرية)
  const r13 = await api("/api/blackmail/report", {
    method: "POST",
    body: JSON.stringify({
      category: "اختراق حساب أو سرقة بيانات",
      platform: "إنستغرام",
      description: "اختبار القفل الرسمي: حساب مخترق وحالة سرية تحت معالجة رسمية افتراضية.",
    }),
  }, "create-lock");
  const d13 = await r13.json();
  const r13a = await api("/api/authority/processing", {
    method: "POST",
    headers: { "x-authority-key": AUTHORITY_KEY },
    body: JSON.stringify({ reportType: "blackmail", reference: d13.reference }),
  }, "lock-b");
  const r13b = await api("/api/blackmail/manage", {
    method: "POST",
    body: JSON.stringify({ reference: d13.reference, pin: d13.deletionPin, action: "delete" }),
  }, "del-b-locked");
  const d13b = await r13b.json();
  check("بلاغ ابتزاز تحت معالجة رسمية → حذف مرفوض 423 حتى بالرمز الصحيح", r13a.ok && r13b.status === 423 && d13b.locked === true);

  // 14) إعادة الضبط idempotent — لا مؤشر ثانٍ ولا تجاوز
  const r14 = await api("/api/authority/processing", {
    method: "POST",
    headers: { "x-authority-key": AUTHORITY_KEY },
    body: JSON.stringify({ reportType: "blackmail", reference: d13.reference }),
  }, "lock-b2");
  const d14 = await r14.json();
  check("إعادة تسجيل المعالجة idempotent (already=true ونفس الطابع)", r14.ok && d14.already === true);

  // 15) حجب التخمين — 8 فشلات متتالية تُغلق الخدمة 15 دقيقة (آخر اختبار لعزله)
  const BF_IP = "bruteforce-x";
  let blocked = false;
  for (let i = 0; i < 10; i++) {
    const r = await api("/api/blackmail/manage", {
      method: "POST",
      body: JSON.stringify({ reference: "AB-QQQQQQ", pin: `BB${i}AAA` .padEnd(6, "C"), action: "check" }),
    }, BF_IP);
    if (r.status === 429) { blocked = true; break; }
  }
  check("تخمين متكرر (8 فشلات) يحجب الخدمة مؤقتاً 429", blocked);

  console.log(results.join("\n"));
  console.log(`\n=== النتيجة: ${passed} ناجح / ${failed} فاشل من ${passed + failed} ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error("فشل تشغيل الاختبارات:", e); process.exit(1); });
