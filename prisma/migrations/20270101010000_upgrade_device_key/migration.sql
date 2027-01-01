-- 升级设备凭据（账号体系表，与 Session 同级，不启用租户 RLS）
CREATE TABLE "UpgradeDeviceKey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME,
    "revokedAt" DATETIME,
    "expiresAt" DATETIME
);

CREATE UNIQUE INDEX "UpgradeDeviceKey_tokenHash_key" ON "UpgradeDeviceKey"("tokenHash");
CREATE INDEX "UpgradeDeviceKey_storeId_userId_idx" ON "UpgradeDeviceKey"("storeId", "userId");
