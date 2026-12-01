-- Additive and opt-in. Existing owner accounts and sessions are retained.
ALTER TABLE "OwnerAccount" ADD COLUMN "totpSecretEnc" TEXT;
ALTER TABLE "OwnerAccount" ADD COLUMN "totpEnabledAt" DATETIME;
ALTER TABLE "OwnerAccount" ADD COLUMN "totpLastStep" INTEGER;
ALTER TABLE "OwnerAccount" ADD COLUMN "totpFailCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "OwnerAccount" ADD COLUMN "totpLockUntil" DATETIME;
ALTER TABLE "OwnerSession" ADD COLUMN "mfaVerifiedAt" DATETIME;

CREATE TABLE "OwnerBackupCode" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "ownerId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "usedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OwnerBackupCode_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "OwnerAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OwnerBackupCode_codeHash_key" ON "OwnerBackupCode"("codeHash");
CREATE INDEX "OwnerBackupCode_ownerId_idx" ON "OwnerBackupCode"("ownerId");
