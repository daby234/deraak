/**
 * اختبارات وحدة لمعالجة IP عبر ipaddr.js — تُشغَّل مباشرة:
 *   bun scripts/ip-units.ts
 * تغطي: وضع العدّاد (TRUSTED_PROXY_COUNT)، وضع CIDR (TRUSTED_PROXIES)،
 * تطبيع IPv4-mapped، رفض الإدخال التالف/المزروع، والأقنعة الافتراضية.
 * clientIpFrom يقرأ البيئة عند كل استدعاء — نبدّلها بين الحالات بأمان.
 */
import { clientIpFrom, getIP, maskIp } from "../src/lib/auth/ip";

let passed = 0;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} — فعلي: ${String(actual)} | متوقع: ${String(expected)}`);
  }
}

function reqWith(xff?: string): Request {
  return new Request("https://deraak.test/api/x", {
    headers: xff ? { "x-forwarded-for": xff } : {},
  });
}

function setEnv(count?: string, proxies?: string) {
  if (count === undefined) delete process.env.TRUSTED_PROXY_COUNT;
  else process.env.TRUSTED_PROXY_COUNT = count;
  if (proxies === undefined) delete process.env.TRUSTED_PROXIES;
  else process.env.TRUSTED_PROXIES = proxies;
}

console.log("═══ وضع العدّاد TRUSTED_PROXY_COUNT ═══");
setEnv("0");
check("بلا وكلاء موثوقين → unknown رغم وجود الترويسة", clientIpFrom(reqWith("1.2.3.4")), "unknown");
setEnv("1");
check("وكيل واحد → أول مدخل", clientIpFrom(reqWith("1.2.3.4")), "1.2.3.4");
setEnv("2");
check("وكيلان → يُتخلص من الوكيل الداخلي", clientIpFrom(reqWith("1.2.3.4, 10.0.0.9")), "1.2.3.4");
setEnv("1");
check("IPv4-mapped تُطبَّع إلى IPv4", clientIpFrom(reqWith("::ffff:41.23.9.9")), "41.23.9.9");
check("مدخل تالف → unknown (لا regex عمياء)", clientIpFrom(reqWith("not-an-ip")), "unknown");
check("بلا ترويسة → unknown", clientIpFrom(reqWith()), "unknown");

console.log("═══ وضع CIDR TRUSTED_PROXIES ═══");
setEnv(undefined, "10.0.0.0/8,192.168.0.0/16");
check("العميل خارج النطاقات بعد تجاوز الوكيل الموثوق", clientIpFrom(reqWith("41.23.9.9, 10.0.0.9")), "41.23.9.9");
check("كل السلسلة وكلاء موثوقون → unknown", clientIpFrom(reqWith("10.0.0.9")), "unknown");
check("النطاق الموثوق الثاني يُتجاوز كوكيل فعلاً", clientIpFrom(reqWith("41.1.1.1, 192.168.5.5, 10.0.0.1")), "41.1.1.1");
check("mapped داخل سلسلة CIDR يُطبَّع", clientIpFrom(reqWith("::ffff:41.1.2.3, 10.0.0.9")), "41.1.2.3");
check("ترويسة مزروعة بعنصر تالف تُبطئ الكل", clientIpFrom(reqWith("1.2.3.4, injected, 10.0.0.9")), "unknown");
check("أقصى اليمين خارج نطاقاتنا = عميل مباشر (لا تتجاوزه — proxy-addr)",
  clientIpFrom(reqWith("41.4.4.4, 2001:db8::1")), "2001:db8::1");
setEnv(undefined, "10.0.0.0/8");
check("مطابقة /8 الدقيقة", clientIpFrom(reqWith("41.23.9.9, 10.9.9.9")), "41.23.9.9");
check("11.x ليس وكيلاً موثوقاً فلا يُرى ما قبله (سلامة الحدود)",
  clientIpFrom(reqWith("41.23.9.9, 11.9.9.9")), "11.9.9.9");

console.log("═══ الأقنعة الافتراضية maskIp ═══");
check("IPv4 → أول مكوّنين", maskIp("41.23.9.9"), "41.23.•.•");
check("mapped → قناع IPv4 بعد التطبيع", maskIp("::ffff:41.23.9.9"), "41.23.•.•");
check("IPv6 → بادئة /64", maskIp("2001:db8:1:2:3:4:5:6"), "2001:db8:1::/64");
check("null → غير معروف", maskIp(null), "غير معروف");
check("نص تالف → غير معروف (لا يُعرض خاماً)", maskIp("garbage!!"), "غير معروف");
check("unknown → غير معروف", maskIp("unknown"), "غير معروف");

console.log("═══ getIP — الواجهة الموحدة فوق الخوارزمية المدققة ═══");
setEnv("1");
check("getIP ترفض الانتحال من أقصى اليسار (الحرفية تقبله)", getIP(reqWith("6.6.6.6, 41.1.1.1")), "41.1.1.1");
check("getIP مدخل تالف → unknown بلا استثناء (الحرفية ترمي)", getIP(reqWith("garbage!!")), "unknown");
check("getIP بلا ترويسات → unknown (لا 127.0.0.1 زوراً)", getIP(reqWith()), "unknown");
check("getIP تطبع mapped لمطابقة بصمة الحظر", getIP(reqWith("::ffff:41.23.9.9")), "41.23.9.9");
check("getIP تقبل Headers مجردة — مسار Server Action عبر next/headers", getIP(new Headers({ "x-forwarded-for": "6.6.6.6, 41.1.1.1" })), "41.1.1.1");
check("getIP مع Headers فارغة → unknown", getIP(new Headers()), "unknown");

setEnv("1"); // إعادة البيئة الافتراضية للنشر (كما في .env)

console.log(`\n═══ النتيجة: ${passed} ناجح / ${failed} فاشل ═══`);
if (failed > 0) process.exitCode = 1;
