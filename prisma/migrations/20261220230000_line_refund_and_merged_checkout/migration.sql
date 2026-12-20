-- 行级退款 + 寄养合并结算：
-- 1) OrderItem 增加名称快照、行实付、行级已退数量/金额
-- 2) 新增退款记录表 RefundRecord / RefundItem（每次退款可追溯到订单行）

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "name" TEXT;
ALTER TABLE "OrderItem" ADD COLUMN "paidAmount" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "OrderItem" ADD COLUMN "refundedAmount" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "OrderItem" ADD COLUMN "refundedQuantity" INTEGER NOT NULL DEFAULT 0;

-- 历史订单行实付回填（按行小计；新结算会精确分摊整单优惠/抹零，使各行合计等于订单实付）
UPDATE "OrderItem" SET "paidAmount" = "subtotal" WHERE "paidAmount" = 0;

-- CreateTable
CREATE TABLE "RefundRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "staffId" TEXT,
    "amount" DECIMAL NOT NULL,
    "balanceRefundAmount" DECIMAL NOT NULL DEFAULT 0,
    "externalRefundAmount" DECIMAL NOT NULL DEFAULT 0,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RefundRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RefundRecord_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RefundItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refundId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "amount" DECIMAL NOT NULL,
    CONSTRAINT "RefundItem_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "RefundRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RefundItem_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "RefundRecord_orderId_idx" ON "RefundRecord"("orderId");

-- CreateIndex
CREATE INDEX "RefundItem_refundId_idx" ON "RefundItem"("refundId");

-- CreateIndex
CREATE INDEX "RefundItem_orderItemId_idx" ON "RefundItem"("orderItemId");
