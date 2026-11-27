-- v3.4.6 — خصوصية سجل الفحوصات + تشفير الأدلة في التخزين
--
-- CheckLog: عمودا خلاصة بنائية وانتهاء احتفاظ (إضافيان قابلان للفراغ)، ثم
-- تنقية الصفوف القديمة حصراً على المحتوى الحساس:
--   * kind='message': لا يبقى أي حرف من الرسالة — وصف عام + خلاصة طولية فقط
--     (لا حذف للصف: الإحصائيات والحكم والدرجة تبقى كاملة).
--   * kind='phone': قناع آخر 4 أرقام حصراً.
--   * kind='url': المضيف (host) حصراً — المسار/الاستعلام/البيانات الدخول تُسقط.
-- EvidenceFile: عمود نسخة تشفير encVersion — الصفوف القديمة تبقى 0 (نصية)
-- وتُشفَّر لاحقاً بالسكربت الموثق v346-migrate-evidence.ts بنسخة احتياطية
-- وتحقق حفظ بايتات — لا تحويل صامت من الترحيل SQL.

ALTER TABLE "CheckLog" ADD COLUMN "summary" TEXT;
ALTER TABLE "CheckLog" ADD COLUMN "expiresAt" DATETIME;
ALTER TABLE "EvidenceFile" ADD COLUMN "encVersion" INTEGER NOT NULL DEFAULT 0;

-- تنقية الرسائل: استبدال المحتوى بوصف عام وخلاصة طولية (بلا أي محتوى)
UPDATE "CheckLog"
SET "value" = 'رسالة محلَّلة — المحتوى محفوظ محلياً على جهاز صاحبه حصراً',
    "summary" = '{"type":"message-legacy","chars":' || length("value") || '}'
WHERE kind = 'message'
  AND "value" NOT LIKE 'رسالة محلَّلة — %';

-- تنقية الأرقام: آخر 4 أرقام ظاهرة فقط (الأقصر من 5 → قناع كامل)
UPDATE "CheckLog"
SET "value" = CASE
  WHEN length("value") > 4 THEN '••••••' || substr("value", -4)
  ELSE '••••••••••'
END
WHERE kind = 'phone'
  AND "value" NOT LIKE '••••••%';

-- تنقية الروابط: المضيف حصراً (إسقاط scheme ومسار واستعلام وبيانات دخول)
UPDATE "CheckLog"
SET "value" = lower(
  CASE
    WHEN instr("value", '://') > 0 THEN
      CASE
        WHEN instr(substr("value", instr("value", '://') + 3), '/') > 0 THEN
          substr(substr("value", instr("value", '://') + 3), 1,
                 instr(substr("value", instr("value", '://') + 3), '/') - 1)
        ELSE substr("value", instr("value", '://') + 3)
      END
    ELSE
      CASE
        WHEN instr("value", '/') > 0 THEN substr("value", 1, instr("value", '/') - 1)
        ELSE "value"
      END
  END
)
WHERE kind = 'url'
  AND ("value" LIKE '%/%' OR "value" LIKE '%?%' OR "value" LIKE '%://%');

-- احتفاظ: الصفوف القديمة تحصل على انتهاء من تاريخ إنشائها + 30 يوماً
-- (قد تكون منقضية أصلاً — تُحذف خاملًا عند أول لمسة، حذف حقيقي لا وسم)
UPDATE "CheckLog"
SET "expiresAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "createdAt", '+30 days')
WHERE "expiresAt" IS NULL;
