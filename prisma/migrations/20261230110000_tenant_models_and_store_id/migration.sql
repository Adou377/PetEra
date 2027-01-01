-- AlterTable
ALTER TABLE "Session" ADD COLUMN "mode" TEXT;
ALTER TABLE "Session" ADD COLUMN "storeId" TEXT;

-- CreateTable
CREATE TABLE "Store" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "StoreMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'OWNER',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "invitedAt" DATETIME,
    "acceptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "StoreInvitation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "inviterId" TEXT NOT NULL,
    "inviteKey" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "acceptedAt" DATETIME,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "OperationIdempotency" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "opId" TEXT NOT NULL,
    "opType" TEXT NOT NULL,
    "resultJson" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SmsCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT,
    "purpose" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" DATETIME,
    "provider" TEXT NOT NULL,
    "requestId" TEXT,
    "invitationId" TEXT,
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
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Appointment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_cageId_fkey" FOREIGN KEY ("cageId") REFERENCES "Cage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Appointment" ("cageId", "createdAt", "endAt", "id", "kind", "memberId", "note", "orderId", "petId", "serviceId", "staffId", "startAt", "status", "updatedAt") SELECT "cageId", "createdAt", "endAt", "id", "kind", "memberId", "note", "orderId", "petId", "serviceId", "staffId", "startAt", "status", "updatedAt" FROM "Appointment";
DROP TABLE "Appointment";
ALTER TABLE "new_Appointment" RENAME TO "Appointment";
CREATE INDEX "Appointment_startAt_idx" ON "Appointment"("startAt");
CREATE INDEX "Appointment_storeId_idx" ON "Appointment"("storeId");
CREATE TABLE "new_BalanceLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "giftAmount" INTEGER NOT NULL DEFAULT 0,
    "balanceAfter" INTEGER NOT NULL,
    "orderId" TEXT,
    "staffId" TEXT,
    "remark" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "BalanceLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BalanceLog" ("amount", "balanceAfter", "createdAt", "giftAmount", "id", "memberId", "orderId", "remark", "staffId", "type") SELECT "amount", "balanceAfter", "createdAt", "giftAmount", "id", "memberId", "orderId", "remark", "staffId", "type" FROM "BalanceLog";
DROP TABLE "BalanceLog";
ALTER TABLE "new_BalanceLog" RENAME TO "BalanceLog";
CREATE INDEX "BalanceLog_memberId_createdAt_idx" ON "BalanceLog"("memberId", "createdAt");
CREATE INDEX "BalanceLog_storeId_idx" ON "BalanceLog"("storeId");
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
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Boarding_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_cageId_fkey" FOREIGN KEY ("cageId") REFERENCES "Cage" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Boarding_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Boarding_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Boarding_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Boarding" ("actualCheckOutAt", "appointmentId", "boardingNo", "cageId", "checkInAt", "createdAt", "dailyRate", "deposit", "discountAmount", "emergencyContact", "expectedCheckOutAt", "extraFee", "feedingNotes", "id", "memberId", "orderId", "petId", "staffId", "status", "totalFee", "updatedAt") SELECT "actualCheckOutAt", "appointmentId", "boardingNo", "cageId", "checkInAt", "createdAt", "dailyRate", "deposit", "discountAmount", "emergencyContact", "expectedCheckOutAt", "extraFee", "feedingNotes", "id", "memberId", "orderId", "petId", "staffId", "status", "totalFee", "updatedAt" FROM "Boarding";
DROP TABLE "Boarding";
ALTER TABLE "new_Boarding" RENAME TO "Boarding";
CREATE UNIQUE INDEX "Boarding_boardingNo_key" ON "Boarding"("boardingNo");
CREATE UNIQUE INDEX "Boarding_appointmentId_key" ON "Boarding"("appointmentId");
CREATE INDEX "Boarding_storeId_idx" ON "Boarding"("storeId");
CREATE TABLE "new_Brand" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Brand" ("createdAt", "id", "name", "note") SELECT "createdAt", "id", "name", "note" FROM "Brand";
DROP TABLE "Brand";
ALTER TABLE "new_Brand" RENAME TO "Brand";
CREATE UNIQUE INDEX "Brand_name_key" ON "Brand"("name");
CREATE INDEX "Brand_storeId_idx" ON "Brand"("storeId");
CREATE TABLE "new_Cage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'FREE',
    "dailyRate" DECIMAL NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Cage" ("code", "createdAt", "dailyRate", "id", "remark", "size", "status", "updatedAt") SELECT "code", "createdAt", "dailyRate", "id", "remark", "size", "status", "updatedAt" FROM "Cage";
