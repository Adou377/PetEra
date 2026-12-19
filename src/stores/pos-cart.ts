"use client";

import { create } from "zustand";
import type { MemberBenefitStatus } from "@/lib/contract/members";

// 收银台购物车（Zustand）
// 金额一律用分（Int），避免浮点误差

export type CartItemKind =
  | "SERVICE"
  | "PRODUCT"
  | "BOARDING_FEE"
  | "PACKAGE_REDEMPTION"
  | "PACKAGE";

export type CartItem = {
  lineId: string; // 客户端唯一 key（kind+refId 去重）
  kind: CartItemKind;
  refId: string;
  name: string;
  unitPriceCents: number; // 标准价（分）
  quantity: number;
  discount: number; // 0-1 会员折扣率（由 store 计算）
  stock?: number; // 商品当前库存（用于限制数量/缺货标记）
  // 手动折扣率（T1：存在时覆盖会员折扣；挂单快照取单后继续生效）
  manualDiscount?: number;
  // 当次修改原价（单位分；undefined 表示使用 unitPriceCents 标准价）
  customUnitPriceCents?: number;
  // 直接指定最终单价（分；存在时忽略折扣计算）
  finalPriceCents?: number;
  // 服务项销售员（员工名册 id；null/undefined = 老板）
  staffId?: string | null;
  // PACKAGE_REDEMPTION：被核销的套餐内项目类型（kind 为 PACKAGE_REDEMPTION 时必需）
  redeemKind?: "SERVICE" | "PRODUCT";
  // P0-4：商品规格（有规格的商品同 refId 不同规格视为不同行）
  skuId?: string | null;
  skuName?: string | null;
};

export type PosMember = {
  id: string;
  name: string;
  phone: string;
  memberLevel: string;
  levelLabel: string;
  memberExpiresAt: string | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  serviceDiscount: number;
  productDiscount: number;
  boardingDiscount: number;
};

export type PaymentEntry = {
  method: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  cents: number;
};

type PosCartState = {
  member: PosMember | null;
  items: CartItem[];
  payments: PaymentEntry[];
  editingPayment: boolean; // 支付面板是否展开
  lastOrderNo: string | null;
  // 当前载入的待结算订单（挂单 / 预约签到统一模型），结算时传 orderId
  pendingOrderId: string | null;
  pendingOrderNo: string | null;
  // 整单抹零（分，T1）
  waiveCents: number;

  // 会员
  setMember: (m: PosMember | null) => void;

  // 购物车
  addItem: (item: Omit<CartItem, "lineId" | "quantity" | "discount">) => void;
  removeItem: (lineId: string) => void;
  increment: (lineId: string) => void;
  decrement: (lineId: string) => void;
  setLineManualDiscount: (lineId: string, rate: number | null) => void;
  setLineOriginalPrice: (lineId: string, cents: number | null) => void;
  setLineFinalPrice: (lineId: string, cents: number | null) => void;
  setLineStaff: (lineId: string, staffId: string | null) => void;
  setWaiveCents: (cents: number) => void;
  clear: () => void;

  // 待结算订单
  loadPendingOrder: (o: {
    orderId: string;
    orderNo: string;
    member: PosMember | null;
    items: (Omit<CartItem, "lineId" | "discount">)[];
    waiveCents?: number;
  }) => void;
  clearPendingOrder: () => void;

  // 支付
  setPayments: (payments: PaymentEntry[]) => void;
  setEditingPayment: (v: boolean) => void;
  setLastOrderNo: (no: string | null) => void;
};

const lineKey = (
  kind: CartItemKind,
  refId: string,
  redeemKind?: string,
  skuId?: string | null
): string => {
  // 套餐组合中同一套餐可能含多个服务/商品项目，需按被核销项目类型区分行
  const base =
    kind === "PACKAGE_REDEMPTION"
      ? `${kind}:${refId}:${redeemKind ?? ""}`
      : `${kind}:${refId}`;
  // P0-4：同商品的不同规格拆成独立行
  return skuId ? `${base}:${skuId}` : base;
};

