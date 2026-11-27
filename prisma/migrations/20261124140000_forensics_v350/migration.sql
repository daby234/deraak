-- v3.5.0 — الجنائية الرقمية: سلامة بالبصمة وسلسلة عهدة وخط زمني
-- إضافي بالكامل: لا تحويل لبيانات قائمة — أدلة v3.4.6 المشفرة تبقى كما هي،
-- وsha256/metaJson للصفوف القديمة تبقى فارغة (تُعرض «غير محسوب» بصدق — لا
-- إعادة حساب زائفة لبايتات لم تُقَس وقت الاستلام).

ALTER TABLE "EvidenceFile" ADD COLUMN "sha256" TEXT;
ALTER TABLE "EvidenceFile" ADD COLUMN "metaJson" TEXT;

CREATE TABLE "EvidenceCustodyEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "evidenceId" TEXT NOT NULL,
    "vaultKeyHash" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "EvidenceCustodyEvent_evidenceId_createdAt_idx" ON "EvidenceCustodyEvent"("evidenceId", "createdAt");
CREATE INDEX "EvidenceCustodyEvent_vaultKeyHash_createdAt_idx" ON "EvidenceCustodyEvent"("vaultKeyHash", "createdAt");

CREATE TABLE "ForensicTimelineEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vaultKeyHash" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'user',
    "evidenceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ForensicTimelineEvent_vaultKeyHash_occurredAt_idx" ON "ForensicTimelineEvent"("vaultKeyHash", "occurredAt");