DROP TABLE "Cage";
ALTER TABLE "new_Cage" RENAME TO "Cage";
CREATE UNIQUE INDEX "Cage_code_key" ON "Cage"("code");
CREATE INDEX "Cage_storeId_idx" ON "Cage"("storeId");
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
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "CardRefundLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_CardRefundLog" ("balanceAfter", "balanceBefore", "createdAt", "discountDeducted", "feeDeducted", "giftDeducted", "id", "levelBefore", "memberId", "refundAmount", "refundMethod", "remark", "staffId") SELECT "balanceAfter", "balanceBefore", "createdAt", "discountDeducted", "feeDeducted", "giftDeducted", "id", "levelBefore", "memberId", "refundAmount", "refundMethod", "remark", "staffId" FROM "CardRefundLog";
DROP TABLE "CardRefundLog";
ALTER TABLE "new_CardRefundLog" RENAME TO "CardRefundLog";
CREATE INDEX "CardRefundLog_memberId_createdAt_idx" ON "CardRefundLog"("memberId", "createdAt");
CREATE INDEX "CardRefundLog_storeId_idx" ON "CardRefundLog"("storeId");
CREATE TABLE "new_CommissionPeriod" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "staffId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "serviceCount" INTEGER NOT NULL DEFAULT 0,
    "revenue" DECIMAL NOT NULL DEFAULT 0,
    "commission" DECIMAL NOT NULL DEFAULT 0,
    "confirmedAt" DATETIME,
    "paidAt" DATETIME,
    "voidedAt" DATETIME,
    "voidReason" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "CommissionPeriod_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_CommissionPeriod" ("commission", "confirmedAt", "createdAt", "id", "note", "paidAt", "period", "revenue", "serviceCount", "staffId", "status", "updatedAt", "voidReason", "voidedAt") SELECT "commission", "confirmedAt", "createdAt", "id", "note", "paidAt", "period", "revenue", "serviceCount", "staffId", "status", "updatedAt", "voidReason", "voidedAt" FROM "CommissionPeriod";
DROP TABLE "CommissionPeriod";
ALTER TABLE "new_CommissionPeriod" RENAME TO "CommissionPeriod";
CREATE INDEX "CommissionPeriod_period_idx" ON "CommissionPeriod"("period");
CREATE INDEX "CommissionPeriod_status_idx" ON "CommissionPeriod"("status");
CREATE INDEX "CommissionPeriod_storeId_idx" ON "CommissionPeriod"("storeId");
CREATE UNIQUE INDEX "CommissionPeriod_staffId_period_key" ON "CommissionPeriod"("staffId", "period");
CREATE TABLE "new_CommissionPeriodItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "periodId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "staffId" TEXT,
    "serviceName" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "effectiveQuantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL NOT NULL,
    "revenue" DECIMAL NOT NULL,
    "refundedAmount" DECIMAL NOT NULL DEFAULT 0,
    "commissionType" TEXT NOT NULL,
    "commissionRate" DECIMAL,
    "commissionFixed" DECIMAL,
    "commission" DECIMAL NOT NULL,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "CommissionPeriodItem_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "CommissionPeriod" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_CommissionPeriodItem" ("commission", "commissionFixed", "commissionRate", "commissionType", "effectiveQuantity", "estimated", "id", "occurredAt", "orderItemId", "orderNo", "periodId", "quantity", "refundedAmount", "revenue", "serviceName", "staffId", "unitPrice") SELECT "commission", "commissionFixed", "commissionRate", "commissionType", "effectiveQuantity", "estimated", "id", "occurredAt", "orderItemId", "orderNo", "periodId", "quantity", "refundedAmount", "revenue", "serviceName", "staffId", "unitPrice" FROM "CommissionPeriodItem";
