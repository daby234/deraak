-- CreateTable
CREATE TABLE "ThreatReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "severity" TEXT NOT NULL,
    "reporter" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewedAt" DATETIME,
    "reviewedBy" TEXT,
    "reference" TEXT,
    "deletionPinHash" TEXT,
    "authorityProcessingStartedAt" DATETIME,
    "ownerId" TEXT,
    "ownedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ThreatReport_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CheckLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "clientId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "VerifiedAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "platform" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT,
    "source" TEXT NOT NULL DEFAULT 'OsraWorm Internal DB',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "UrlScan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "verdict" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "badge" TEXT,
    "badgeMark" TEXT,
    "badgeEvidence" TEXT,
    "badgeVerifiedAt" DATETIME,
    "badgeRecheckAt" DATETIME,
    "reportJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "BlackmailReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "suspectHint" TEXT,
    "incidentDate" DATETIME,
    "contactPref" TEXT NOT NULL DEFAULT 'none',
    "contactValue" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "riskLevel" TEXT,
    "riskJson" TEXT,
    "timelineJson" TEXT NOT NULL DEFAULT '[]',
    "messagesJson" TEXT NOT NULL DEFAULT '[]',
    "source" TEXT NOT NULL DEFAULT 'form',
    "consentReferral" BOOLEAN NOT NULL DEFAULT false,
    "assistantJson" TEXT,
    "deletionPinHash" TEXT,
    "authorityProcessingStartedAt" DATETIME,
    "ownerId" TEXT,
    "ownedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BlackmailReport_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuthorityCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "platform" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'received',
    "assignedReviewer" TEXT,
    "linkedReportRef" TEXT,
    "isDemo" BOOLEAN NOT NULL DEFAULT true,
    "timelineJson" TEXT NOT NULL DEFAULT '[]',
    "notesJson" TEXT NOT NULL DEFAULT '[]',
    "commsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ServerSecret" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "EvidenceFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vaultKeyHash" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "category" TEXT NOT NULL,
    "linkUrl" TEXT,
    "note" TEXT,
    "reportRef" TEXT,
    "data" BLOB,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AssistanceRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "contactPref" TEXT NOT NULL DEFAULT 'none',
    "contactValue" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "contactType" TEXT NOT NULL DEFAULT 'none',
    "avatar" TEXT,
    "username" TEXT,
    "passwordHash" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "status" TEXT NOT NULL DEFAULT 'active',
    "phoneVerifiedAt" DATETIME,
    "suspendedUntil" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME,
    "revokedAt" DATETIME,
    "ipHash" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuthIdentity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "email" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "VerificationCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purpose" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATETIME NOT NULL,
    "consumedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "OAuthFlow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "codeVerifier" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ModerationEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "targetUserId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidenceRef" TEXT,
    "relatedReport" TEXT,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ModerationEvent_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ModerationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Appeal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "username" TEXT,
    "contact" TEXT,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Appeal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appeal_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AbuseFlag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subjectUserId" TEXT,
    "ipHash" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'fraud-pattern',
    "signalsJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewedById" TEXT,
    "reviewedAt" DATETIME,
    "reviewNotes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AbuseFlag_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT,
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "metaJson" TEXT NOT NULL DEFAULT '{}',
    "ipHash" TEXT,
    "ipEnc" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "LoginAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "identifierHash" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "failReason" TEXT,
    "ipHash" TEXT,
    "ipEnc" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "ThreatReport_reference_key" ON "ThreatReport"("reference");

-- CreateIndex
CREATE INDEX "ThreatReport_kind_value_idx" ON "ThreatReport"("kind", "value");

-- CreateIndex
CREATE INDEX "ThreatReport_ownerId_idx" ON "ThreatReport"("ownerId");

-- CreateIndex
CREATE INDEX "ThreatReport_createdAt_idx" ON "ThreatReport"("createdAt");

-- CreateIndex
CREATE INDEX "ThreatReport_status_idx" ON "ThreatReport"("status");

-- CreateIndex
CREATE INDEX "CheckLog_createdAt_idx" ON "CheckLog"("createdAt");

-- CreateIndex
CREATE INDEX "CheckLog_verdict_idx" ON "CheckLog"("verdict");

-- CreateIndex
CREATE INDEX "CheckLog_clientId_createdAt_idx" ON "CheckLog"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "VerifiedAccount_platform_idx" ON "VerifiedAccount"("platform");

-- CreateIndex
CREATE UNIQUE INDEX "VerifiedAccount_platform_username_key" ON "VerifiedAccount"("platform", "username");

-- CreateIndex
CREATE INDEX "UrlScan_host_idx" ON "UrlScan"("host");

-- CreateIndex
CREATE INDEX "UrlScan_createdAt_idx" ON "UrlScan"("createdAt");

-- CreateIndex
CREATE INDEX "UrlScan_badgeMark_idx" ON "UrlScan"("badgeMark");

-- CreateIndex
CREATE UNIQUE INDEX "BlackmailReport_reference_key" ON "BlackmailReport"("reference");

-- CreateIndex
CREATE INDEX "BlackmailReport_createdAt_idx" ON "BlackmailReport"("createdAt");

-- CreateIndex
CREATE INDEX "BlackmailReport_status_idx" ON "BlackmailReport"("status");

-- CreateIndex
CREATE INDEX "BlackmailReport_ownerId_idx" ON "BlackmailReport"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "AuthorityCase_refCode_key" ON "AuthorityCase"("refCode");

-- CreateIndex
CREATE INDEX "AuthorityCase_status_idx" ON "AuthorityCase"("status");

-- CreateIndex
CREATE INDEX "AuthorityCase_isDemo_createdAt_idx" ON "AuthorityCase"("isDemo", "createdAt");

-- CreateIndex
CREATE INDEX "EvidenceFile_vaultKeyHash_uploadedAt_idx" ON "EvidenceFile"("vaultKeyHash", "uploadedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AssistanceRequest_reference_key" ON "AssistanceRequest"("reference");

-- CreateIndex
CREATE INDEX "AssistanceRequest_createdAt_idx" ON "AssistanceRequest"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_contact_key" ON "User"("contact");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_idx" ON "UserSession"("userId");

-- CreateIndex
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthIdentity_userId_idx" ON "AuthIdentity"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AuthIdentity_provider_providerAccountId_key" ON "AuthIdentity"("provider", "providerAccountId");

-- CreateIndex
CREATE INDEX "VerificationCode_purpose_identifier_idx" ON "VerificationCode"("purpose", "identifier");

-- CreateIndex
CREATE INDEX "VerificationCode_createdAt_idx" ON "VerificationCode"("createdAt");

-- CreateIndex
CREATE INDEX "OAuthFlow_createdAt_idx" ON "OAuthFlow"("createdAt");

-- CreateIndex
CREATE INDEX "ModerationEvent_targetUserId_createdAt_idx" ON "ModerationEvent"("targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "ModerationEvent_createdAt_idx" ON "ModerationEvent"("createdAt");

-- CreateIndex
CREATE INDEX "Appeal_status_createdAt_idx" ON "Appeal"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Appeal_userId_idx" ON "Appeal"("userId");

-- CreateIndex
CREATE INDEX "AbuseFlag_status_createdAt_idx" ON "AbuseFlag"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AbuseFlag_ipHash_idx" ON "AbuseFlag"("ipHash");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "LoginAttempt_identifierHash_createdAt_idx" ON "LoginAttempt"("identifierHash", "createdAt");

-- CreateIndex
CREATE INDEX "LoginAttempt_createdAt_idx" ON "LoginAttempt"("createdAt");

