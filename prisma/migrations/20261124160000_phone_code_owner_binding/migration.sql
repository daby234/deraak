-- v3.6.1 — ربط رمز توثيق الهاتف بمالك الطلب (الحساب + الرقم المطلوب توثيقه)
-- إضافة أعمدة/فهارس فقط: الصفوف القديمة تبقى بياناتها كما هي (userId = NULL).
-- ملاحظة SQLite: قيد المفتاح الأجنبي للعمود المضاف يُطبَّق عبر Prisma Client
-- (SQLite لا يدعم إضافة FOREIGN KEY بـ ALTER) — السلامة المرجعية عند العميل.
ALTER TABLE "VerificationCode" ADD COLUMN "userId" TEXT;
CREATE INDEX "VerificationCode_purpose_userId_idx" ON "VerificationCode"("purpose", "userId");
-- التراجع: DROP INDEX ثم ALTER TABLE ... DROP COLUMN (أو استعادة نسخة ما قبل الترحيل).