DROP TABLE "CommissionPeriodItem";
ALTER TABLE "new_CommissionPeriodItem" RENAME TO "CommissionPeriodItem";
CREATE INDEX "CommissionPeriodItem_periodId_idx" ON "CommissionPeriodItem"("periodId");
CREATE INDEX "CommissionPeriodItem_storeId_idx" ON "CommissionPeriodItem"("storeId");
CREATE UNIQUE INDEX "CommissionPeriodItem_periodId_orderItemId_key" ON "CommissionPeriodItem"("periodId", "orderItemId");
CREATE TABLE "new_Coupon" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "templateId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "memberId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "orderId" TEXT,
    "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" DATETIME,
    "expiresAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Coupon_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "CouponTemplate" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Coupon_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Coupon_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Coupon" ("code", "expiresAt", "id", "issuedAt", "memberId", "orderId", "status", "templateId", "usedAt") SELECT "code", "expiresAt", "id", "issuedAt", "memberId", "orderId", "status", "templateId", "usedAt" FROM "Coupon";
DROP TABLE "Coupon";
ALTER TABLE "new_Coupon" RENAME TO "Coupon";
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");
CREATE INDEX "Coupon_memberId_status_idx" ON "Coupon"("memberId", "status");
CREATE INDEX "Coupon_orderId_idx" ON "Coupon"("orderId");
CREATE INDEX "Coupon_storeId_idx" ON "Coupon"("storeId");
CREATE TABLE "new_CouponTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "threshold" DECIMAL NOT NULL,
    "value" DECIMAL NOT NULL,
    "totalCount" INTEGER NOT NULL DEFAULT -1,
    "issuedCount" INTEGER NOT NULL DEFAULT 0,
    "perMemberLimit" INTEGER NOT NULL DEFAULT 1,
    "startAt" DATETIME NOT NULL,
    "endAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ON_SALE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_CouponTemplate" ("createdAt", "endAt", "id", "issuedCount", "name", "perMemberLimit", "startAt", "status", "threshold", "totalCount", "type", "updatedAt", "value") SELECT "createdAt", "endAt", "id", "issuedCount", "name", "perMemberLimit", "startAt", "status", "threshold", "totalCount", "type", "updatedAt", "value" FROM "CouponTemplate";
DROP TABLE "CouponTemplate";
ALTER TABLE "new_CouponTemplate" RENAME TO "CouponTemplate";
CREATE INDEX "CouponTemplate_status_startAt_endAt_idx" ON "CouponTemplate"("status", "startAt", "endAt");
CREATE INDEX "CouponTemplate_storeId_idx" ON "CouponTemplate"("storeId");
CREATE TABLE "new_DewormRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "petId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "dewormDate" DATETIME NOT NULL,
    "nextDueDate" DATETIME,
    "vetName" TEXT,
    "notes" TEXT,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "DewormRecord_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_DewormRecord" ("dewormDate", "id", "name", "nextDueDate", "notes", "petId", "vetName") SELECT "dewormDate", "id", "name", "nextDueDate", "notes", "petId", "vetName" FROM "DewormRecord";
DROP TABLE "DewormRecord";
ALTER TABLE "new_DewormRecord" RENAME TO "DewormRecord";
CREATE INDEX "DewormRecord_petId_idx" ON "DewormRecord"("petId");
CREATE INDEX "DewormRecord_storeId_idx" ON "DewormRecord"("storeId");
CREATE TABLE "new_Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "category" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "remark" TEXT,
    "staffId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Expense" ("amount", "category", "createdAt", "id", "occurredAt", "remark", "staffId") SELECT "amount", "category", "createdAt", "id", "occurredAt", "remark", "staffId" FROM "Expense";
