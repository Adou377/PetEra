-- 彻底下线积分体系（用户确认项目尚未投产，无归档需求）
-- 删除积分表、积分列，并清理积分兑换产生的库存流水；
-- 其余会员、订单、余额、成长值等业务数据保持不变。

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

-- 1) 删除积分兑换产生的库存流水（无独立业务含义，不保留归档）
DELETE FROM "StockLog"
WHERE "redemptionId" IS NOT NULL OR "type" = 'REDEMPTION_OUT';

-- 2) 重建 StockLog，移除 redemptionId 列及其外键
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
    CONSTRAINT "StockLog_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockLog_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StockLog_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductBatch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_StockLog" ("id", "productId", "skuId", "type", "quantity", "balanceAfter", "orderId", "batchId", "remark", "createdAt")
SELECT "id", "productId", "skuId", "type", "quantity", "balanceAfter", "orderId", "batchId", "remark", "createdAt" FROM "StockLog";
DROP TABLE "StockLog";
ALTER TABLE "new_StockLog" RENAME TO "StockLog";
CREATE INDEX "StockLog_productId_createdAt_idx" ON "StockLog"("productId", "createdAt");

-- 3) 删除积分相关表（先子表后父表）
DROP TABLE "PointsLog";
DROP TABLE "PointsBatch";
DROP TABLE "PointsRedemption";

-- 4) 删除积分相关列
ALTER TABLE "Product" DROP COLUMN "allowPointsRedeem";
ALTER TABLE "Product" DROP COLUMN "pointsCost";
ALTER TABLE "Order" DROP COLUMN "hasPointsItem";
ALTER TABLE "StoreSettings" DROP COLUMN "pointsPerYuan";
ALTER TABLE "StoreSettings" DROP COLUMN "pointsValidMonths";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
