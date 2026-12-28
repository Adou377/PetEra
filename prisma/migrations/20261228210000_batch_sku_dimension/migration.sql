-- 批次支持规格维度（P2-8）
--
-- 背景：ProductBatch 此前只有商品维度（productId + batchNo），没有 skuId。
-- 多规格商品（同一商品多个 ProductSku）的所有批次混在一起，无法区分归属：
--   · 按规格出库（deductStockFEFO 带 skuId）时，FEFO 会从**任意规格**的批次扣货 ——
--     小包出库扣掉大包的批次，效期预警与批次台账同时失真；
--   · 退款回库（restockToBatch）按「原批次」回溯时，同商品不同规格会互相串味；
--   · 多规格商品的批次数量恒等于商品总库存，看不出每个规格各有多少货。
--
-- 改动：
--   1. ProductBatch 增加 skuId（可空）：批次归属到规格；无规格商品与历史批次为 null。
--   2. 新增索引 (productId, skuId, expiryDate)：按规格做 FEFO 时的检索路径。
--
-- 历史数据处理：既有批次一律置 skuId = null（视为「商品级 / 无规格批次」）。
--   · 语义上诚实 —— 旧批次本来就没有规格信息，硬猜反而会串味。
--   · 运行时兼容：按规格出库时找不到该规格的批次，会走「无批次余量」兜底路径
--     （商品库存已正确扣减，批次台账不动），并在 FEFO 逻辑注释中说明。
--   · 多规格商品的旧批次在首次按规格出入库后自然分裂为各规格的新批次。
--
-- SQLite 不支持 ALTER TABLE ... ADD CONSTRAINT，加外键必须走重建表（Prisma 同款做法）。

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ProductBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "productId" TEXT NOT NULL,
    "skuId" TEXT,
    "batchNo" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "productionDate" DATETIME,
    "expiryDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProductBatch_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ProductBatch" ("batchNo", "createdAt", "expiryDate", "id", "productId", "productionDate", "quantity") SELECT "batchNo", "createdAt", "expiryDate", "id", "productId", "productionDate", "quantity" FROM "ProductBatch";
DROP TABLE "ProductBatch";
ALTER TABLE "new_ProductBatch" RENAME TO "ProductBatch";
CREATE INDEX "ProductBatch_productId_expiryDate_idx" ON "ProductBatch"("productId", "expiryDate");
CREATE INDEX "ProductBatch_productId_skuId_expiryDate_idx" ON "ProductBatch"("productId", "skuId", "expiryDate");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