DROP TABLE "Expense";
ALTER TABLE "new_Expense" RENAME TO "Expense";
CREATE INDEX "Expense_occurredAt_idx" ON "Expense"("occurredAt");
CREATE INDEX "Expense_storeId_idx" ON "Expense"("storeId");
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
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Member" ("accumulatedDiscount", "balance", "birthday", "createdAt", "gender", "giftBalance", "id", "lastRechargeAt", "memberExpiresAt", "memberLevel", "name", "phone", "remark", "updatedAt", "wechat") SELECT "accumulatedDiscount", "balance", "birthday", "createdAt", "gender", "giftBalance", "id", "lastRechargeAt", "memberExpiresAt", "memberLevel", "name", "phone", "remark", "updatedAt", "wechat" FROM "Member";
DROP TABLE "Member";
ALTER TABLE "new_Member" RENAME TO "Member";
CREATE UNIQUE INDEX "Member_phone_key" ON "Member"("phone");
CREATE INDEX "Member_storeId_idx" ON "Member"("storeId");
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
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Order_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Order_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Order" ("actualAmount", "balanceAmount", "couponId", "createdAt", "discountAmount", "id", "memberId", "orderNo", "receiptSnapshot", "refundedAmount", "remark", "staffId", "status", "totalAmount", "updatedAt", "waiveAmount") SELECT "actualAmount", "balanceAmount", "couponId", "createdAt", "discountAmount", "id", "memberId", "orderNo", "receiptSnapshot", "refundedAmount", "remark", "staffId", "status", "totalAmount", "updatedAt", "waiveAmount" FROM "Order";
DROP TABLE "Order";
ALTER TABLE "new_Order" RENAME TO "Order";
CREATE UNIQUE INDEX "Order_orderNo_key" ON "Order"("orderNo");
CREATE INDEX "Order_memberId_idx" ON "Order"("memberId");
CREATE INDEX "Order_createdAt_idx" ON "Order"("createdAt");
CREATE INDEX "Order_staffId_idx" ON "Order"("staffId");
CREATE INDEX "Order_storeId_idx" ON "Order"("storeId");
CREATE TABLE "new_OrderItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT,
    "redeemKind" TEXT,
    "serviceId" TEXT,
    "productId" TEXT,
    "packageId" TEXT,
    "packageTypeId" TEXT,
    "skuId" TEXT,
    "skuName" TEXT,
    "staffId" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL NOT NULL,
    "subtotal" DECIMAL NOT NULL,
    "costPrice" DECIMAL,
    "paidAmount" DECIMAL NOT NULL DEFAULT 0,
    "refundedAmount" DECIMAL NOT NULL DEFAULT 0,
    "refundedQuantity" INTEGER NOT NULL DEFAULT 0,
    "commissionType" TEXT,
    "commissionRate" DECIMAL,
    "commissionFixed" DECIMAL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrderItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OrderItem_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OrderItem_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OrderItem_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_OrderItem" ("commissionFixed", "commissionRate", "commissionType", "costPrice", "id", "kind", "name", "orderId", "packageId", "packageTypeId", "paidAmount", "productId", "quantity", "redeemKind", "refundedAmount", "refundedQuantity", "serviceId", "skuId", "skuName", "staffId", "subtotal", "unitPrice") SELECT "commissionFixed", "commissionRate", "commissionType", "costPrice", "id", "kind", "name", "orderId", "packageId", "packageTypeId", "paidAmount", "productId", "quantity", "redeemKind", "refundedAmount", "refundedQuantity", "serviceId", "skuId", "skuName", "staffId", "subtotal", "unitPrice" FROM "OrderItem";
DROP TABLE "OrderItem";
ALTER TABLE "new_OrderItem" RENAME TO "OrderItem";
CREATE INDEX "OrderItem_staffId_idx" ON "OrderItem"("staffId");
CREATE INDEX "OrderItem_storeId_idx" ON "OrderItem"("storeId");
CREATE TABLE "new_Package" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "packageTypeId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "orderId" TEXT,
    "purchasedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Package_packageTypeId_fkey" FOREIGN KEY ("packageTypeId") REFERENCES "PackageType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Package_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Package_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Package" ("createdAt", "expiresAt", "id", "memberId", "orderId", "packageTypeId", "purchasedAt", "status", "updatedAt") SELECT "createdAt", "expiresAt", "id", "memberId", "orderId", "packageTypeId", "purchasedAt", "status", "updatedAt" FROM "Package";
DROP TABLE "Package";
ALTER TABLE "new_Package" RENAME TO "Package";
CREATE INDEX "Package_storeId_idx" ON "Package"("storeId");
CREATE TABLE "new_PackageItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "packageTypeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "serviceId" TEXT,
    "productId" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "PackageItem_packageTypeId_fkey" FOREIGN KEY ("packageTypeId") REFERENCES "PackageType" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PackageItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PackageItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_PackageItem" ("id", "kind", "packageTypeId", "productId", "quantity", "serviceId") SELECT "id", "kind", "packageTypeId", "productId", "quantity", "serviceId" FROM "PackageItem";
