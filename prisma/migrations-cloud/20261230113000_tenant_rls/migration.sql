-- P1-4: 共享库行级隔离（RLS）兜底，37 张业务表强制按 app.store_id 过滤
-- 应用连接必须使用非表所有者角色（无 BYPASSRLS）且在事务内 SET LOCAL app.store_id

ALTER TABLE "Staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Staff" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Staff"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "CommissionPeriod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommissionPeriod" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "CommissionPeriod"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "CommissionPeriodItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommissionPeriodItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "CommissionPeriodItem"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Member" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Member" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Member"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "BalanceLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BalanceLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "BalanceLog"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "CardRefundLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CardRefundLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "CardRefundLog"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Pet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Pet" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Pet"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "PetVaccine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PetVaccine" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "PetVaccine"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "DewormRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DewormRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "DewormRecord"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "ServiceCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ServiceCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ServiceCategory"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Service" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Service" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Service"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "ProductCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ProductCategory"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Brand" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Brand" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Brand"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Supplier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Supplier" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Supplier"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Product" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Product" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Product"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "ProductSku" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductSku" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ProductSku"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Order" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Order"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "OrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "OrderItem"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "PaymentRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "PaymentRecord"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "RefundRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RefundRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "RefundRecord"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "RefundItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RefundItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "RefundItem"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "PackageType" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PackageType" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "PackageType"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "PackageItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PackageItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "PackageItem"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Package" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Package" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Package"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "PackageRedemption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PackageRedemption" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "PackageRedemption"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Cage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Cage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Cage"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Boarding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Boarding" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Boarding"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Appointment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Appointment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Appointment"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "ProductBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductBatch" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ProductBatch"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Stocktake" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Stocktake" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Stocktake"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "StocktakeItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StocktakeItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StocktakeItem"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "StockLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StockLog"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Reminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Reminder" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Reminder"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Expense"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "CouponTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CouponTemplate" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "CouponTemplate"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "Coupon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Coupon" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Coupon"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "StoreSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StoreSettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StoreSettings"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));
