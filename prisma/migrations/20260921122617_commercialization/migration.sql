-- CreateTable
CREATE TABLE "LocalAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "cloudUid" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "tier" TEXT NOT NULL DEFAULT 'TRIAL',
    "bearer" TEXT,
    "license" TEXT,
    "expiresAt" DATETIME,
    "trialStart" DATETIME,
    "lastVerifyAt" DATETIME,
    "syncTarget" TEXT NOT NULL DEFAULT 'local',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LocalAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LicenseLease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "localUserId" TEXT NOT NULL,
    "tier" TEXT NOT NULL DEFAULT 'TRIAL',
    "expiresAt" DATETIME,
    "trialStart" DATETIME,
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LicenseLease_localUserId_fkey" FOREIGN KEY ("localUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TrialCounter" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "localUserId" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "expiresAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SyncCursor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tableName" TEXT NOT NULL,
    "lastId" TEXT,
    "lastTime" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "LocalAccount_userId_key" ON "LocalAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LocalAccount_cloudUid_key" ON "LocalAccount"("cloudUid");

-- CreateIndex
CREATE UNIQUE INDEX "LicenseLease_localUserId_key" ON "LicenseLease"("localUserId");

-- CreateIndex
CREATE INDEX "TrialCounter_localUserId_idx" ON "TrialCounter"("localUserId");

-- CreateIndex
CREATE INDEX "TrialCounter_expiresAt_idx" ON "TrialCounter"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncCursor_tableName_key" ON "SyncCursor"("tableName");