DROP TABLE "PackageItem";
ALTER TABLE "new_PackageItem" RENAME TO "PackageItem";
CREATE INDEX "PackageItem_storeId_idx" ON "PackageItem"("storeId");
CREATE TABLE "new_PackageRedemption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "packageId" TEXT NOT NULL,
    "orderItemId" TEXT,
    "redeemKind" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "PackageRedemption_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PackageRedemption_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_PackageRedemption" ("createdAt", "id", "orderItemId", "packageId", "quantity", "redeemKind") SELECT "createdAt", "id", "orderItemId", "packageId", "quantity", "redeemKind" FROM "PackageRedemption";
DROP TABLE "PackageRedemption";
ALTER TABLE "new_PackageRedemption" RENAME TO "PackageRedemption";
CREATE INDEX "PackageRedemption_storeId_idx" ON "PackageRedemption"("storeId");
CREATE TABLE "new_PackageType" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL NOT NULL,
    "validMonths" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ON_SALE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_PackageType" ("createdAt", "id", "kind", "name", "price", "status", "updatedAt", "validMonths") SELECT "createdAt", "id", "kind", "name", "price", "status", "updatedAt", "validMonths" FROM "PackageType";
DROP TABLE "PackageType";
ALTER TABLE "new_PackageType" RENAME TO "PackageType";
CREATE INDEX "PackageType_storeId_idx" ON "PackageType"("storeId");
CREATE TABLE "new_PaymentRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "PaymentRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_PaymentRecord" ("amount", "id", "method", "orderId", "status") SELECT "amount", "id", "method", "orderId", "status" FROM "PaymentRecord";
DROP TABLE "PaymentRecord";
ALTER TABLE "new_PaymentRecord" RENAME TO "PaymentRecord";
CREATE INDEX "PaymentRecord_orderId_idx" ON "PaymentRecord"("orderId");
CREATE INDEX "PaymentRecord_storeId_idx" ON "PaymentRecord"("storeId");
CREATE TABLE "new_Pet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "breed" TEXT,
    "gender" TEXT DEFAULT 'UNKNOWN',
    "birthday" DATETIME,
    "weight" DECIMAL,
    "isNeutered" BOOLEAN NOT NULL DEFAULT false,
    "allergies" TEXT,
    "photoUrl" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Pet_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Pet" ("allergies", "birthday", "breed", "createdAt", "gender", "id", "isNeutered", "memberId", "name", "notes", "photoUrl", "updatedAt", "weight") SELECT "allergies", "birthday", "breed", "createdAt", "gender", "id", "isNeutered", "memberId", "name", "notes", "photoUrl", "updatedAt", "weight" FROM "Pet";
DROP TABLE "Pet";
ALTER TABLE "new_Pet" RENAME TO "Pet";
CREATE INDEX "Pet_storeId_idx" ON "Pet"("storeId");
CREATE TABLE "new_PetVaccine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "petId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vaccineDate" DATETIME NOT NULL,
    "nextDueDate" DATETIME,
    "vetName" TEXT,
    "notes" TEXT,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "PetVaccine_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_PetVaccine" ("id", "name", "nextDueDate", "notes", "petId", "vaccineDate", "vetName") SELECT "id", "name", "nextDueDate", "notes", "petId", "vaccineDate", "vetName" FROM "PetVaccine";
DROP TABLE "PetVaccine";
ALTER TABLE "new_PetVaccine" RENAME TO "PetVaccine";
CREATE INDEX "PetVaccine_petId_idx" ON "PetVaccine"("petId");
CREATE INDEX "PetVaccine_storeId_idx" ON "PetVaccine"("storeId");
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
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ProductCategory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Product_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Product_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Product" ("barcode", "brandId", "categoryId", "costPrice", "createdAt", "expiryDate", "id", "name", "productionDate", "retailPrice", "spec", "status", "stock", "supplierId", "updatedAt", "warningThreshold") SELECT "barcode", "brandId", "categoryId", "costPrice", "createdAt", "expiryDate", "id", "name", "productionDate", "retailPrice", "spec", "status", "stock", "supplierId", "updatedAt", "warningThreshold" FROM "Product";
DROP TABLE "Product";
ALTER TABLE "new_Product" RENAME TO "Product";
CREATE UNIQUE INDEX "Product_barcode_key" ON "Product"("barcode");
CREATE INDEX "Product_storeId_idx" ON "Product"("storeId");
CREATE TABLE "new_ProductBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "productId" TEXT NOT NULL,
    "skuId" TEXT,
    "batchNo" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "productionDate" DATETIME,
    "expiryDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "ProductBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProductBatch_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ProductBatch" ("batchNo", "createdAt", "expiryDate", "id", "productId", "productionDate", "quantity", "skuId") SELECT "batchNo", "createdAt", "expiryDate", "id", "productId", "productionDate", "quantity", "skuId" FROM "ProductBatch";
