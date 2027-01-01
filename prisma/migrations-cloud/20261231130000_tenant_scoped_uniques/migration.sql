-- P1-2: 业务唯一约束租户化（全局唯一 → (storeId, x) 复合唯一）
-- 允许不同门店使用相同会员手机号、分类/品牌/供应商名称、商品条码、笼位编号、
-- 订单号 / 寄养单号 / 盘点单号 / 券码，避免第二家门店直接 P2002。

-- Member.phone
DROP INDEX "Member_phone_key";
CREATE UNIQUE INDEX "Member_storeId_phone_key" ON "Member"("storeId", "phone");

-- ServiceCategory.name
DROP INDEX "ServiceCategory_name_key";
CREATE UNIQUE INDEX "ServiceCategory_storeId_name_key" ON "ServiceCategory"("storeId", "name");

-- ProductCategory.name
DROP INDEX "ProductCategory_name_key";
CREATE UNIQUE INDEX "ProductCategory_storeId_name_key" ON "ProductCategory"("storeId", "name");

-- Brand.name
DROP INDEX "Brand_name_key";
CREATE UNIQUE INDEX "Brand_storeId_name_key" ON "Brand"("storeId", "name");

-- Supplier.name
DROP INDEX "Supplier_name_key";
CREATE UNIQUE INDEX "Supplier_storeId_name_key" ON "Supplier"("storeId", "name");

-- Product.barcode
DROP INDEX "Product_barcode_key";
CREATE UNIQUE INDEX "Product_storeId_barcode_key" ON "Product"("storeId", "barcode");

-- ProductSku.barcode
DROP INDEX "ProductSku_barcode_key";
CREATE UNIQUE INDEX "ProductSku_storeId_barcode_key" ON "ProductSku"("storeId", "barcode");

-- Cage.code
DROP INDEX "Cage_code_key";
CREATE UNIQUE INDEX "Cage_storeId_code_key" ON "Cage"("storeId", "code");

-- Stocktake.stocktakeNo
DROP INDEX "Stocktake_stocktakeNo_key";
CREATE UNIQUE INDEX "Stocktake_storeId_stocktakeNo_key" ON "Stocktake"("storeId", "stocktakeNo");

-- Order.orderNo
DROP INDEX "Order_orderNo_key";
CREATE UNIQUE INDEX "Order_storeId_orderNo_key" ON "Order"("storeId", "orderNo");

-- Boarding.boardingNo
DROP INDEX "Boarding_boardingNo_key";
CREATE UNIQUE INDEX "Boarding_storeId_boardingNo_key" ON "Boarding"("storeId", "boardingNo");

-- Coupon.code
DROP INDEX "Coupon_code_key";
CREATE UNIQUE INDEX "Coupon_storeId_code_key" ON "Coupon"("storeId", "code");
