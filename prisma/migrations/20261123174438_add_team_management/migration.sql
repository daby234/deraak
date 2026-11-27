-- AlterTable
ALTER TABLE "User" ADD COLUMN "promotedAt" DATETIME;

-- CreateTable
CREATE TABLE "TeamInvite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "targetUsername" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "resolvedAt" DATETIME,
    "acceptedByUserId" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "TeamInvite_tokenHash_key" ON "TeamInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "TeamInvite_status_createdAt_idx" ON "TeamInvite"("status", "createdAt");

-- CreateIndex
CREATE INDEX "TeamInvite_targetUsername_idx" ON "TeamInvite"("targetUsername");