DROP TABLE "ProductBatch";
ALTER TABLE "new_ProductBatch" RENAME TO "ProductBatch";
CREATE INDEX "ProductBatch_productId_expiryDate_idx" ON "ProductBatch"("productId", "expiryDate");
CREATE INDEX "ProductBatch_productId_skuId_expiryDate_idx" ON "ProductBatch"("productId", "skuId", "expiryDate");
CREATE INDEX "ProductBatch_storeId_idx" ON "ProductBatch"("storeId");
CREATE TABLE "new_ProductCategory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_ProductCategory" ("id", "name", "sortOrder") SELECT "id", "name", "sortOrder" FROM "ProductCategory";
DROP TABLE "ProductCategory";
ALTER TABLE "new_ProductCategory" RENAME TO "ProductCategory";
CREATE UNIQUE INDEX "ProductCategory_name_key" ON "ProductCategory"("name");
CREATE INDEX "ProductCategory_storeId_idx" ON "ProductCategory"("storeId");
CREATE TABLE "new_ProductSku" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "barcode" TEXT,
    "costPrice" DECIMAL NOT NULL,
    "retailPrice" DECIMAL NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ON_SALE',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "ProductSku_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ProductSku" ("barcode", "costPrice", "createdAt", "id", "name", "productId", "retailPrice", "sortOrder", "status", "stock", "updatedAt") SELECT "barcode", "costPrice", "createdAt", "id", "name", "productId", "retailPrice", "sortOrder", "status", "stock", "updatedAt" FROM "ProductSku";
DROP TABLE "ProductSku";
ALTER TABLE "new_ProductSku" RENAME TO "ProductSku";
CREATE UNIQUE INDEX "ProductSku_barcode_key" ON "ProductSku"("barcode");
CREATE INDEX "ProductSku_productId_idx" ON "ProductSku"("productId");
CREATE INDEX "ProductSku_storeId_idx" ON "ProductSku"("storeId");
CREATE TABLE "new_RefundItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refundId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "amount" DECIMAL NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "RefundItem_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "RefundRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RefundItem_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_RefundItem" ("amount", "id", "name", "orderItemId", "quantity", "refundId") SELECT "amount", "id", "name", "orderItemId", "quantity", "refundId" FROM "RefundItem";
DROP TABLE "RefundItem";
ALTER TABLE "new_RefundItem" RENAME TO "RefundItem";
CREATE INDEX "RefundItem_refundId_idx" ON "RefundItem"("refundId");
CREATE INDEX "RefundItem_orderItemId_idx" ON "RefundItem"("orderItemId");
CREATE INDEX "RefundItem_storeId_idx" ON "RefundItem"("storeId");
CREATE TABLE "new_RefundRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "staffId" TEXT,
    "amount" DECIMAL NOT NULL,
    "balanceRefundAmount" DECIMAL NOT NULL DEFAULT 0,
    "externalRefundAmount" DECIMAL NOT NULL DEFAULT 0,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "RefundRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RefundRecord_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_RefundRecord" ("amount", "balanceRefundAmount", "createdAt", "externalRefundAmount", "id", "orderId", "reason", "staffId") SELECT "amount", "balanceRefundAmount", "createdAt", "externalRefundAmount", "id", "orderId", "reason", "staffId" FROM "RefundRecord";
DROP TABLE "RefundRecord";
ALTER TABLE "new_RefundRecord" RENAME TO "RefundRecord";
CREATE INDEX "RefundRecord_orderId_idx" ON "RefundRecord"("orderId");
CREATE INDEX "RefundRecord_storeId_idx" ON "RefundRecord"("storeId");
CREATE TABLE "new_Reminder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "memberId" TEXT,
    "petId" TEXT,
    "productId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "dueAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Reminder_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Reminder_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Reminder_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Reminder" ("createdAt", "detail", "dueAt", "id", "memberId", "petId", "productId", "refKey", "resolvedAt", "status", "title", "type") SELECT "createdAt", "detail", "dueAt", "id", "memberId", "petId", "productId", "refKey", "resolvedAt", "status", "title", "type" FROM "Reminder";
