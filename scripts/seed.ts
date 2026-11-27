/**
 * سكربت تعبئة البيانات التجريبية لتطبيق «درعك»
 * أمثلة اصطناعية بالكامل لأغراض العرض والتجربة فقط.
 * التشغيل: bun scripts/seed.ts
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const REPORTS: Array<{
  kind: string;
  value: string;
  category: string;
  description: string;
  severity: string;
  reporter: string;
  daysAgo: number;
}> = [
  {
    kind: "url", value: "http://absher-verify.tk/update-info",
    category: "انتحال جهة حكومية",
    description: "وصلني رابط يطلب تحديث بياناتي عبر أبشر وطلب رقم الهوية ورمز التحقق",
    severity: "dangerous", reporter: "مستخدم #4182", daysAgo: 6,
  },
  {
    kind: "url", value: "https://alrajhi-wallet.xyz/login",
    category: "انتحال بنك أو محفظة",
    description: "صفحة دخول مزيفة لبنك الراجحي تطلب كلمة المرور ورمز OTP",
    severity: "dangerous", reporter: "مستخدم #7731", daysAgo: 5,
  },
  {
    kind: "url", value: "http://alrajhi-wallet.xyz/confirm",
    category: "انتحال بنك أو محفظة",
    description: "نفس النطاق المزيف لكن صفحة تأكيد التحويل",
    severity: "dangerous", reporter: "مستخدم #1092", daysAgo: 4,
  },
  {
    kind: "url", value: "https://stcpay-verify.click/wallet",
    category: "انتحال بنك أو محفظة",
    description: "تقول إن محفظة stc pay متوقفة وتطلب إعادة التفعيل ببيانات البطاقة",
    severity: "dangerous", reporter: "مستخدم #5590", daysAgo: 4,
  },
  {
    kind: "url", value: "http://stc-billing.top/pay-now",
    category: "انتحال شركة اتصالات أو شركة",
    description: "فاتورة مزعومة غير مسددة مع تهديد بقطع الخدمة",
    severity: "dangerous", reporter: "مستخدم #3364", daysAgo: 3,
  },
  {
    kind: "url", value: "http://stc-billing.top/invoice-check",
    category: "انتحال شركة اتصالات أو شركة",
    description: "رابط آخر من نفس المصدر لفحص فاتورة وهمية",
    severity: "dangerous", reporter: "مستخدم #8827", daysAgo: 2,
  },
  {
    kind: "url", value: "http://aramex-customsfee.buzz/track",
    category: "شحن ورسوم وهمية",
    description: "تدعي رسوم جمركية على شحنة مع طلب دفع فوري",
    severity: "dangerous", reporter: "مستخدم #6145", daysAgo: 2,
  },
  {
    kind: "url", value: "https://winner-prize2026.xyz/claim",
    category: "جوائز وسحوبات وهمية",
    description: "جائزة 25000 ريال من سحب لم أشارك فيه أصلاً",
    severity: "dangerous", reporter: "مستخدم #2248", daysAgo: 1,
  },
  {
    kind: "url", value: "http://refund-saad.ml/refund-bank",
    category: "استرداد مبالغ كاذب",
    description: "استرداد مبالغ بنكية زائفة مقابل دفع رسوم صغيرة مقدماً",
    severity: "suspicious", reporter: "مستخدم #9713", daysAgo: 1,
  },
  {
    kind: "url", value: "https://bit.ly/3xR2pQz",
    category: "شحن ورسوم وهمية",
    description: "رابط مختصر وصله واتساب عن شحنة متوقفة",
    severity: "suspicious", reporter: "مستخدم #3310", daysAgo: 5,
  },
  {
    kind: "phone", value: "+966500000000",
    category: "جوائز وسحوبات وهمية",
    description: "يتصل مدعياً أنني فزت بسحب ويطلب بيانات بطاقة لتحويل الجائزة",
    severity: "dangerous", reporter: "مستخدم #6721", daysAgo: 6,
  },
  {
    kind: "phone", value: "+966500000000",
    category: "انتحال بنك أو محفظة",
    description: "نفس الرقم يتصل منتظراً موظف بنك ويطلب رمز التحقق",
    severity: "dangerous", reporter: "مستخدم #8129", daysAgo: 3,
  },
  {
    kind: "phone", value: "+966500000000",
    category: "عروض وخصومات مزيفة",
    description: "عروض وهمية لتعويضات مواقع إلكترونية",
    severity: "dangerous", reporter: "مستخدم #2058", daysAgo: 1,
  },
  {
    kind: "phone", value: "+870776514923",
    category: "أخرى",
    description: "مكالمات دولية غريبة من رمز نادر تعيد التوجيه لرقم آخر",
    severity: "suspicious", reporter: "مستخدم #4407", daysAgo: 4,
  },
  {
    kind: "phone", value: "+966533334444",
    category: "استرداد مبالغ كاذب",
    description: "رسائل واتساب عن استرداد أموال مقابل رسوم",
    severity: "suspicious", reporter: "مستخدم #1563", daysAgo: 2,
  },
  {
    kind: "message", value: "مبروك! فزت بجائزة 25000 ريال من سحب stc السنوي",
    category: "جوائز وسحوبات وهمية",
    description: "رسالة جائزة وهمية باسم stc مع رابط داخلها",
    severity: "dangerous", reporter: "مستخدم #9034", daysAgo: 3,
  },
  {
    kind: "message", value: "تم إيقاف حسابك البنكي بسبب نشاط مشبوه، حدّث بياناتك فوراً",
    category: "انتحال بنك أو محفظة",
    description: "رسالة تصيد تنتحل بنك الراجحي بتهديد إيقاف الحساب",
    severity: "dangerous", reporter: "مستخدم #6118", daysAgo: 2,
  },
  {
    kind: "message", value: "طلبك متوقف في الجمارك، ادفع رسوم التخليع 12 ريال فقط",
    category: "شحن ورسوم وهمية",
    description: "نصب شحن معروف بمبالغ صغيرة يجمع بيانات البطاقات",
    severity: "suspicious", reporter: "مستخدم #2764", daysAgo: 1,
  },
];

function randomVerdict(bias: number): "safe" | "suspicious" | "dangerous" {
  const r = Math.random();
  if (r < bias) return "dangerous";
  if (r < bias + 0.32) return "suspicious";
  return "safe";
}

const KINDS = ["url", "phone", "message"] as const;
const SAMPLE_VALUES: Record<string, string[]> = {
  url: ["https://example-shop.com/sale", "http://free-gifts.click/win", "https://bit.ly/8kQ2mZ1"],
  phone: ["+966551234567", "+966501112222", "+870776514923"],
  message: ["رسالة تحديث بيانات", "رسالة جائزة وهمية", "رسالة شحنة متوقفة"],
};

async function main() {
  console.log("🧹 تنظيف البيانات السابقة...");
  await db.checkLog.deleteMany();
  await db.threatReport.deleteMany();

  console.log("🚨 إدخال البلاغات التجريبية...");
  for (const r of REPORTS) {
    const createdAt = new Date(Date.now() - r.daysAgo * 24 * 3600 * 1000 - Math.random() * 8 * 3600 * 1000);
    await db.threatReport.create({
      data: {
        kind: r.kind, value: r.value, category: r.category,
        description: r.description, severity: r.severity,
        reporter: r.reporter, createdAt,
      },
    });
  }

  console.log("📊 إدخال سجل الفحوصات التجريبية لآخر 7 أيام...");
  const kindsCount = { url: 0, phone: 0, message: 0 };
  for (let i = 0; i < 90; i++) {
    const kind = KINDS[Math.floor(Math.random() * KINDS.length)];
    kindsCount[kind]++;
    const verdict = randomVerdict(0.3);
    const score =
      verdict === "dangerous" ? 65 + Math.floor(Math.random() * 30)
      : verdict === "suspicious" ? 30 + Math.floor(Math.random() * 30)
      : Math.floor(Math.random() * 25);
    const createdAt = new Date(Date.now() - Math.random() * 7 * 24 * 3600 * 1000);
    await db.checkLog.create({
      data: {
        kind,
        value: SAMPLE_VALUES[kind][Math.floor(Math.random() * 3)].slice(0, 200),
        verdict,
        score,
        createdAt,
      },
    });
  }

  const reports = await db.threatReport.count();
  const logs = await db.checkLog.count();
  console.log(`✅ تم: ${reports} بلاغاً و ${logs} سجل فحص (روابط: ${kindsCount.url}، أرقام: ${kindsCount.phone}، رسائل: ${kindsCount.message})`);
}

main()
  .catch((e) => {
    console.error("❌ فشل التعبئة:", e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
