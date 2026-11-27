-- v3.5.1 — منع تكرار البلاغ: بصمة هوية+محتوى (هاش لا عكسية — بلا IP خام)
-- إضافي بالكامل: البلاغات القائمة تبقى كما هي ببصمة فارغة (لا dedupe رجعية)

ALTER TABLE "BlackmailReport" ADD COLUMN "contentHash" TEXT;
CREATE INDEX "BlackmailReport_contentHash_createdAt_idx" ON "BlackmailReport"("contentHash", "createdAt");
