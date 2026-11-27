-- v3.4.4 — ربط أحداث الاتصال بالمستخدم + قناع العرض المحفوظ
-- ترحيل إضافي آمن: عمودان قابلان للفراغ وفهرس — السجلات القديمة تبقى userId=null
-- وتُعرض بوسم «ربط قديم غير مؤكد» بدل ادعاء ربط غير موثوق عبر identifierHash.
ALTER TABLE "LoginAttempt" ADD COLUMN "userId" TEXT;
ALTER TABLE "LoginAttempt" ADD COLUMN "ipMask" TEXT;
CREATE INDEX "LoginAttempt_userId_createdAt_idx" ON "LoginAttempt"("userId", "createdAt");
