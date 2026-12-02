-- Preserve existing reports; only new submissions obtain an encrypted request IP.
ALTER TABLE "BlackmailReport" ADD COLUMN "reporterIpEncrypted" TEXT;
