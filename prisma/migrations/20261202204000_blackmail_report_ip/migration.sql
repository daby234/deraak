-- Encrypted reporter IP metadata is optional for pre-existing reports.
-- No historic address can be reconstructed from prior anonymized reports.
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpHash" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpEnc" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpMasked" TEXT;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpRecordedAt" DATETIME;
ALTER TABLE "BlackmailReport" ADD COLUMN "reportIpExpiresAt" DATETIME;
CREATE INDEX "BlackmailReport_reportIpExpiresAt_idx" ON "BlackmailReport"("reportIpExpiresAt");
