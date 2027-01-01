"use client";

import { create } from "zustand";
import type { PosMember } from "@/lib/contract/pos";

export type { PosMember };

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

export type PaymentEntry = {
  method: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  cents: number;
};

// 收银台寄养离店草稿：仅存在于购物车内存态；结算收银成功才正式离店
export type BoardingDraft = {
  boardingId: string;
  boardingNo: string;
  petName: string;
  cageCode: string;
  checkInAt: string;
  dailyRateCents: number;
  depositCents: number;
  // 离店时间（确认弹窗确定）
  actualCheckOutAt: string;
  // 手动优惠 / 加收服务费（分）
  discountCents: number;
  extraFeeCents: number;
  // 展示用标准寄养费（天数×日价 + 加收 − 优惠；未计会员折扣）
  standardFeeCents: number;
};

type PosCartState = {
  member: PosMember | null;
  items: CartItem[];
  payments: PaymentEntry[];
  editingPayment: boolean; // 支付面板是否展开
  lastOrderNo: string | null;
  // 当前载入的待结算订单（挂单 / 预约签到 / 寄养统一模型），结算时传 orderId
  pendingOrderId: string | null;
  pendingOrderNo: string | null;
  // 寄养来源单附带信息（source=BOARDING 时存在，供结算栏展示押金抵充）
  boardingInfo: {
    boardingId: string;
    boardingNo: string;
    petName: string;
    cageCode: string;
    checkInAt: string;
    checkOutAt: string;
    days: number;
    depositCents: number;
  } | null;
  // 整单抹零（分，T1）
  waiveCents: number;
  // 待自动载入的待结算单 id（寄养登记后「跳转收银台结账」：跳转前写入，收银台挂载时取单并清除）
  autoLoadOrderId: string | null;
  setAutoLoadOrderId: (id: string | null) => void;

  // 寄养离店草稿（可多只同单）：载入仅入车，结算才关单放笼位
  boardingDrafts: BoardingDraft[];
  addBoardingDraft: (draft: BoardingDraft) => void;
  removeBoardingDraft: (boardingId: string) => void;

  // 跨页「载入收银台」暂存：等待目标页挂载后再消费，避免未保存守卫取消时提前改状态
  pendingBringMember: { member: PosMember; at: number } | null;
  setPendingBringMember: (m: PosMember) => void;
  consumePendingBringMember: () => PosMember | null;

  // 会员
  setMember: (m: PosMember | null) => void;
  // 会员变动（切换/清空）时清空收银台已有信息：清单行、支付分配、抹零、
  // 寄养待离店草稿、已载入待结算单（结算后的小票 lastOrderNo 保留，不影响已弹出的电子小票）
  resetForMemberChange: (m: PosMember | null) => void;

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
    boardingInfo?: {
      boardingId: string;
      boardingNo: string;
      petName: string;
      cageCode: string;
      checkInAt: string;
      checkOutAt: string;
      days: number;
      depositCents: number;
    } | null;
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

export const usePosCart = create<PosCartState>((set, get) => ({
  member: null,
  items: [],
  payments: [],
  editingPayment: true, // 支付分配面板默认展开
  lastOrderNo: null,
  pendingOrderId: null,
  pendingOrderNo: null,
  boardingInfo: null,
  waiveCents: 0,
  autoLoadOrderId: null,
  setAutoLoadOrderId: (id) => set({ autoLoadOrderId: id }),
  boardingDrafts: [],
  pendingBringMember: null,
  setPendingBringMember: (m) => set({ pendingBringMember: { member: m, at: Date.now() } }),
  consumePendingBringMember: () => {
    const pending = get().pendingBringMember;
    set({ pendingBringMember: null });
    // 超过 10 秒视为失效，避免用户取消导航后手动进收银台被旧意图带入
    if (!pending || Date.now() - pending.at > 10_000) return null;
    return pending.member;
  },

  addBoardingDraft: (draft) =>
    set((s) => {
      // 同一只寄养不能重复加入；已存在则忽略
      if (s.boardingDrafts.some((d) => d.boardingId === draft.boardingId)) return s;
      const key = lineKey("BOARDING_FEE", draft.boardingId);
      if (s.items.some((i) => i.lineId === key)) return s;
      const item: CartItem = {
        lineId: key,
        kind: "BOARDING_FEE",
        refId: draft.boardingId,
        name: `寄养结算 · ${draft.boardingNo}（${draft.petName}）`,
        unitPriceCents: draft.standardFeeCents,
        quantity: 1,
        discount: discountFor({ kind: "BOARDING_FEE" }, s.member),
      };
      // 金额变化：清空支付分配、重置抹零（券由结算组件按新合计自动重校验）
      return {
        boardingDrafts: [...s.boardingDrafts, draft],
        items: [...s.items, item],
        payments: [],
        waiveCents: 0,
      };
    }),

  removeBoardingDraft: (boardingId) =>
    set((s) => ({
      boardingDrafts: s.boardingDrafts.filter((d) => d.boardingId !== boardingId),
      items: s.items.filter((i) => i.lineId !== lineKey("BOARDING_FEE", boardingId)),
      payments: [],
      waiveCents: 0,
    })),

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

  // 会员变动（切换/清空）：清空收银台已有信息，避免旧会员的行/草稿/待结算单带入新会员
  resetForMemberChange: (m) =>
    set({
      member: m,
      items: [],
      payments: [],
      editingPayment: true,
      pendingOrderId: null,
      pendingOrderNo: null,
      boardingInfo: null,
      waiveCents: 0,
      boardingDrafts: [],
    }),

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
      editingPayment: true,
      lastOrderNo: null,
      pendingOrderId: null,
      pendingOrderNo: null,
      boardingInfo: null,
      waiveCents: 0,
      boardingDrafts: [],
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
        boardingInfo: o.boardingInfo ?? null,
        waiveCents: o.waiveCents ?? 0,
        boardingDrafts: [],
      };
    }),

  clearPendingOrder: () =>
    set({
      pendingOrderId: null,
      pendingOrderNo: null,
      boardingInfo: null,
      items: [],
      payments: [],
      member: null,
      editingPayment: true,
      waiveCents: 0,
      boardingDrafts: [],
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
  // 套餐核销 0 金额、套餐购买按原价；服务 / 商品 / 寄养费用按等级折扣（与后端 quoteOrder 同口径）
  if (item.kind === "SERVICE") return member.serviceDiscount;
  if (item.kind === "PRODUCT") return member.productDiscount;
  if (item.kind === "BOARDING_FEE") return member.boardingDiscount;
  return 1;
}

// 当次改价后的原价单价（分）：未改价时取标准价
export function lineBaseUnitCents(
  item: Pick<CartItem, "unitPriceCents" | "customUnitPriceCents">
): number {
  return item.customUnitPriceCents ?? item.unitPriceCents;
}

// 折后单价（分）：直接指定最终价优先，其次手动折扣，最后会员折扣。
// 传入 member 时按当前会员实时重算，不再依赖入车时缓存的 item.discount，
// 避免会员权益变化后收银台显示价落后于服务端计价。
export function lineFinalUnitCents(
  item: CartItem,
  member?: PosMember | null
): number {
  if (item.finalPriceCents != null) return item.finalPriceCents;
  const rate =
    item.manualDiscount ??
    (member !== undefined ? discountFor(item, member) : item.discount);
  return Math.round(lineBaseUnitCents(item) * rate);
}

// 折后金额（分）
export function lineFinalCents(item: CartItem, member?: PosMember | null): number {
  return lineFinalUnitCents(item, member) * item.quantity;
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
  const discountTotalCents = items.reduce((s, i) => s + lineFinalCents(i, member), 0);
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
