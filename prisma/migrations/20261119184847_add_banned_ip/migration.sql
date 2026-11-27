-- CreateTable
CREATE TABLE "BannedIP" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ipHash" TEXT NOT NULL,
    "ipEnc" TEXT,
    "ipMask" TEXT,
    "reason" TEXT NOT NULL DEFAULT 'Admin Ban',
    "bannedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME,
    "bannedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "BannedIP_ipHash_key" ON "BannedIP"("ipHash");

-- CreateIndex
CREATE INDEX "BannedIP_expiresAt_idx" ON "BannedIP"("expiresAt");
