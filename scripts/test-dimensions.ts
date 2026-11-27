/**
 * اختبار مباشر لمحرك الفحص مع تفصيل الأبعاد الثلاثة الجديد
 * — نفس رابط المستخدم التجريبي من محرك Python: amtso.org/check-desktop-phishing-page/
 */
import { runAdvancedScan } from "@/lib/security/url-scanner";

const urls = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "https://www.amtso.org/check-desktop-phishing-page/", // رابط الاختبار من محرك المستخدم
      "https://www.wikipedia.org", // آمن متوقع
    ];

for (const u of urls) {
  console.log("\n════════════════════════════════════════════");
  console.log("URL:", u);
  const r = await runAdvancedScan(u);
  console.log(`score=${r.score}/100 tier=${r.tier} verdict=${r.verdict}`);
  console.log("dimensions:", JSON.stringify(r.dimensions));
  for (const t of r.tests) {
    console.log(`  [${t.status.padEnd(7)}] ${t.id.padEnd(14)} ${t.weight}/${t.maxWeight} — ${t.detail.slice(0, 100)}`);
  }
}
