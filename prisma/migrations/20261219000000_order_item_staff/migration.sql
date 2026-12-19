-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "staffId" TEXT REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "OrderItem_staffId_idx" ON "OrderItem"("staffId");
