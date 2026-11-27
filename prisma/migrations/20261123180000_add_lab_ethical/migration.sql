-- v3.4.3 — مختبر الأمن الأخلاقي: تحقق ملكية النطاق + سجل أحداث الحدث
CREATE TABLE "LabVerification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "domain" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "method" TEXT,
    "requesterIpHash" TEXT,
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "verifiedAt" DATETIME,
    "lastUsedAt" DATETIME
);
CREATE UNIQUE INDEX "LabVerification_domain_status_token_key" ON "LabVerification"("domain", "status", "token");
CREATE INDEX "LabVerification_domain_status_idx" ON "LabVerification"("domain", "status");
CREATE INDEX "LabVerification_expiresAt_idx" ON "LabVerification"("expiresAt");

CREATE TABLE "LabEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "domain" TEXT,
    "outcome" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "LabEvent_createdAt_idx" ON "LabEvent"("createdAt");
