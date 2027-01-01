-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_StoreSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storeName" TEXT NOT NULL,
    "phone" TEXT,
    "backupDir" TEXT,
    "boardingDefaultDeposit" DECIMAL NOT NULL DEFAULT 0,
    "boardingSmallDailyRate" DECIMAL NOT NULL DEFAULT 0,
    "boardingMediumDailyRate" DECIMAL NOT NULL DEFAULT 0,
    "boardingLargeDailyRate" DECIMAL NOT NULL DEFAULT 0,
    "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "memberValidMonths" INTEGER NOT NULL DEFAULT 12,
    "suspendBenefitOnZeroBalance" BOOLEAN NOT NULL DEFAULT true,
    "requireFullBalancePay" BOOLEAN NOT NULL DEFAULT false,
    "renewRequireLevelThreshold" BOOLEAN NOT NULL DEFAULT false,
    "memberExpiryReminderDays" INTEGER NOT NULL DEFAULT 30,
    "refundPrincipalOnly" BOOLEAN NOT NULL DEFAULT true,
    "refundDeductUsedDiscount" BOOLEAN NOT NULL DEFAULT false,
    "refundFeeRate" DECIMAL NOT NULL DEFAULT 0,
    "memberLevelConfig" JSONB,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_StoreSettings" ("backupDir", "boardingDefaultDeposit", "boardingLargeDailyRate", "boardingMediumDailyRate", "boardingSmallDailyRate", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeId", "storeName", "suspendBenefitOnZeroBalance", "updatedAt") SELECT "backupDir", "boardingDefaultDeposit", "boardingLargeDailyRate", "boardingMediumDailyRate", "boardingSmallDailyRate", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeId", "storeName", "suspendBenefitOnZeroBalance", "updatedAt" FROM "StoreSettings";
DROP TABLE "StoreSettings";
ALTER TABLE "new_StoreSettings" RENAME TO "StoreSettings";
CREATE UNIQUE INDEX "StoreSettings_storeId_key" ON "StoreSettings"("storeId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