DROP TABLE "Reminder";
ALTER TABLE "new_Reminder" RENAME TO "Reminder";
CREATE UNIQUE INDEX "Reminder_refKey_key" ON "Reminder"("refKey");
CREATE INDEX "Reminder_status_dueAt_idx" ON "Reminder"("status", "dueAt");
CREATE INDEX "Reminder_type_idx" ON "Reminder"("type");
CREATE INDEX "Reminder_storeId_idx" ON "Reminder"("storeId");
CREATE TABLE "new_Service" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "standardPrice" DECIMAL NOT NULL,
    "durationMin" INTEGER,
    "commissionType" TEXT NOT NULL DEFAULT 'PERCENT',
    "commissionRate" DECIMAL,
    "commissionFixed" DECIMAL,
    "status" TEXT NOT NULL DEFAULT 'ON_SALE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "Service_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ServiceCategory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Service" ("categoryId", "commissionFixed", "commissionRate", "commissionType", "createdAt", "durationMin", "id", "name", "standardPrice", "status", "updatedAt") SELECT "categoryId", "commissionFixed", "commissionRate", "commissionType", "createdAt", "durationMin", "id", "name", "standardPrice", "status", "updatedAt" FROM "Service";
DROP TABLE "Service";
ALTER TABLE "new_Service" RENAME TO "Service";
CREATE INDEX "Service_storeId_idx" ON "Service"("storeId");
CREATE TABLE "new_ServiceCategory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_ServiceCategory" ("id", "name", "sortOrder") SELECT "id", "name", "sortOrder" FROM "ServiceCategory";
DROP TABLE "ServiceCategory";
ALTER TABLE "new_ServiceCategory" RENAME TO "ServiceCategory";
CREATE UNIQUE INDEX "ServiceCategory_name_key" ON "ServiceCategory"("name");
CREATE INDEX "ServiceCategory_storeId_idx" ON "ServiceCategory"("storeId");
CREATE TABLE "new_Staff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "position" TEXT,
    "hireDate" DATETIME,
    "baseSalary" DECIMAL NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "leaveDate" DATETIME,
    "leaveReason" TEXT,
    "leaveNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Staff" ("active", "baseSalary", "createdAt", "hireDate", "id", "leaveDate", "leaveNote", "leaveReason", "name", "note", "phone", "position", "updatedAt") SELECT "active", "baseSalary", "createdAt", "hireDate", "id", "leaveDate", "leaveNote", "leaveReason", "name", "note", "phone", "position", "updatedAt" FROM "Staff";
DROP TABLE "Staff";
ALTER TABLE "new_Staff" RENAME TO "Staff";
CREATE INDEX "Staff_active_idx" ON "Staff"("active");
CREATE INDEX "Staff_storeId_idx" ON "Staff"("storeId");
CREATE TABLE "new_StockLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "productId" TEXT NOT NULL,
    "skuId" TEXT,
    "type" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "orderId" TEXT,
    "batchId" TEXT,
    "remark" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "StockLog_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockLog_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StockLog_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductBatch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_StockLog" ("balanceAfter", "batchId", "createdAt", "id", "orderId", "productId", "quantity", "remark", "skuId", "type") SELECT "balanceAfter", "batchId", "createdAt", "id", "orderId", "productId", "quantity", "remark", "skuId", "type" FROM "StockLog";
DROP TABLE "StockLog";
ALTER TABLE "new_StockLog" RENAME TO "StockLog";
CREATE INDEX "StockLog_productId_createdAt_idx" ON "StockLog"("productId", "createdAt");
CREATE INDEX "StockLog_storeId_idx" ON "StockLog"("storeId");
CREATE TABLE "new_Stocktake" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stocktakeNo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "remark" TEXT,
    "staffId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" DATETIME,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Stocktake" ("confirmedAt", "createdAt", "id", "remark", "staffId", "status", "stocktakeNo") SELECT "confirmedAt", "createdAt", "id", "remark", "staffId", "status", "stocktakeNo" FROM "Stocktake";
