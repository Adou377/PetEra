-- DropIndex
DROP INDEX "AuditLog_userId_idx";

-- DropIndex
DROP INDEX "AuditLog_createdAt_idx";

-- DropIndex
DROP INDEX "HoldOrder_status_createdAt_idx";

-- DropIndex
DROP INDEX "HoldOrder_holdNo_key";

-- DropIndex
DROP INDEX "Shift_openedAt_idx";

-- DropIndex
DROP INDEX "Shift_staffId_status_idx";

-- DropIndex
DROP INDEX "Shift_shiftNo_key";

-- DropIndex
DROP INDEX "UserPermission_userId_permissionKey_key";

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "packageTypeId" TEXT;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "AuditLog";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "HoldOrder";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "Shift";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "UserPermission";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "Staff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "position" TEXT,
    "hireDate" DATETIME,
    "baseSalary" DECIMAL NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Appointment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT,
    "petId" TEXT,
    "staffId" TEXT,
    "kind" TEXT NOT NULL,
    "serviceId" TEXT,
    "cageId" TEXT,
    "startAt" DATETIME NOT NULL,
    "endAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "orderId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Appointment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_cageId_fkey" FOREIGN KEY ("cageId") REFERENCES "Cage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Appointment" ("cageId", "createdAt", "endAt", "id", "kind", "memberId", "note", "orderId", "petId", "serviceId", "staffId", "startAt", "status", "updatedAt") SELECT "cageId", "createdAt", "endAt", "id", "kind", "memberId", "note", "orderId", "petId", "serviceId", NULL, "startAt", "status", "updatedAt" FROM "Appointment";
DROP TABLE "Appointment";
ALTER TABLE "new_Appointment" RENAME TO "Appointment";
CREATE INDEX "Appointment_startAt_idx" ON "Appointment"("startAt");
CREATE TABLE "new_Boarding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "boardingNo" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "petId" TEXT NOT NULL,
    "cageId" TEXT NOT NULL,
    "staffId" TEXT,
    "appointmentId" TEXT,
    "checkInAt" DATETIME NOT NULL,
    "expectedCheckOutAt" DATETIME NOT NULL,
    "actualCheckOutAt" DATETIME,
    "dailyRate" DECIMAL NOT NULL,
    "deposit" DECIMAL NOT NULL DEFAULT 0,
    "totalFee" DECIMAL,
    "discountAmount" DECIMAL NOT NULL DEFAULT 0,
    "extraFee" DECIMAL NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'CHECKED_IN',
    "feedingNotes" TEXT,
    "emergencyContact" TEXT,
    "orderId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Boarding_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_cageId_fkey" FOREIGN KEY ("cageId") REFERENCES "Cage" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Boarding_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Boarding_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Boarding" ("actualCheckOutAt", "appointmentId", "boardingNo", "cageId", "checkInAt", "createdAt", "dailyRate", "deposit", "discountAmount", "emergencyContact", "expectedCheckOutAt", "extraFee", "feedingNotes", "id", "memberId", "orderId", "petId", "staffId", "status", "totalFee", "updatedAt") SELECT "actualCheckOutAt", "appointmentId", "boardingNo", "cageId", "checkInAt", "createdAt", "dailyRate", "deposit", "discountAmount", "emergencyContact", "expectedCheckOutAt", "extraFee", "feedingNotes", "id", "memberId", "orderId", "petId", NULL, "status", "totalFee", "updatedAt" FROM "Boarding";
DROP TABLE "Boarding";
ALTER TABLE "new_Boarding" RENAME TO "Boarding";
CREATE UNIQUE INDEX "Boarding_boardingNo_key" ON "Boarding"("boardingNo");
CREATE UNIQUE INDEX "Boarding_appointmentId_key" ON "Boarding"("appointmentId");
CREATE TABLE "new_CardRefundLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT NOT NULL,
    "refundAmount" DECIMAL NOT NULL,
    "refundMethod" TEXT NOT NULL,
    "balanceBefore" DECIMAL NOT NULL,
    "balanceAfter" DECIMAL NOT NULL DEFAULT 0,
    "giftDeducted" DECIMAL NOT NULL DEFAULT 0,
    "discountDeducted" DECIMAL NOT NULL DEFAULT 0,
    "feeDeducted" DECIMAL NOT NULL DEFAULT 0,
    "levelBefore" TEXT NOT NULL,
    "remark" TEXT,
    "staffId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CardRefundLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_CardRefundLog" ("balanceAfter", "balanceBefore", "createdAt", "discountDeducted", "feeDeducted", "giftDeducted", "id", "levelBefore", "memberId", "refundAmount", "refundMethod", "remark", "staffId") SELECT "balanceAfter", "balanceBefore", "createdAt", "discountDeducted", "feeDeducted", "giftDeducted", "id", "levelBefore", "memberId", "refundAmount", "refundMethod", "remark", "staffId" FROM "CardRefundLog";
