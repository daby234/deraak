-- v3.4.5 — ربط الدعوة بحساب مستهدف موجود (إثبات هوية بالمعرف الداخلي الثابت)
--
-- الخلفية: targetUsername وحده ليس إثباتاً لصاحب الدعوة (حجز اسم ≠ ملكية هوية)،
-- وكان مسار «الدعوة قبل التسجيل» يسمح بمنح دور لحساب لم يثبت وجوداً موثوقاً
-- وقت الإنشاء. من v3.4.5: الدعوة تتطلب حساباً موجوداً ونشطاً وتُخزَّن
-- targetUserId، والقبول يتحقق من جلسة المستخدم المطابق للمعرف الداخلي.
--
-- معالجة الدعوات القديمة (مترحلة، موثقة، بلا تفويض تلقائي غير موثوق):
-- 1) الدعوات المعلقة لحساب موجود فعلاً بنفس المعرف (مطابقة غير حساسة لحالة
--    الأحرف): يُربط ربطاً موثقاً — المعرف الداخلي يُقرأ من جدول User نفسه.
-- 2) الدعوات المعلقة بلا حساب مستهدف: تُلغى صراحةً (cancelled) — لا منح دور
--    لحساب غير مثبت الهوية. المالك يعيد إصدارها بعد إنشاء الحساب؛ الرموز
--    القديمة تموت (القيمة الخام لم تكن مخزنة أصلاً — sha256 حصراً).
-- 3) الدعوات غير المعلقة (accepted/cancelled/expired) تبقى كما هي للتوثيق.

ALTER TABLE "TeamInvite" ADD COLUMN "targetUserId" TEXT;
CREATE INDEX "TeamInvite_targetUserId_idx" ON "TeamInvite"("targetUserId");

UPDATE "TeamInvite"
SET "targetUserId" = (
  SELECT u."id" FROM "User" u
  WHERE lower(u."username") = lower("TeamInvite"."targetUsername")
  LIMIT 1
)
WHERE "status" = 'pending'
  AND EXISTS (
    SELECT 1 FROM "User" u
    WHERE lower(u."username") = lower("TeamInvite"."targetUsername")
  );

UPDATE "TeamInvite"
SET "status" = 'cancelled',
    "resolvedAt" = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE "status" = 'pending'
  AND "targetUserId" IS NULL;
