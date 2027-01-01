// 订单条目展示名唯一实现（纯函数，零依赖，渲染层与主进程可共用）。
//
// 名称优先级：明细快照 name → 服务 / 商品 / 套餐类型名 → 类型标签；
// 规格名（skuName）统一以「（规格）」追加。小票、订单详情与退款记录必须共用本实现。

export const ORDER_ITEM_KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "套餐核销",
  PACKAGE: "套餐购买",
};

export type OrderItemNameLike = {
  kind: string;
  name?: string | null;
  skuName?: string | null;
  service?: { name: string } | null;
  product?: { name: string } | null;
  package?: { packageType: { name: string } } | null;
};

export function orderItemName(item: OrderItemNameLike): string {
  const base =
    item.name ??
    item.service?.name ??
    item.product?.name ??
    item.package?.packageType.name ??
    ORDER_ITEM_KIND_LABEL[item.kind] ??
    item.kind;
  return item.skuName ? `${base}（${item.skuName}）` : base;
}
