-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_LocalAccount" (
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
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "syncTarget" TEXT NOT NULL DEFAULT 'local',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LocalAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_LocalAccount" ("bearer", "cloudUid", "createdAt", "expiresAt", "id", "lastVerifyAt", "license", "syncTarget", "tier", "trialStart", "updatedAt", "userId", "username") SELECT "bearer", "cloudUid", "createdAt", "expiresAt", "id", "lastVerifyAt", "license", "syncTarget", "tier", "trialStart", "updatedAt", "userId", "username" FROM "LocalAccount";
DROP TABLE "LocalAccount";
ALTER TABLE "new_LocalAccount" RENAME TO "LocalAccount";
CREATE UNIQUE INDEX "LocalAccount_userId_key" ON "LocalAccount"("userId");
CREATE UNIQUE INDEX "LocalAccount_cloudUid_key" ON "LocalAccount"("cloudUid");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
