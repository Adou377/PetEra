-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Order" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderNo" TEXT NOT NULL,
    "memberId" TEXT,
    "staffId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "totalAmount" DECIMAL NOT NULL,
    "discountAmount" DECIMAL NOT NULL DEFAULT 0,
    "waiveAmount" DECIMAL NOT NULL DEFAULT 0,
    "actualAmount" DECIMAL NOT NULL,
    "balanceAmount" DECIMAL NOT NULL DEFAULT 0,
    "refundedAmount" DECIMAL NOT NULL DEFAULT 0,
    "hasPointsItem" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Order_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Order_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Order" ("actualAmount", "balanceAmount", "createdAt", "discountAmount", "hasPointsItem", "id", "memberId", "orderNo", "refundedAmount", "remark", "staffId", "status", "totalAmount", "updatedAt") SELECT "actualAmount", "balanceAmount", "createdAt", "discountAmount", "hasPointsItem", "id", "memberId", "orderNo", "refundedAmount", "remark", "staffId", "status", "totalAmount", "updatedAt" FROM "Order";
DROP TABLE "Order";
ALTER TABLE "new_Order" RENAME TO "Order";
CREATE UNIQUE INDEX "Order_orderNo_key" ON "Order"("orderNo");
CREATE INDEX "Order_memberId_idx" ON "Order"("memberId");
CREATE INDEX "Order_createdAt_idx" ON "Order"("createdAt");
CREATE TABLE "new_StoreSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "storeName" TEXT NOT NULL,
    "phone" TEXT,
    "businessHours" TEXT,
    "pointsPerYuan" INTEGER NOT NULL DEFAULT 1,
    "pointsValidMonths" INTEGER NOT NULL DEFAULT 12,
    "boardingDefaultDeposit" DECIMAL NOT NULL DEFAULT 0,
    "printSettings" JSONB,
    "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "allowManualDiscount" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_StoreSettings" ("boardingDefaultDeposit", "businessHours", "id", "phone", "pointsPerYuan", "pointsValidMonths", "printSettings", "reminderEnabled", "storeName", "updatedAt") SELECT "boardingDefaultDeposit", "businessHours", "id", "phone", "pointsPerYuan", "pointsValidMonths", "printSettings", "reminderEnabled", "storeName", "updatedAt" FROM "StoreSettings";
DROP TABLE "StoreSettings";
ALTER TABLE "new_StoreSettings" RENAME TO "StoreSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
