-- New reports retain encrypted client connection metadata for no more than 30 days.
-- Existing reports have NULL values and must never be backfilled from guessed IPs.
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpHash" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpEnc" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpMasked" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpRecordedAt" DATETIME;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpExpiresAt" DATETIME;
CREATE INDEX "BlackmailReport_reportIpExpiresAt_idx" ON "BlackmailReport"("reportIpExpiresAt");
