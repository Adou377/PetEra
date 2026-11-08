-- 会员体系迭代：终生成长值 → 储值即会员

-- AlterTable：Member 新增等级/到期/赠送金/累计折扣字段
ALTER TABLE "Member" ADD COLUMN "memberLevel" TEXT NOT NULL DEFAULT 'NORMAL';
ALTER TABLE "Member" ADD COLUMN "memberExpiresAt" DATETIME;
ALTER TABLE "Member" ADD COLUMN "lastRechargeAt" DATETIME;
ALTER TABLE "Member" ADD COLUMN "giftBalance" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "Member" ADD COLUMN "accumulatedDiscount" DECIMAL NOT NULL DEFAULT 0;

-- AlterTable：StoreSettings 新增会员规则配置
ALTER TABLE "StoreSettings" ADD COLUMN "memberValidMonths" INTEGER NOT NULL DEFAULT 12;
ALTER TABLE "StoreSettings" ADD COLUMN "suspendBenefitOnZeroBalance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "StoreSettings" ADD COLUMN "requireFullBalancePay" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "renewRequireLevelThreshold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "memberExpiryReminderDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "StoreSettings" ADD COLUMN "refundPrincipalOnly" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "StoreSettings" ADD COLUMN "refundDeductUsedDiscount" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "refundFeeRate" DECIMAL NOT NULL DEFAULT 0;

-- CreateTable：余额变动流水
CREATE TABLE "BalanceLog" (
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
    CONSTRAINT "BalanceLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable：退卡流水
CREATE TABLE "CardRefundLog" (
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
    "staffId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CardRefundLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BalanceLog_memberId_createdAt_idx" ON "BalanceLog"("memberId", "createdAt");

-- CreateIndex
CREATE INDEX "CardRefundLog_memberId_createdAt_idx" ON "CardRefundLog"("memberId", "createdAt");

-- 数据回填：按历史成长值换算等级（成长值门槛 0/500/2000/5000 元）
UPDATE "Member" SET "memberLevel" = CASE
    WHEN "growthValue" >= 5000 THEN 'DIAMOND'
    WHEN "growthValue" >= 2000 THEN 'GOLD'
    WHEN "growthValue" >= 500 THEN 'SILVER'
    ELSE 'NORMAL'
END;

-- 历史会员默认给予 12 个月权益有效期（按最近更新时间顺延）
UPDATE "Member"
SET "memberExpiresAt" = datetime("updatedAt", '+12 months'),
    "lastRechargeAt" = "updatedAt"
WHERE "memberLevel" <> 'NORMAL';
