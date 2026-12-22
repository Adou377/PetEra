// 清空全部业务数据（保留登录账号 User/Session/Account/Verification 与 StoreSettings 单例）
import type { PrismaClient } from "../../src/generated/prisma/client";

export async function clearBusinessData(db: PrismaClient) {
  // 按外键依赖从叶子到根删除；SQLite 关系链较长，逐表显式删除最稳妥
  const steps: Array<[string, () => Promise<unknown>]> = [
    ["PackageRedemption", () => db.packageRedemption.deleteMany({})],
    ["RefundItem", () => db.refundItem.deleteMany({})],
    ["RefundRecord", () => db.refundRecord.deleteMany({})],
    ["PaymentRecord", () => db.paymentRecord.deleteMany({})],
    ["OrderItem", () => db.orderItem.deleteMany({})],
    ["Order", () => db.order.deleteMany({})],
    ["CommissionPeriodItem", () => db.commissionPeriodItem.deleteMany({})],
    ["CommissionPeriod", () => db.commissionPeriod.deleteMany({})],
    ["Coupon", () => db.coupon.deleteMany({})],
    ["CouponTemplate", () => db.couponTemplate.deleteMany({})],
    ["Package", () => db.package.deleteMany({})],
    ["PackageItem", () => db.packageItem.deleteMany({})],
    ["PackageType", () => db.packageType.deleteMany({})],
    ["Boarding", () => db.boarding.deleteMany({})],
    ["Appointment", () => db.appointment.deleteMany({})],
    ["Cage", () => db.cage.deleteMany({})],
    ["StocktakeItem", () => db.stocktakeItem.deleteMany({})],
    ["Stocktake", () => db.stocktake.deleteMany({})],
    ["StockLog", () => db.stockLog.deleteMany({})],
    ["ProductBatch", () => db.productBatch.deleteMany({})],
    ["ProductSku", () => db.productSku.deleteMany({})],
    ["Product", () => db.product.deleteMany({})],
    ["Brand", () => db.brand.deleteMany({})],
    ["Supplier", () => db.supplier.deleteMany({})],
    ["ProductCategory", () => db.productCategory.deleteMany({})],
    ["Service", () => db.service.deleteMany({})],
    ["ServiceCategory", () => db.serviceCategory.deleteMany({})],
    ["DewormRecord", () => db.dewormRecord.deleteMany({})],
    ["PetVaccine", () => db.petVaccine.deleteMany({})],
    ["Pet", () => db.pet.deleteMany({})],
    ["CardRefundLog", () => db.cardRefundLog.deleteMany({})],
    ["BalanceLog", () => db.balanceLog.deleteMany({})],
    ["Reminder", () => db.reminder.deleteMany({})],
    ["Member", () => db.member.deleteMany({})],
    ["Staff", () => db.staff.deleteMany({})],
    ["Expense", () => db.expense.deleteMany({})],
  ];
  for (const [name, run] of steps) {
    const r = (await run()) as { count: number };
    console.log(`  🗑  ${name}: -${r.count}`);
  }
  console.log("✅ 业务数据已清空（登录账号与门店设置保留）");
}
