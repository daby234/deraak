/**
 * تحميل الصور الرمزية الحقيقية لحسابات درعك الموثقة واستضافتها محلياً.
 *
 * المصدر: unavatar.io (يجلب صورة الملف الشخصي من المنصة نفسها).
 *  - صفوف twitter/tiktok/youtube → موفّر المنصة نفسها مباشرة
 *  - صفوف instagram → unavatar أوقف موفّر instagram المجاني (EPRO خطة Pro)،
 *    لذا تُجلب الصورة من حساب صاحب الحساب المتطابق المعرّف على X (cristiano،
 *    netflix، nike، instagram — كلها حسابات رسمية موثّقة بنفس المعرّف)
 *
 * الإخراج: public/avatars/{platform}/{username}.jpg (username كما في القاعدة)
 * التحقق: توقيع JPEG/PNG/WebP + حجم > 1KB، وإلا يُحذف ويُسجل فشلاً.
 */
import { mkdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";

const DB_ACCOUNTS = [
  "instagram cristiano",
  "instagram instagram",
  "instagram netflix",
  "instagram nike",
  "tiktok charlidamelio",
  "tiktok khaby.lame",
  "tiktok tiktok",
  "twitter elonmusk",
  "twitter google",
  "twitter microsoft",
  "twitter twitter",
  "youtube mrbeast",
  "youtube pewdiepie",
  "youtube youtube",
];

/** خريطة منصة الصف ← موفّر unavatar لجلب الصورة */
function providerFor(platform) {
  // instagram غير متاح مجاناً في unavatar → نستخدم حساب X المتطابق للشخصيات/العلامات الشهيرة
  return platform === "instagram" ? "twitter" : platform;
}

function sniffImage(buf) {
  if (buf.length < 1024) return false;
  const sig = (i, s) => s.every((b, k) => buf[i + k] === b);
  return (
    sig(0, [0xff, 0xd8, 0xff]) || // JPEG
    sig(0, [0x89, 0x50, 0x4e, 0x47]) || // PNG
    (sig(0, [0x52, 0x49, 0x46, 0x46]) && sig(8, [0x57, 0x45, 0x42, 0x50])) || // WebP
    sig(0, [0x47, 0x49, 0x46]) // GIF
  );
}

const outDir = path.join(process.cwd(), "public", "avatars");
await mkdir(outDir, { recursive: true });

const results = [];
for (const row of DB_ACCOUNTS) {
  const [platform, username] = row.split(" ");
  const provider = providerFor(platform);
  const url = `https://unavatar.io/${provider}/${encodeURIComponent(username)}?fallback=false`;
  const file = path.join(outDir, platform, `${username}.jpg`);
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!sniffImage(buf)) throw new Error(`ليست صورة صالحة (${buf.length}B)`);
    await writeFile(file, buf);
    results.push(`✅ ${platform}/${username} ← ${provider} (${(buf.length / 1024).toFixed(1)}KB)`);
  } catch (e) {
    await unlink(file).catch(() => {});
    results.push(`❌ ${platform}/${username} ← ${provider}: ${e.message}`);
  }
}

console.log(results.join("\n"));
const ok = results.filter((r) => r.startsWith("✅")).length;
console.log(`\nالنتيجة: ${ok}/${DB_ACCOUNTS.length} صورة محمّلة`);
