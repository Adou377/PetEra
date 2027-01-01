-- 升级设备凭据（账号体系表，与 Session 同级，不启用租户 RLS）
CREATE TABLE "UpgradeDeviceKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "UpgradeDeviceKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UpgradeDeviceKey_tokenHash_key" ON "UpgradeDeviceKey"("tokenHash");
CREATE INDEX "UpgradeDeviceKey_storeId_userId_idx" ON "UpgradeDeviceKey"("storeId", "userId");
