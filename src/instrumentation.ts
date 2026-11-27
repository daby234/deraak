/**
 * instrumentation.ts — v3.4.5: تحقق إعداد النشر عند الإقلاع — لا قيم جلسة في المصدر.
 *
 * الدرس المُستخلص من حادثة «طلب مرفوض» (2026-11-22/23): المنصة قد تعيد ضبط .env
 * وتُقلع التطبيق مباشرة عبر server.js بلا سكربت — فيفقد فحص CSRF مرجع الأصل
 * ويتعطل استخراج IP. كان الإصلاح القديم يثبت قيم جلسة معينة في المصدر (نطاق معاينة
 * + عدد وكلاء) — قيم جلسة لا تنتمي للمصدر. v3.4.5 يزيلها كلياً:
 *
 * - كل الإعداد يمر من بيئة النشر (.env / سكربت الإقلاع / البيئة الصادرة).
 * - الافتراض الوحيد المتبقي: طوبولوجيا «وكيل أمامي واحد» عند غياب أي إعداد ثقة
 *   في الإنتاج — افتراض طوبولوجيا موثق وغير سري يمنع تكرار حادثة IP-unknown؛
 *   ويُعلن بصدق في رسالة الإقلاع أنه افتراض وليس إعداداً صريحاً.
 * - validateDeployConfig يفحص كل شيء عند الإقلاع ويطبع مشاكل/ملاحظات تشخيصية
 *   بأسماء المتغيرات حصراً — لا قيم أسرار ولا نطاقات سرية في المخرجات.
 * - خلفية الحد من المعدل غير المهيأة في الإنتاج تفشل مغلقاً على المسارات
 *   المتميزة (503) عبر rate-limit.ts — لا انزلاق صامت لعدّاد لكل عملية.
 */
export async function register(): Promise<void> {
  // إعدادات الملفات وثقة الوكيل خاصة بخادم Node؛ لا تُحمّل في حزمة Edge.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { validateDeployConfig, applyDeployEnvFile } = await import("@/lib/auth/deploy-config");
  // v3.4.6 — ملف النشر الخادمي الدائم يملأ الفراغات فقط (بيئة المعاينة تعيد
  // كتابة .env عند كل إقلاع حاوية — حادثة موثقة من v3.4.1 تكررت)؛ أي قيمة
  // خارجية صريحة تبقى الأعلى دائماً.
  const filled = applyDeployEnvFile();
  if (filled > 0) {
    console.warn(`[deploy-config] filled ${filled} missing deployment var(s) from the configured server-only deployment file`);
  }
  if (process.env.NODE_ENV === "production" && !process.env.TRUSTED_PROXY_COUNT && !process.env.TRUSTED_PROXIES) {
    process.env.TRUSTED_PROXY_COUNT = "1";
  }
  const report = validateDeployConfig();
  for (const p of report.problems) console.error(`[deploy-config] مشكلة إعداد نشر: ${p}`);
  for (const n of report.notes) console.warn(`[deploy-config] ${n}`);
}
