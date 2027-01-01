-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "BalanceLog" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Boarding" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Cage" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CardRefundLog" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CommissionPeriod" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CommissionPeriodItem" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CouponTemplate" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "DewormRecord" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Package" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PackageItem" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PackageRedemption" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PackageType" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PaymentRecord" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Pet" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PetVaccine" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ProductBatch" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ProductCategory" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ProductSku" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "RefundItem" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "RefundRecord" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ServiceCategory" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "mode" TEXT,
ADD COLUMN     "storeId" TEXT;

-- AlterTable
ALTER TABLE "Staff" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "StockLog" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Stocktake" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "StocktakeItem" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN     "storeId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "storeId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "Store" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreMember" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'OWNER',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "invitedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreInvitation" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "inviterId" TEXT NOT NULL,
    "inviteKey" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationIdempotency" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "opId" TEXT NOT NULL,
    "opType" TEXT NOT NULL,
    "resultJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationIdempotency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsCode" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT,
    "purpose" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "provider" TEXT NOT NULL,
    "requestId" TEXT,
    "invitationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsCode_pkey" PRIMARY KEY ("id")
);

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
CREATE INDEX "Appointment_storeId_idx" ON "Appointment"("storeId");

-- CreateIndex
CREATE INDEX "BalanceLog_storeId_idx" ON "BalanceLog"("storeId");

-- CreateIndex
CREATE INDEX "Boarding_storeId_idx" ON "Boarding"("storeId");

-- CreateIndex
CREATE INDEX "Brand_storeId_idx" ON "Brand"("storeId");

-- CreateIndex
CREATE INDEX "Cage_storeId_idx" ON "Cage"("storeId");

-- CreateIndex
CREATE INDEX "CardRefundLog_storeId_idx" ON "CardRefundLog"("storeId");

-- CreateIndex
CREATE INDEX "CommissionPeriod_storeId_idx" ON "CommissionPeriod"("storeId");

-- CreateIndex
CREATE INDEX "CommissionPeriodItem_storeId_idx" ON "CommissionPeriodItem"("storeId");

-- CreateIndex
CREATE INDEX "Coupon_storeId_idx" ON "Coupon"("storeId");

-- CreateIndex
CREATE INDEX "CouponTemplate_storeId_idx" ON "CouponTemplate"("storeId");

-- CreateIndex
CREATE INDEX "DewormRecord_storeId_idx" ON "DewormRecord"("storeId");

-- CreateIndex
CREATE INDEX "Expense_storeId_idx" ON "Expense"("storeId");

-- CreateIndex
CREATE INDEX "Member_storeId_idx" ON "Member"("storeId");

-- CreateIndex
CREATE INDEX "Order_storeId_idx" ON "Order"("storeId");

-- CreateIndex
CREATE INDEX "OrderItem_storeId_idx" ON "OrderItem"("storeId");

-- CreateIndex
CREATE INDEX "Package_storeId_idx" ON "Package"("storeId");

-- CreateIndex
CREATE INDEX "PackageItem_storeId_idx" ON "PackageItem"("storeId");

-- CreateIndex
CREATE INDEX "PackageRedemption_storeId_idx" ON "PackageRedemption"("storeId");

-- CreateIndex
CREATE INDEX "PackageType_storeId_idx" ON "PackageType"("storeId");

-- CreateIndex
CREATE INDEX "PaymentRecord_storeId_idx" ON "PaymentRecord"("storeId");

-- CreateIndex
CREATE INDEX "Pet_storeId_idx" ON "Pet"("storeId");

-- CreateIndex
CREATE INDEX "PetVaccine_storeId_idx" ON "PetVaccine"("storeId");

-- CreateIndex
CREATE INDEX "Product_storeId_idx" ON "Product"("storeId");

-- CreateIndex
CREATE INDEX "ProductBatch_storeId_idx" ON "ProductBatch"("storeId");

-- CreateIndex
CREATE INDEX "ProductCategory_storeId_idx" ON "ProductCategory"("storeId");

-- CreateIndex
CREATE INDEX "ProductSku_storeId_idx" ON "ProductSku"("storeId");

-- CreateIndex
CREATE INDEX "RefundItem_storeId_idx" ON "RefundItem"("storeId");

-- CreateIndex
CREATE INDEX "RefundRecord_storeId_idx" ON "RefundRecord"("storeId");

-- CreateIndex
CREATE INDEX "Reminder_storeId_idx" ON "Reminder"("storeId");

-- CreateIndex
CREATE INDEX "Service_storeId_idx" ON "Service"("storeId");

-- CreateIndex
CREATE INDEX "ServiceCategory_storeId_idx" ON "ServiceCategory"("storeId");

-- CreateIndex
CREATE INDEX "Staff_storeId_idx" ON "Staff"("storeId");

-- CreateIndex
CREATE INDEX "StockLog_storeId_idx" ON "StockLog"("storeId");

-- CreateIndex
CREATE INDEX "Stocktake_storeId_idx" ON "Stocktake"("storeId");

-- CreateIndex
CREATE INDEX "StocktakeItem_storeId_idx" ON "StocktakeItem"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreSettings_storeId_key" ON "StoreSettings"("storeId");

-- CreateIndex
CREATE INDEX "Supplier_storeId_idx" ON "Supplier"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