DROP TABLE "CardRefundLog";
ALTER TABLE "new_CardRefundLog" RENAME TO "CardRefundLog";
CREATE INDEX "CardRefundLog_memberId_createdAt_idx" ON "CardRefundLog"("memberId", "createdAt");
CREATE TABLE "new_Member" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "wechat" TEXT,
    "birthday" DATETIME,
    "gender" TEXT,
    "remark" TEXT,
    "memberLevel" TEXT NOT NULL DEFAULT 'NORMAL',
    "memberExpiresAt" DATETIME,
    "lastRechargeAt" DATETIME,
    "balance" DECIMAL NOT NULL DEFAULT 0,
    "giftBalance" DECIMAL NOT NULL DEFAULT 0,
    "accumulatedDiscount" DECIMAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Member" ("accumulatedDiscount", "balance", "birthday", "createdAt", "gender", "giftBalance", "id", "lastRechargeAt", "memberExpiresAt", "memberLevel", "name", "phone", "remark", "updatedAt", "wechat") SELECT "accumulatedDiscount", "balance", "birthday", "createdAt", "gender", "giftBalance", "id", "lastRechargeAt", "memberExpiresAt", "memberLevel", "name", "phone", "remark", "updatedAt", "wechat" FROM "Member";
DROP TABLE "Member";
ALTER TABLE "new_Member" RENAME TO "Member";
CREATE UNIQUE INDEX "Member_phone_key" ON "Member"("phone");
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
    "remark" TEXT,
    "couponId" TEXT,
    "receiptSnapshot" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Order_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Order_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Order" ("actualAmount", "balanceAmount", "couponId", "createdAt", "discountAmount", "id", "memberId", "orderNo", "receiptSnapshot", "refundedAmount", "remark", "staffId", "status", "totalAmount", "updatedAt", "waiveAmount") SELECT "actualAmount", "balanceAmount", "couponId", "createdAt", "discountAmount", "id", "memberId", "orderNo", "receiptSnapshot", "refundedAmount", "remark", NULL, "status", "totalAmount", "updatedAt", "waiveAmount" FROM "Order";
DROP TABLE "Order";
ALTER TABLE "new_Order" RENAME TO "Order";
CREATE UNIQUE INDEX "Order_orderNo_key" ON "Order"("orderNo");
CREATE INDEX "Order_memberId_idx" ON "Order"("memberId");
CREATE INDEX "Order_createdAt_idx" ON "Order"("createdAt");
CREATE INDEX "Order_staffId_idx" ON "Order"("staffId");
CREATE TABLE "new_Product" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brandId" TEXT,
    "supplierId" TEXT,
    "spec" TEXT,
    "barcode" TEXT,
    "costPrice" DECIMAL NOT NULL,
    "retailPrice" DECIMAL NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "warningThreshold" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ON_SALE',
    "productionDate" DATETIME,
    "expiryDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ProductCategory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Product_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Product_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Product" ("barcode", "brandId", "categoryId", "costPrice", "createdAt", "expiryDate", "id", "name", "productionDate", "retailPrice", "spec", "status", "stock", "supplierId", "updatedAt", "warningThreshold") SELECT "barcode", "brandId", "categoryId", "costPrice", "createdAt", "expiryDate", "id", "name", "productionDate", "retailPrice", "spec", "status", "stock", "supplierId", "updatedAt", "warningThreshold" FROM "Product";
DROP TABLE "Product";
ALTER TABLE "new_Product" RENAME TO "Product";
CREATE UNIQUE INDEX "Product_barcode_key" ON "Product"("barcode");
CREATE TABLE "new_StoreSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "storeName" TEXT NOT NULL,
    "phone" TEXT,
    "businessHours" TEXT,
    "backupDir" TEXT,
    "boardingDefaultDeposit" DECIMAL NOT NULL DEFAULT 0,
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
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_StoreSettings" ("backupDir", "boardingDefaultDeposit", "businessHours", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeName", "suspendBenefitOnZeroBalance", "updatedAt") SELECT "backupDir", "boardingDefaultDeposit", "businessHours", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeName", "suspendBenefitOnZeroBalance", "updatedAt" FROM "StoreSettings";
DROP TABLE "StoreSettings";
ALTER TABLE "new_StoreSettings" RENAME TO "StoreSettings";
CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "username" TEXT NOT NULL,
    "phone" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT
);
INSERT INTO "new_User" ("active", "createdAt", "email", "emailVerified", "id", "image", "name", "note", "phone", "updatedAt", "username") SELECT "active", "createdAt", "email", "emailVerified", "id", "image", "name", "note", "phone", "updatedAt", "username" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Staff_active_idx" ON "Staff"("active");

