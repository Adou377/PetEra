-- 员工提成：规则快照 + 月度结算单
-- 1) OrderItem 增加提成规则快照（结算时冻结，服务改价改率不影响历史订单提成）
-- 2) 新增结算单表 CommissionPeriod / CommissionPeriodItem
--    锁定后金额与后续订单改动 / 退款彻底解耦，保证「已发工资不再变」
--
-- 存量订单行的快照字段保持 NULL：查询时回退服务当前值并标记「估算」，
-- 不做回填（回填需扫全表并重算历史，风险高于收益）。

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "commissionFixed" DECIMAL;
ALTER TABLE "OrderItem" ADD COLUMN "commissionRate" DECIMAL;
ALTER TABLE "OrderItem" ADD COLUMN "commissionType" TEXT;

-- CreateTable
CREATE TABLE "CommissionPeriod" (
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
    CONSTRAINT "CommissionPeriod_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CommissionPeriodItem" (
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
    CONSTRAINT "CommissionPeriodItem_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "CommissionPeriod" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CommissionPeriod_period_idx" ON "CommissionPeriod"("period");

-- CreateIndex
CREATE INDEX "CommissionPeriod_status_idx" ON "CommissionPeriod"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionPeriod_staffId_period_key" ON "CommissionPeriod"("staffId", "period");

-- CreateIndex
CREATE INDEX "CommissionPeriodItem_periodId_idx" ON "CommissionPeriodItem"("periodId");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionPeriodItem_periodId_orderItemId_key" ON "CommissionPeriodItem"("periodId", "orderItemId");

-- 修正存量服务的提成比例单位。
-- 运行期口径为「百分数数值」：30 表示 30%（与服务编辑弹窗「% 按实收比例」、
-- 服务列表「按 N%」展示一致）；但早期种子数据写成了比率 0.3 / 0.2，
-- 按运行期口径解释等于 0.3% / 0.2%，会让演示数据与真实配置的提成金额失真。
-- 仅精确匹配这两个已知错误值，不动其它（可能是用户自定义的）比例。
UPDATE "Service" SET "commissionRate" = 30 WHERE "commissionType" = 'PERCENT' AND "commissionRate" = 0.3;
UPDATE "Service" SET "commissionRate" = 20 WHERE "commissionType" = 'PERCENT' AND "commissionRate" = 0.2;
