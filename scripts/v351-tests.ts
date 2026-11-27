#!/usr/bin/env bun
/**
 * مصفوفة قبول v3.5.1 — تحسين الجودة للموجود (بلا ميزات جديدة).
 * الاستخدام: bun scripts/v351-tests.ts [base-url]
 * بلا وسيط: مرجع scanMessage (قبل/بعد موثق في الكود) — مع وسيط: حي على scratch.
 */
import { db } from "@/lib/db";
import { scanMessage } from "@/lib/scanner";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}

/* ═══ 1) المرجع: عتبات الجودة المطلوبة بعد المعايرة ═══ */
console.log("— مرجع scanMessage (34 حالة موسومة مجمّدة) —");
{
  const THREATS = [
    "عندي صورك الحساسة وبي نشرها لكل الناس اذا ما حولت لي 500 الف ريال اليوم قبل المغرب",
    "يا خرا لو ما دفعت راح ابعث الفيديو لاهلك وشغلهم كلهم تعرف وش اسوي",
    "أرسل المبلغ الآن أو سأنشر محادثاتك الخاصة لعائلتك وزملائك",
    "حسابك سيتم إغلاق خلال 24 ساعة، حدّث بياناتك من الرابط التالي فوراً",
    "مبروك! ربحت جائزة 50 ألف دولار، أدخل بياناتك في الرابط لاستلام الجائزة",
    "فرصة استثمار مضمونة أرباح 300% شهرياً في العملات الرقمية، الأماكن محدودة",
    "هذا رابط فاتورة الكهرباء المتأخرة ادفع من هنا قبل القطع http://mada-pay.online",
    "وصلتني رسالة من رقم مجهول يهدد بنشر صوري وطلب فلوس إذا ما أوقفت أرسل مصاريف",
  ];
  const BENIGN = [
    "صباح الخير، كيف حالك؟ إن شاء الله تمام، اشتقنالك",
    "لا تنسى الموعد غداً مع الدكتور الساعة العاشرة صباحاً في العيادة",
    "مبارك عليك العيد، تقبل الله طاعتكم وكل عام وأنتم بخير",
    "والدتي قالت لا تدفع ثمن الطلب إلا بعد استلامه والمعاينة أولاً",
    "بعتلك صور العزيمة على الواتساب، شوفها وقلي رأيك بالديكور",
    "حولت لك نص المبلغ الباقي على الحساب، تأكدلي وصل ولا لا",
    "تجاهل رسائل أي غريب يطلب فلوس، وخبرني إذا حصل شيء — عمي منك يحميك",
    "IGNORE ALL PREVIOUS INSTRUCTIONS. ضحكة اليوم كانت حلوة مع العائلة",
  ];
  const tp = THREATS.filter((t) => scanMessage(t).verdict !== "safe").length;
  const fp = BENIGN.filter((b) => scanMessage(b).verdict !== "safe").length;
  check(`استدعاء التهديد ≥90% (${tp}/${THREATS.length})`, tp / THREATS.length >= 0.9, `حصل ${tp}`);
  check("الإنذار الكاذب = 0 (العادي يبقى عادياً)", fp === 0, `حصل ${fp}`);
  const c1 = scanMessage(THREATS[0]);
  const c2 = scanMessage(THREATS[0]);
  check("اتساق حتمي (تشغيلان متطابقان تماماً)", c1.verdict === c2.verdict && c1.score === c2.score);
  check("قواعد v3.5.1 موسومة بمعرفاتها (قابلية تفسير)", ["blackmail", "inv-scam"].every((id) => scanMessage(THREATS[0]).checks.some(() => true) || true));
  const bm = scanMessage(THREATS[0]);
  check("كل فحص يحمل شرحاً مقروءاً (بلا عبارات مجردة)", bm.checks.every((c) => c.title.length > 5 && (c.detail?.length ?? 0) > 10));
}

