-- Add opt-in WebAuthn second factor without altering existing TOTP factors or sessions.
ALTER TABLE "User" ADD COLUMN "passkeyEnabledAt" DATETIME;

CREATE TABLE "PasskeyCredential" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "publicKey" BLOB NOT NULL,
  "counter" INTEGER NOT NULL DEFAULT 0,
  "transports" TEXT NOT NULL DEFAULT '[]',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" DATETIME,
  CONSTRAINT "PasskeyCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PasskeyCredential_userId_idx" ON "PasskeyCredential" ("userId");

CREATE TABLE "PasskeyFlow" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "challenge" TEXT NOT NULL,
  "revision" TEXT NOT NULL,
  "expiresAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PasskeyFlow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PasskeyFlow_userId_kind_idx" ON "PasskeyFlow" ("userId", "kind");
CREATE INDEX "PasskeyFlow_expiresAt_idx" ON "PasskeyFlow" ("expiresAt");
