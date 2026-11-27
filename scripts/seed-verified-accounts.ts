/**
 * تهيئة جدول الحسابات الرسمية الموثقة (VerifiedAccount)
 * البيانات من القائمة الوهمية في الكود الأصلي المرسل من المستخدم.
 * سكربت آمن للتكرار (upsert) — يمكن تشغيله عدة مرات دون تكرار الصفوف.
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const VERIFIED_ACCOUNTS: Array<{
  platform: string;
  username: string;
  displayName: string;
}> = [
  // انستقرام
  { platform: "instagram", username: "cristiano", displayName: "Cristiano Ronaldo" },
  { platform: "instagram", username: "nike", displayName: "Nike" },
  { platform: "instagram", username: "netflix", displayName: "Netflix" },
  // إكس (تويتر)
  { platform: "twitter", username: "elonmusk", displayName: "Elon Musk" },
  { platform: "twitter", username: "google", displayName: "Google" },
  { platform: "twitter", username: "microsoft", displayName: "Microsoft" },
  // تيك توك
  { platform: "tiktok", username: "charlidamelio", displayName: "Charli D'Amelio" },
  { platform: "tiktok", username: "khaby.lame", displayName: "Khabane Lame" },
  // يوتيوب
  { platform: "youtube", username: "mrbeast", displayName: "MrBeast" },
  { platform: "youtube", username: "pewdiepie", displayName: "PewDiePie" },
];

async function main() {
  const before = await db.verifiedAccount.count();
  for (const acc of VERIFIED_ACCOUNTS) {
    await db.verifiedAccount.upsert({
      where: {
        platform_username: { platform: acc.platform, username: acc.username },
      },
      update: { displayName: acc.displayName },
      create: {
        platform: acc.platform,
        username: acc.username.toLowerCase(),
        displayName: acc.displayName,
        source: "OsraWorm Internal DB",
      },
    });
  }
  const after = await db.verifiedAccount.count();
  console.log(
    `✅ التهيئة اكتملت: ${after - before} حساب جديد، ${VERIFIED_ACCOUNTS.length - (after - before)} كان موجوداً — الإجمالي: ${after} حساب موثق`
  );
}

main()
  .catch((e) => {
    console.error("❌ فشلت التهيئة:", e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
