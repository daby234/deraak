CREATE TABLE "SubmissionReceipt" (
    "keyHash" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "reference" TEXT,
    "receiptJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL
);
CREATE INDEX "SubmissionReceipt_expiresAt_idx" ON "SubmissionReceipt"("expiresAt");
CREATE INDEX "SubmissionReceipt_reference_idx" ON "SubmissionReceipt"("reference");
