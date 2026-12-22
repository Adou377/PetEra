// 按外键依赖顺序分批落库
import { prisma } from "../db-client";
import { rows } from "./state";

type AnyRow = Record<string, unknown>;

const ORDER: Array<[string, string, number]> = [
  // [state.rows key, prisma delegate 名, 每批条数]
  ["brand", "brand", 100],
  ["supplier", "supplier", 100],
  ["productCategory", "productCategory", 100],
  ["serviceCategory", "serviceCategory", 100],
  ["staff", "staff", 100],
  ["cage", "cage", 100],
  ["service", "service", 100],
  ["product", "product", 100],
  ["productSku", "productSku", 200],
  ["productBatch", "productBatch", 500],
  ["member", "member", 100],
  ["pet", "pet", 200],
  ["petVaccine", "petVaccine", 500],
  ["dewormRecord", "dewormRecord", 500],
  ["packageType", "packageType", 100],
  ["packageItem", "packageItem", 100],
  ["order", "order", 200],
  ["package", "package", 500],
  ["orderItem", "orderItem", 500],
  ["paymentRecord", "paymentRecord", 500],
  ["refundRecord", "refundRecord", 500],
  ["refundItem", "refundItem", 500],
  ["packageRedemption", "packageRedemption", 500],
  ["boarding", "boarding", 500],
  ["appointment", "appointment", 500],
  ["balanceLog", "balanceLog", 500],
  ["cardRefundLog", "cardRefundLog", 100],
  ["couponTemplate", "couponTemplate", 100],
  ["coupon", "coupon", 500],
  ["stocktake", "stocktake", 100],
  ["stocktakeItem", "stocktakeItem", 500],
  ["stockLog", "stockLog", 500],
  ["expense", "expense", 500],
  ["commissionPeriod", "commissionPeriod", 100],
  ["commissionPeriodItem", "commissionPeriodItem", 500],
];

export async function insertAll() {
  // 插入前校验 orderItem 外键，便于定位脏行
  const orderIds = new Set((rows["order"] ?? []).map((r) => r["id"]));
  const serviceIds = new Set((rows["service"] ?? []).map((r) => r["id"]));
  const productIds = new Set((rows["product"] ?? []).map((r) => r["id"]));
  const pkgIds = new Set((rows["package"] ?? []).map((r) => r["id"]));
  const skuIds = new Set((rows["productSku"] ?? []).map((r) => r["id"]));
  const staffIds = new Set((rows["staff"] ?? []).map((r) => r["id"]));
  for (const it of rows["orderItem"] ?? []) {
    const bad: string[] = [];
    if (!orderIds.has(it["orderId"])) bad.push("orderId");
    if (it["serviceId"] && !serviceIds.has(it["serviceId"])) bad.push("serviceId");
    if (it["productId"] && !productIds.has(it["productId"])) bad.push("productId");
    if (it["packageId"] && !pkgIds.has(it["packageId"])) bad.push("packageId");
    if (it["skuId"] && !skuIds.has(it["skuId"])) bad.push("skuId");
    if (it["staffId"] && !staffIds.has(it["staffId"])) bad.push("staffId");
    if (bad.length > 0) {
      console.error(`外键缺失 orderItem ${it["id"]}: ${bad.join(",")}`, JSON.stringify(it).slice(0, 300));
    }
  }
  for (const [key, table, size] of ORDER) {
    const list = rows[key] ?? [];
    if (list.length === 0) continue;
    const delegate = (prisma as unknown as Record<string, { createMany: (a: { data: AnyRow[] }) => Promise<{ count: number }> }>)[table];
    if (!delegate) throw new Error(`未知表：${table}`);
    for (let i = 0; i < list.length; i += size) {
      const chunk = list.slice(i, i + size) as AnyRow[];
      await delegate.createMany({ data: chunk });
    }
    console.log(`  ✍  ${key}: ${list.length}`);
  }
}