export const usePosCart = create<PosCartState>((set) => ({
  member: null,
  items: [],
  payments: [],
  editingPayment: false,
  lastOrderNo: null,
  pendingOrderId: null,
  pendingOrderNo: null,
  waiveCents: 0,

  setMember: (m) => {
    // 切换会员时重新计算折扣（手动折扣行保留 manualDiscount，不被覆盖）
    set((s) => {
      const member = m;
      const items = s.items.map((item) => ({
        ...item,
        discount: item.manualDiscount ?? discountFor(item, member),
      }));
      // 清空支付分配
      return { member, items, payments: [] };
    });
  },

  addItem: (item) =>
    set((s) => {
      const key = lineKey(item.kind, item.refId, item.redeemKind, item.skuId);
      const existing = s.items.find((i) => i.lineId === key);
      if (existing) {
        return {
          items: s.items.map((i) =>
            i.lineId === key
              ? {
                  ...i,
                  quantity: Math.min(
                    i.quantity + 1,
                    i.stock != null ? i.stock : 999
                  ),
                }
              : i
          ),
          payments: [],
        };
      }
      const newItem: CartItem = {
        ...item,
        lineId: key,
        quantity: 1,
        discount: discountFor(item, s.member),
      };
      return { items: [...s.items, newItem], payments: [] };
    }),

  removeItem: (lineId) =>
    set((s) => ({
      items: s.items.filter((i) => i.lineId !== lineId),
      payments: [],
    })),

  increment: (lineId) =>
    set((s) => ({
      items: s.items.map((i) =>
        i.lineId === lineId
          ? {
              ...i,
              quantity: Math.min(
                i.quantity + 1,
                i.stock != null ? i.stock : 999
              ),
            }
          : i
      ),
      payments: [],
    })),

  decrement: (lineId) =>
    set((s) => ({
      items: s.items
        .map((i) =>
          i.lineId === lineId ? { ...i, quantity: Math.max(1, i.quantity - 1) } : i
        ),
      payments: [],
    })),

  clear: () =>
    set({
      items: [],
      payments: [],
      member: null,
      editingPayment: false,
      lastOrderNo: null,
      pendingOrderId: null,
      pendingOrderNo: null,
      waiveCents: 0,
    }),

  setLineManualDiscount: (lineId, rate) =>
    set((s) => ({
      items: s.items.map((i) =>
        i.lineId === lineId
          ? {
              ...i,
              manualDiscount: rate ?? undefined,
              discount: rate ?? discountFor(i, s.member),
            }
          : i
      ),
      payments: [],
    })),

  setLineOriginalPrice: (lineId, cents) =>
    set((s) => ({
      items: s.items.map((i) => {
        if (i.lineId !== lineId) return i;
        const next =
          cents == null || !Number.isFinite(cents)
            ? undefined
            : Math.max(0, Math.round(cents));
        return {
          ...i,
          customUnitPriceCents:
            next === undefined || next === i.unitPriceCents ? undefined : next,
        };
      }),
      payments: [],
    })),

  setLineFinalPrice: (lineId, cents) =>
    set((s) => ({
      items: s.items.map((i) =>
        i.lineId === lineId
          ? {
              ...i,
              finalPriceCents:
                cents == null || !Number.isFinite(cents)
                  ? undefined
                  : Math.max(0, Math.round(cents)),
            }
          : i
      ),
      payments: [],
    })),

  setLineStaff: (lineId, staffId) =>
    set((s) => ({
      items: s.items.map((i) =>
        i.lineId === lineId ? { ...i, staffId } : i
      ),
      payments: [],
    })),

  setWaiveCents: (cents) =>
    set({
      waiveCents: Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0,
      payments: [],
    }),

  loadPendingOrder: (o) =>
    set(() => {
      // 载入待结算订单（挂单 / 预约签到）：会员 + 按当前等级算折扣 + 清空旧支付分配
      const items: CartItem[] = o.items.map((item) => ({
        ...item,
        lineId: lineKey(item.kind, item.refId, item.redeemKind, item.skuId),
        quantity: item.quantity ?? 1,
        discount: item.manualDiscount ?? discountFor(item, o.member),
      }));
      return {
        member: o.member,
        items,
        payments: [],
        pendingOrderId: o.orderId,
        pendingOrderNo: o.orderNo,
        waiveCents: o.waiveCents ?? 0,
      };
    }),

  clearPendingOrder: () =>
    set({
      pendingOrderId: null,
      pendingOrderNo: null,
      items: [],
      payments: [],
      member: null,
      editingPayment: false,
      waiveCents: 0,
    }),

  setPayments: (payments) => set({ payments }),
  setEditingPayment: (v) => set({ editingPayment: v }),
  setLastOrderNo: (no) => set({ lastOrderNo: no }),
}));

// ============ 计算 ============

function discountFor(
  item: Pick<CartItem, "kind">,
  member: PosMember | null
): number {
  if (!member) return 1;
  // 套餐核销 0 金额、寄养费用不打折，仅服务/商品按等级折扣
  if (item.kind === "SERVICE") return member.serviceDiscount;
  if (item.kind === "PRODUCT") return member.productDiscount;
  return 1;
}

// 当次改价后的原价单价（分）：未改价时取标准价
export function lineBaseUnitCents(
  item: Pick<CartItem, "unitPriceCents" | "customUnitPriceCents">
): number {
  return item.customUnitPriceCents ?? item.unitPriceCents;
}

// 折后单价（分）：直接指定最终价优先，其次手动折扣，最后会员折扣
export function lineFinalUnitCents(item: CartItem): number {
  if (item.finalPriceCents != null) return item.finalPriceCents;
  const rate = item.manualDiscount ?? item.discount;
  return Math.round(lineBaseUnitCents(item) * rate);
}

// 折后金额（分）
export function lineFinalCents(item: CartItem): number {
  return lineFinalUnitCents(item) * item.quantity;
}

// 整单抹零方式：
// JIAO = 抹到角，舍去分位，应收保留到 0.1 元（12.34 → 12.30）
// YUAN = 抹到元，舍去角、分，应收保留到整元（12.34 → 12.00）
export type WaiveMode = "JIAO" | "YUAN";

// 返回该方式下应抹去的金额（分），结果恒在 [0, totalCents] 内
export function waiveAmountFor(totalCents: number, mode: WaiveMode): number {
  if (!Number.isInteger(totalCents) || totalCents <= 0) return 0;
  return totalCents % (mode === "JIAO" ? 10 : 100);
}

export function useCartTotals() {
  const items = usePosCart((s) => s.items);
  const member = usePosCart((s) => s.member);
  const waiveCentsRaw = usePosCart((s) => s.waiveCents);

  const rawTotalCents = items.reduce(
    (s, i) => s + lineBaseUnitCents(i) * i.quantity,
    0
  );
  const discountTotalCents = items.reduce((s, i) => s + lineFinalCents(i), 0);
  const savedCents = rawTotalCents - discountTotalCents;
  // 抹零不得超过折后合计
  const waiveCents = Math.min(waiveCentsRaw, discountTotalCents);
  const finalTotalCents = discountTotalCents - waiveCents;

  return {
    member,
    itemCount: items.length,
    rawTotalCents,
    discountTotalCents,
    waiveCents,
    finalTotalCents,
    savedCents,
  };
}
