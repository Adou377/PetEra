-- 盘点支持规格维度（P1-8）
--
-- 背景：盘点明细此前只有商品维度（StocktakeItem 一个商品一行），
-- 扫规格条码（ProductSku.barcode）无处存放实盘数 —— 多规格商品永远无法用扫码枪盘点。
-- 而即使把规格实盘数汇总到商品维度再「按顺序分摊」到规格，也是不对的：
-- 盘盈全进第一个规格、盘亏按顺序扣，与实际盘到的分布不符。
--
-- 改动：
--   1. StocktakeItem 增加 skuId（可空）：多规格商品按**规格**建行；无规格商品与历史单为 null。
--   2. 唯一键从 (stocktakeId, productId) 改为 (stocktakeId, productId, skuId)。
--      注：SQLite 的唯一索引不约束 NULL，skuId=null 的行（无规格商品 / 历史单）
--      不会被此索引挡住 —— 「一个商品要么一条无规格行、要么 N 条规格行」
--      由盘点单创建逻辑保证。
--
-- SQLite 不支持 ALTER TABLE ... ADD CONSTRAINT，加外键必须走重建表（Prisma 同款做法）。

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_StocktakeItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stocktakeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "skuId" TEXT,
    "bookQty" INTEGER NOT NULL,
    "actualQty" INTEGER NOT NULL,
    "diff" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StocktakeItem_stocktakeId_fkey" FOREIGN KEY ("stocktakeId") REFERENCES "Stocktake" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StocktakeItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StocktakeItem_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_StocktakeItem" ("actualQty", "bookQty", "diff", "id", "productId", "stocktakeId") SELECT "actualQty", "bookQty", "diff", "id", "productId", "stocktakeId" FROM "StocktakeItem";
DROP TABLE "StocktakeItem";
ALTER TABLE "new_StocktakeItem" RENAME TO "StocktakeItem";
CREATE INDEX "StocktakeItem_stocktakeId_idx" ON "StocktakeItem"("stocktakeId");
CREATE UNIQUE INDEX "StocktakeItem_stocktakeId_productId_skuId_key" ON "StocktakeItem"("stocktakeId", "productId", "skuId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