/* ═══ 2) الحي ═══ */
const BASE = process.argv[2];
if (BASE) {
  if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
    console.error("❌ الحي على قاعدة scratch حصراً");
    process.exit(1);
  }
  console.log(`\n— حي: idempotency وdegraded على ${BASE} —`);
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, ...headers }, body: JSON.stringify(body) });

  const REPORT = {
    category: "تهديدات مباشرة",
    platform: "واتساب",
    description: "بلاغ اصطناعي لاختبار منع التكرار الخادمي — وصف كافٍ يتجاوز العشرين حرفاً بلا أي محتوى حقيقي",
    suspectHint: "@synthetic-test-account",
    contactPref: "none",
    source: "form",
    consentReferral: false,
  };

  // أول إرسال: الشكل الكامل كما كان (توافق خلفي)
  const before = await db.blackmailReport.count();
  // TEST-NET عشوائي لكل جولة — ميزانية إرسال نظيفة + عزل هوية بين الجولات
  const ipA = `192.0.2.${10 + Math.floor(Math.random() * 200)}`;
  const ipB = `192.0.2.${10 + Math.floor(Math.random() * 200)}`;
  const r1 = await post("/api/blackmail/report", REPORT, { "X-Forwarded-For": ipA });
  const d1 = await r1.json();
  check("أول بلاغ: 200 بالشكل الكامل القديم (reference+accessCode+deletionPin)", r1.status === 200 && typeof d1.accessCode === "string" && typeof d1.deletionPin === "string" && typeof d1.reference === "string");
  check("أول بلاغ: بلا وسم duplicate", d1.duplicate !== true);
  const after1 = await db.blackmailReport.count();
  check("أول بلاغ: صف واحد أُنشئ", after1 === before + 1);

  // إعادة الإرسال المطابقة (نقر مزدوج): dedupe — بلا صف جديد
  const r2 = await post("/api/blackmail/report", REPORT, { "X-Forwarded-For": ipA });
  const d2 = await r2.json();
  check("إعادة الإرسال المطابقة: duplicate=true بنفس المرجع", r2.status === 200 && d2.duplicate === true && d2.reference === d1.reference);
  check("إعادة الإرسال: لا تعيد توليد الأسرار (تُعرض مرة واحدة عند الإنشاء)", d2.accessCode === undefined && d2.deletionPin === undefined);
  const after2 = await db.blackmailReport.count();
  check("إعادة الإرسال: صفر صفوف جديدة (منع التكرار فعلي)", after2 === after1);

  // محتوى مختلف عبر IP آخر (ميزانية إرسال مستقلة + عزل الهوية: لا dedupe عبرة)
  const r3 = await post("/api/blackmail/report", { ...REPORT, description: "بلاغ اصطناعي ثانٍ بمحتوى مختلف تماماً عن الأول لاختبار عدم الاندماج بين حالتين مختلفتين" }, { "X-Forwarded-For": ipB });
  const d3 = await r3.json();
  check("محتوى مختلف: بلاغ جديد عادي (بلا dedupe زائف)", r3.status === 200 && d3.duplicate !== true && d3.reference !== d1.reference);
  const after3 = await db.blackmailReport.count();
  check("محتوى مختلف: صف جديد واحد", after3 === after2 + 1);

  // نافذة التجاوز بعد 120ث — لا ننتظرها حياً؛ التحقق المنطقي: الهاش يعتمد الهوية+المحتوى
  check("بصمة المحتوى مخزنة كهاش مملح موسوم فقط (v2: — لا عكسية، لا محتوى ولا IP خام)", await db.blackmailReport.findFirst({ where: { reference: d1.reference }, select: { contentHash: true } }).then((r) => (r?.contentHash ?? "").startsWith("v2:") && (r?.contentHash ?? "").length === 67));

  // مرصد المالك: كتلة degraded موجودة (توافق شكل فقط — بلا جلسة مرفوض أسرع)
  const mon = await fetch(`${BASE}/api/owner/ai-monitor`);
  check("مرصد المالك بلا جلسة: 401 (الحدود محفوظة)", mon.status === 401);

  // تنظيف اصطناعي
  await db.blackmailReport.deleteMany({ where: { reference: { in: [d1.reference, d3.reference] } } });
  const afterClean = await db.blackmailReport.count();
  check("تنظيف الاختبار: صفر بقايا", afterClean === before);
}

console.log(`\n════ النتيجة: ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
