// 购物车行 → 挂单明细的唯一转换：改原价后的金额作原价快照，折扣/指定价一并带走。
// 手动挂单、自动挂单与跨页「载入收银台」前的挂单共用本实现。
import type { CartItem } from "@/stores/pos-cart";
import type { SettleLineInput } from "@/lib/contract/pos";

export function toPendingLines(items: CartItem[]): SettleLineInput[] {
  return items.map((i) => ({
    kind: i.kind,
    refId: i.refId,
    name: i.name,
    unitPriceCents: i.customUnitPriceCents ?? i.unitPriceCents,
    quantity: i.quantity,
    discount: i.discount,
    ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
    ...(i.manualDiscount != null ? { manualDiscount: i.manualDiscount } : {}),
    ...(i.finalPriceCents != null ? { finalPriceCents: i.finalPriceCents } : {}),
    ...(i.staffId ? { staffId: i.staffId } : {}),
    ...(i.skuId ? { skuId: i.skuId } : {}),
    ...(i.skuName ? { skuName: i.skuName } : {}),
  }));
}