DROP TABLE "Stocktake";
ALTER TABLE "new_Stocktake" RENAME TO "Stocktake";
CREATE UNIQUE INDEX "Stocktake_stocktakeNo_key" ON "Stocktake"("stocktakeNo");
CREATE INDEX "Stocktake_storeId_idx" ON "Stocktake"("storeId");
CREATE TABLE "new_StocktakeItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stocktakeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "skuId" TEXT,
    "bookQty" INTEGER NOT NULL,
    "actualQty" INTEGER NOT NULL,
    "diff" INTEGER NOT NULL DEFAULT 0,
    "storeId" TEXT NOT NULL DEFAULT 'local-store',
    CONSTRAINT "StocktakeItem_stocktakeId_fkey" FOREIGN KEY ("stocktakeId") REFERENCES "Stocktake" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StocktakeItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StocktakeItem_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_StocktakeItem" ("actualQty", "bookQty", "diff", "id", "productId", "skuId", "stocktakeId") SELECT "actualQty", "bookQty", "diff", "id", "productId", "skuId", "stocktakeId" FROM "StocktakeItem";
DROP TABLE "StocktakeItem";
ALTER TABLE "new_StocktakeItem" RENAME TO "StocktakeItem";
CREATE INDEX "StocktakeItem_stocktakeId_idx" ON "StocktakeItem"("stocktakeId");
CREATE INDEX "StocktakeItem_storeId_idx" ON "StocktakeItem"("storeId");
CREATE UNIQUE INDEX "StocktakeItem_stocktakeId_productId_skuId_key" ON "StocktakeItem"("stocktakeId", "productId", "skuId");
CREATE TABLE "new_StoreSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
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
INSERT INTO "new_StoreSettings" ("backupDir", "boardingDefaultDeposit", "boardingLargeDailyRate", "boardingMediumDailyRate", "boardingSmallDailyRate", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeName", "suspendBenefitOnZeroBalance", "updatedAt") SELECT "backupDir", "boardingDefaultDeposit", "boardingLargeDailyRate", "boardingMediumDailyRate", "boardingSmallDailyRate", "id", "memberExpiryReminderDays", "memberLevelConfig", "memberValidMonths", "phone", "refundDeductUsedDiscount", "refundFeeRate", "refundPrincipalOnly", "reminderEnabled", "renewRequireLevelThreshold", "requireFullBalancePay", "storeName", "suspendBenefitOnZeroBalance", "updatedAt" FROM "StoreSettings";
DROP TABLE "StoreSettings";
ALTER TABLE "new_StoreSettings" RENAME TO "StoreSettings";
CREATE UNIQUE INDEX "StoreSettings_storeId_key" ON "StoreSettings"("storeId");
CREATE TABLE "new_Supplier" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "phone" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeId" TEXT NOT NULL DEFAULT 'local-store'
);
INSERT INTO "new_Supplier" ("contact", "createdAt", "id", "name", "note", "phone") SELECT "contact", "createdAt", "id", "name", "note", "phone" FROM "Supplier";
DROP TABLE "Supplier";
ALTER TABLE "new_Supplier" RENAME TO "Supplier";
CREATE UNIQUE INDEX "Supplier_name_key" ON "Supplier"("name");
CREATE INDEX "Supplier_storeId_idx" ON "Supplier"("storeId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Store_status_idx" ON "Store"("status");

-- CreateIndex
CREATE INDEX "StoreMember_userId_idx" ON "StoreMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreMember_storeId_userId_key" ON "StoreMember"("storeId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreInvitation_inviteKey_key" ON "StoreInvitation"("inviteKey");

-- CreateIndex
CREATE INDEX "StoreInvitation_storeId_phone_idx" ON "StoreInvitation"("storeId", "phone");

-- CreateIndex
CREATE INDEX "OperationIdempotency_storeId_createdAt_idx" ON "OperationIdempotency"("storeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OperationIdempotency_storeId_opId_key" ON "OperationIdempotency"("storeId", "opId");

-- CreateIndex
CREATE INDEX "AuditLog_storeId_createdAt_idx" ON "AuditLog"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsCode_phone_purpose_idx" ON "SmsCode"("phone", "purpose");

-- CreateIndex
CREATE INDEX "SmsCode_requestId_idx" ON "SmsCode"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
