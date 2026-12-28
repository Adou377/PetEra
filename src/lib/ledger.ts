import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma, PaymentMethod, ProductBatch } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  addMonths,
  baseLevelKey,
  getLevelByKey,
  levelForRecharge,
  maxLevelKey,
  resolveBenefit,
  resolveLevels,
  type BenefitStatus,
} from "@/lib/member-level";
import type { OrderReceipt } from "@/lib/contract/orders";
import { toCents, toYuan } from "@/lib/format";

// 记账核心（设计文档 §2.3–2.7）
// 所有金额用分为单位（Int），避免浮点误差；落库时转 Decimal。
// 金额运算一律整数运算。

// 分 ⇄ 元（统一口径见 @/lib/format，此处 re-export 兼容既有引用）
export { toCents, toYuan };

// 生成业务单号：日期 + 12 位随机十六进制（48 bit 空间），避免 4 位随机数在
// @unique 约束下高频碰撞导致结算/入住失败；格式保持「前缀 + 日期 + 后缀」。
function datePart(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function randomSuffix(): string {
  return randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
}

export function generateNo(prefix: string): string {
  return `${prefix}${datePart(new Date())}${randomSuffix()}`;
}

// 生成默认批次号（P1-B）：B + 入库日期 + 随机后缀
export function genBatchNo(): string {
  return `B${datePart(new Date())}${randomSuffix()}`;
}

// ============ 批次出库/回库（P1-B） ============
// 出库按 FEFO（先到期先出）：批次 expiryDate ASC、createdAt ASC，无效期批次排最后；
// 批次余量不足时，剩余部分直接从商品库存扣减（兼容无批次旧数据），
// 商品总库存先行条件扣减（updateMany stock >= qty）防并发超卖。
export async function deductStockFEFO(
  tx: Tx,
  productId: string,
  quantity: number,
  extra: {
    type: "SALE_OUT" | "WASTAGE";
    orderId?: string;
    remark?: string;
    // P0-4：按规格扣减（先扣 SKU 库存，再扣商品总库存）
    skuId?: string;
  }
): Promise<void> {
  if (quantity <= 0) return;

  if (extra.skuId) {
    const skuResult = await tx.productSku.updateMany({
      where: { id: extra.skuId, stock: { gte: quantity } },
      data: { stock: { decrement: quantity } },
    });
    if (skuResult.count === 0) {
      const sku = await tx.productSku.findUnique({
        where: { id: extra.skuId },
        select: { name: true, stock: true },
      });
      throw new Error(`规格库存不足：${sku?.name ?? ""}（剩余 ${sku?.stock ?? 0}）`);
    }
  }

  const result = await tx.product.updateMany({
    where: { id: productId, stock: { gte: quantity } },
    data: { stock: { decrement: quantity } },
  });
  if (result.count === 0) {
    const p = await tx.product.findUnique({
      where: { id: productId },
      select: { name: true, stock: true },
    });
    if (!p) throw new Error("商品不存在");
    throw new Error(`库存不足：${p.name}（剩余 ${p.stock}）`);
  }
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { stock: true },
  });
  const balanceAfter = product?.stock ?? 0;

  // FEFO 扣批次
  // P2-8：批次按**规格**定位 —— 同商品不同规格的批次不能混用，
  //   否则小包出库会扣掉大包的批次，效期预警与退款回库全部串味。
  //   规格维度优先；无规格商品（skuId 为空）才走商品维度的批次。
  let remaining = quantity;
  const batches = await tx.productBatch.findMany({
    where: {
      productId,
      ...(extra.skuId ? { skuId: extra.skuId } : { skuId: null }),
      quantity: { gt: 0 },
    },
  });
  batches.sort((a, b) => {
    const ea = a.expiryDate ? a.expiryDate.getTime() : Infinity;
    const eb = b.expiryDate ? b.expiryDate.getTime() : Infinity;
    if (ea !== eb) return ea - eb;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantity, remaining);
    await tx.productBatch.update({
      where: { id: batch.id },
      data: { quantity: { decrement: take } },
    });
    await tx.stockLog.create({
      data: {
        productId,
        type: extra.type,
        quantity: -take,
        balanceAfter,
        batchId: batch.id,
        skuId: extra.skuId,
        orderId: extra.orderId,
        remark: extra.remark,
      },
    });
    remaining -= take;
  }

  // 无批次余量部分（旧数据兼容），直接记商品维度日志
  if (remaining > 0) {
    await tx.stockLog.create({
      data: {
        productId,
        type: extra.type,
        quantity: -remaining,
        balanceAfter,
        skuId: extra.skuId,
        orderId: extra.orderId,
        remark: extra.remark,
      },
    });
  }
}

// 退款/退货回库（RETURN_IN）：优先加回原批次（若存在且未过期）；
// 原批次不存在/已过期则新建默认批次（expiryDate 取商品当前效期）。
export async function restockToBatch(
  tx: Tx,
  productId: string,
  quantity: number,
  extra: {
    orderId?: string;
    remark?: string;
    preferredBatchId?: string;
    // P0-4：退货回规格库存
    skuId?: string;
  }
): Promise<void> {
  if (quantity <= 0) return;

  if (extra.skuId) {
    await tx.productSku.update({
      where: { id: extra.skuId },
      data: { stock: { increment: quantity } },
    });
  }
  await tx.product.update({
    where: { id: productId },
    data: { stock: { increment: quantity } },
  });
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { stock: true, expiryDate: true },
  });
  const balanceAfter = product?.stock ?? 0;
  const now = new Date();

  let target: ProductBatch | null = null;
  if (extra.preferredBatchId) {
    target = await tx.productBatch.findFirst({
      where: {
        id: extra.preferredBatchId,
        productId,
        // P2-8：原批次必须属于同一规格 —— 否则回库会把货记到别的规格的批次上
        ...(extra.skuId ? { skuId: extra.skuId } : {}),
        quantity: { gt: 0 },
        OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
      },
    });
  }
  if (!target) {
    // P2-8：优先回**同规格**的批次；没有则回商品维度的批次（历史数据兼容），
    //   再没有才新建。混规格回库会把货记到别的规格头上。
    const candidates = await tx.productBatch.findMany({
      where: {
        productId,
        quantity: { gt: 0 },
        OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
      },
    });
    const sameSku = extra.skuId
      ? candidates.filter((b) => b.skuId === extra.skuId)
      : candidates.filter((b) => !b.skuId);
    const pool = sameSku.length > 0 ? sameSku : candidates;
    pool.sort((a, b) => {
      const ea = a.expiryDate ? a.expiryDate.getTime() : Infinity;
      const eb = b.expiryDate ? b.expiryDate.getTime() : Infinity;
      return ea - eb;
    });
    target = pool[0] ?? null;
  }

  let batchId: string;
  let remark = extra.remark ?? "退货回库";
  if (target) {
    batchId = target.id;
    await tx.productBatch.update({
      where: { id: target.id },
      data: { quantity: { increment: quantity } },
    });
  } else {
    const created = await tx.productBatch.create({
      data: {
        productId,
        skuId: extra.skuId ?? null,
        batchNo: genBatchNo(),
        quantity,
        expiryDate: product?.expiryDate ?? null,
      },
    });
    batchId = created.id;
    remark = `${remark}（原批次不可用，新建批次）`;
  }

  await tx.stockLog.create({
    data: {
      productId,
      type: "RETURN_IN",
      quantity,
      balanceAfter,
      batchId,
      skuId: extra.skuId,
      orderId: extra.orderId,
      remark,
    },
  });
}

export type Tx = Prisma.TransactionClient;

// ============ 会员权益（储值即会员） ============

// 结算 / 展示统一入口：折扣率由服务端按会员权益状态判定，前端不再自行推导
export function resolveMemberBenefit(
  member: {
    memberLevel: string;
    memberExpiresAt: Date | null;
    balance: unknown;
  },
  settings:
    | {
        suspendBenefitOnZeroBalance: boolean;
        requireFullBalancePay: boolean;
        memberLevelConfig?: unknown;
      }
    | null
    | undefined,
  orderTotalCents?: number
) {
  return resolveBenefit(
    {
      memberLevel: member.memberLevel,
      memberExpiresAt: member.memberExpiresAt,
      balanceCents: toCents(Number(member.balance)),
    },
    {
      rules: {
        suspendBenefitOnZeroBalance: settings?.suspendBenefitOnZeroBalance ?? true,
        requireFullBalancePay: settings?.requireFullBalancePay ?? false,
      },
      levels: resolveLevels(settings?.memberLevelConfig),
      ...(orderTotalCents != null ? { orderTotalCents } : {}),
    }
  );
}

export type CartLineInput = {
  kind: "SERVICE" | "PRODUCT" | "BOARDING_FEE" | "PACKAGE_REDEMPTION" | "PACKAGE";
  refId: string; // serviceId / productId / packageId
  name: string;
  unitPriceCents: number; // 标准价（折扣前，分）
  quantity: number;
  discount: number; // 0-1 会员折扣率，1=无折扣
  redeemKind?: "SERVICE" | "PRODUCT"; // PACKAGE_REDEMPTION 时：被核销的套餐内项目类型
  // 手动折扣率（P0-T1）：存在时覆盖会员折扣，区间 (0,1]
  manualDiscount?: number;
  // 直接指定最终单价（分）：存在时覆盖折扣计算
  finalPriceCents?: number;
  // 服务项销售员（员工名册 id；空 = 老板）
  staffId?: string | null;
  // P0-4：商品规格（kind=PRODUCT 且有规格时）
  skuId?: string;
};

// ============ 统一计价（quoteOrder）============
// 结算与寄养预览共用同一口径：逐行折扣 → 券（与会员折扣互斥取更优）→ 抹零 → 应付。
// 纯函数：不查库；会员权益由 resolveMemberBenefit 计算，券规则由 resolveCouponForQuote 解析后传入。
// 任何调用方（普通结算 / 寄养结算 / 寄养预览）都必须经此函数，避免口径漂移导致「实收与应收不一致」。

export type QuoteCouponRule = {
  couponId: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  value: number; // 元（FIXED_AMOUNT 减额 / DISCOUNT 折扣百分比）
  threshold: number; // 元，0 = 无门槛
};

export type OrderQuote = {
  lineAmounts: (CartLineInput & { unitCents: number; subtotalCents: number })[];
  preDiscountTotalCents: number; // 折前合计
  totalCents: number; // 行折后合计（券前、抹零前）
  couponBenefitCents: number; // 券优惠额
  couponId: string | null;
  finalBaseCents: number; // 券后、抹零前
  waiveCents: number;
  payableCents: number; // 券后、抹零后（最终应付）
  memberDiscountCents: number; // 仅会员等级折扣，不含手动折扣 / 券 / 抹零
};

export function quoteOrder(input: {
  lines: CartLineInput[];
  member: { memberLevel: string; memberExpiresAt: Date | null; balance: unknown } | null;
  settings:
    | {
        suspendBenefitOnZeroBalance: boolean;
        requireFullBalancePay: boolean;
        memberLevelConfig?: unknown;
      }
    | null
    | undefined;
  coupon: QuoteCouponRule | null;
  waiveCents: number;
}): OrderQuote {
  const { lines, member, settings, coupon } = input;
  if (lines.length === 0) throw new Error("订单为空");

  // 1. 折前合计
  const preDiscountTotalCents = lines.reduce(
    (s, l) => s + l.unitPriceCents * l.quantity,
    0
  );
  const benefit = member
    ? resolveMemberBenefit(member, settings, preDiscountTotalCents)
    : null;

  // 2. 逐行折后金额（会员折扣由服务端按权益状态判定；manualDiscount 覆盖，finalPriceCents 优先）
  const lineAmounts = lines.map((l) => {
    if (l.manualDiscount != null && !(l.manualDiscount > 0 && l.manualDiscount <= 1)) {
      throw new Error(`折扣率无效：${l.name}`);
    }
    if (
      l.finalPriceCents != null &&
      (!Number.isInteger(l.finalPriceCents) || l.finalPriceCents < 0)
    ) {
      throw new Error(`最终价格无效：${l.name}`);
    }
    const memberRate = !benefit
      ? 1
      : l.kind === "SERVICE"
        ? benefit.serviceDiscount
        : l.kind === "PRODUCT"
          ? benefit.productDiscount
          : l.kind === "BOARDING_FEE"
            ? benefit.boardingDiscount
            : 1;
    const rate = l.manualDiscount ?? memberRate;
    const unit =
      l.finalPriceCents != null
        ? l.finalPriceCents
        : Math.round(l.unitPriceCents * rate);
    return { ...l, unitCents: unit, subtotalCents: unit * l.quantity };
  });
  const totalCents = lineAmounts.reduce((s, l) => s + l.subtotalCents, 0);

  // 3. 券抵扣（与会员等级折扣互斥取更优，避免叠加导致负价；金额基于折前原价）
  let finalBaseCents = totalCents;
  let couponBenefitCents = 0;
  let couponId: string | null = null;
  if (coupon) {
    const thresholdCents = toCents(coupon.threshold);
    if (thresholdCents > 0 && preDiscountTotalCents < thresholdCents) {
      throw new Error(`订单需满 ${toYuan(thresholdCents).toFixed(2)} 元可用该券`);
    }
    const value = Number(coupon.value);
    const benefitCents =
      coupon.type === "FIXED_AMOUNT"
        ? Math.min(toCents(value), preDiscountTotalCents)
        : Math.round(preDiscountTotalCents * (value / 100));
    const couponOnly = preDiscountTotalCents - benefitCents;
    if (couponOnly < finalBaseCents) finalBaseCents = couponOnly;
    couponBenefitCents = benefitCents;
    couponId = coupon.couponId;
  }

  // 4. 整单抹零：0 ≤ waive ≤ 券后应付基数
  const waiveCents = input.waiveCents ?? 0;
  if (!Number.isInteger(waiveCents) || waiveCents < 0)
    throw new Error("抹零金额无效");
  if (waiveCents > finalBaseCents) throw new Error("抹零金额超过订单金额");
  const payableCents = finalBaseCents - waiveCents;

  // 5. 累计已享会员等级折扣（仅会员折扣，不含手动折扣 / 券 / 抹零）
  const memberDiscountCents = lineAmounts.reduce((s, l) => {
    if (!benefit || benefit.status !== "ACTIVE") return s;
    if (l.manualDiscount != null || l.finalPriceCents != null) return s;
    if (l.kind !== "SERVICE" && l.kind !== "PRODUCT" && l.kind !== "BOARDING_FEE")
      return s;
    return s + (l.unitPriceCents - l.unitCents) * l.quantity;
  }, 0);

  return {
    lineAmounts,
    preDiscountTotalCents,
    totalCents,
    couponBenefitCents,
    couponId,
    finalBaseCents,
    waiveCents,
    payableCents,
    memberDiscountCents,
  };
}

// 券规则解析：查库 + 状态/归属/有效期校验（不传 orderAmount；门槛校验在 quoteOrder 内基于折前合计）
export async function resolveCouponForQuote(
  tx: Tx,
  code: string | undefined,
  memberId: string | null
): Promise<QuoteCouponRule | null> {
  if (!code) return null;
  const coupon = await tx.coupon.findUnique({
    where: { code },
    include: { template: true },
  });
  if (!coupon) throw new Error("优惠券不存在");
  if (coupon.status !== "AVAILABLE") throw new Error("优惠券不可用（已使用或作废）");
  if (coupon.expiresAt < new Date()) throw new Error("优惠券已过期");
  // D3：模板停用只停止新发券 / 新领券，存量券在有效期内仍可核销
  if (coupon.memberId && coupon.memberId !== memberId) {
    throw new Error("该优惠券不适用于当前会员");
  }
  if (coupon.memberId && !memberId) {
    throw new Error("该优惠券已绑定会员，需选择对应会员下单");
  }
  if (new Date() < coupon.template.startAt) throw new Error("券活动尚未开始");
  return {
    couponId: coupon.id,
    type: coupon.template.type,
    value: Number(coupon.template.value),
    threshold: Number(coupon.template.threshold),
  };
}

export type SettleOrderInput = {
  memberId: string | null;
  // 销售 / 服务人员（员工名册，可空：老板开单不关联）
  staffId: string | null;
  lines: CartLineInput[];
  payments: { method: string; cents: number }[];
  // 整单抹零（分，P0-T1）：折后合计中舍去的尾数
  waiveCents?: number;
  // P1-D：优惠券码（可空）
  couponCode?: string;
  // 结算已有 PENDING 订单（挂单 / 预约签到）：复用原单号与创建时间
  orderId?: string;
};

export type SettleResult = {
  orderId: string;
  orderNo: string;
  totalCents: number;
  receipt: OrderReceipt;
};

// ============ 电子小票（P0-1） ============

const ITEM_KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "套餐核销",
  PACKAGE: "套餐购买",
};

// 依据订单当前数据构建小票快照（结算事务内调用，余额为扣增后的最新值）
export async function buildReceiptSnapshot(
  tx: Tx,
  orderId: string
): Promise<OrderReceipt> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      member: { select: { id: true, name: true, phone: true, balance: true } },
      staff: { select: { name: true } },
      items: {
        include: {
          service: { select: { name: true } },
          product: { select: { name: true, spec: true } },
          package: { select: { packageType: { select: { name: true } } } },
        },
      },
      paymentRecords: true,
    },
  });
  if (!order) throw new Error("订单不存在");

  const store = await tx.storeSettings.findUnique({ where: { id: 1 } });

  const coupon = order.couponId
    ? await tx.coupon.findUnique({
        where: { id: order.couponId },
        include: { template: { select: { name: true } } },
      })
    : null;

  const receipt: OrderReceipt = {
    orderNo: order.orderNo,
    createdAt: order.createdAt.toISOString(),
    storeName: store?.storeName ?? "宠纪 PetEra",
    storePhone: store?.phone ?? null,
    staffName: order.staff?.name ?? null,
    memberName: order.member?.name ?? null,
    memberPhone: order.member?.phone ?? null,
    items: order.items.map((i) => ({
      name:
        i.name ??
        i.service?.name ??
        i.product?.name ??
        i.package?.packageType.name ??
        ITEM_KIND_LABEL[i.kind] ??
        i.kind,
      spec: i.skuName ?? i.product?.spec ?? null,
      quantity: i.quantity,
      unitCents: toCents(Number(i.unitPrice)),
      subtotalCents: toCents(Number(i.subtotal)),
    })),
    totalCents: toCents(Number(order.totalAmount)),
    discountCents: toCents(Number(order.discountAmount)),
    waiveCents: toCents(Number(order.waiveAmount)),
    actualCents: toCents(Number(order.actualAmount)),
    balancePaidCents: toCents(Number(order.balanceAmount)),
    payments: order.paymentRecords.map((p) => ({
      method: p.method,
      cents: toCents(Number(p.amount)),
    })),
    balanceAfterCents: order.member ? toCents(Number(order.member.balance)) : null,
    couponName: coupon?.template.name ?? null,
  };

  await tx.order.update({
    where: { id: order.id },
    data: { receiptSnapshot: receipt as unknown as never },
  });
  return receipt;
}

// ============ 订单结算 ============

// 将 total（分）按权重分摊为整数份（最大余数法）：每份非负、合计精确等于 total。
// 用于把整单实付（含会员折扣 / 券 / 抹零）分摊到每一个订单行，作为行级退款的「行实付」上限。
export function allocateCents(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  if (total <= 0) return weights.map(() => 0);
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (sum <= 0) return weights.map(() => 0);
  const floors: number[] = [];
  const fractions: { index: number; frac: number }[] = [];
  let used = 0;
  weights.forEach((w, index) => {
    const raw = (total * Math.max(0, w)) / sum;
    const base = Math.floor(raw);
    floors.push(base);
    used += base;
    fractions.push({ index, frac: raw - base });
  });
  let remain = total - used;
  fractions.sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let k = 0; remain > 0; k++) {
    floors[fractions[k % fractions.length].index] += 1;
    remain -= 1;
  }
  return floors;
}

// 拆出 settleOrderTx 供寄养离店结算在统一事务内复用（保证原子性），
// 避免寄养结算跨两个事务时一段成功一段失败造成资金/笼位不一致。
export async function settleOrderTx(
  tx: Tx,
  input: SettleOrderInput
): Promise<SettleResult> {
  if (input.lines.length === 0) throw new Error("订单为空");

  // WS3/WS5：结算已有 PENDING 订单（挂单 / 预约签到）时更新原单，不加新订单
  let existingOrder: {
    id: string;
    orderNo: string;
    memberId: string | null;
    staffId: string | null;
  } | null = null;
  if (input.orderId) {
    const found = await tx.order.findUnique({
      where: { id: input.orderId },
      select: { id: true, orderNo: true, status: true, memberId: true, staffId: true },
    });
    if (!found) throw new Error("订单不存在");
    if (found.status !== "PENDING") throw new Error("订单已结算或已关闭");
    existingOrder = {
      id: found.id,
      orderNo: found.orderNo,
      memberId: found.memberId,
      staffId: found.staffId,
    };
  }
  const memberId = input.memberId ?? existingOrder?.memberId ?? null;

  let member:
    | {
        id: string;
        name: string;
        balance: number;
        giftBalance: number;
        memberLevel: string;
        memberExpiresAt: Date | null;
      }
    | null = null;
  let balanceCents = 0;
  let giftBalanceCents = 0;
  if (memberId) {
    const m = await tx.member.findUnique({ where: { id: memberId } });
    if (!m) throw new Error("会员不存在");
    member = {
      id: m.id,
      name: m.name,
      balance: Number(m.balance),
      giftBalance: Number(m.giftBalance),
      memberLevel: m.memberLevel,
      memberExpiresAt: m.memberExpiresAt,
    };
    balanceCents = toCents(Number(m.balance));
    giftBalanceCents = toCents(Number(m.giftBalance));
  }

  const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });

  // 1~1.5 统一计价：逐行折扣 → 券（互斥取更优）→ 抹零 → 应付。
  //    与寄养预览共用 quoteOrder，杜绝「实收与应收不一致」。
  const couponRule = await resolveCouponForQuote(tx, input.couponCode, memberId);
  const quote = quoteOrder({
    lines: input.lines,
    member,
    settings,
    coupon: couponRule,
    waiveCents: input.waiveCents ?? 0,
  });
  const {
    lineAmounts,
    preDiscountTotal,
    finalBaseCents,
    payableCents,
    waiveCents,
    couponId: orderCouponId,
    memberDiscountCents,
  } = {
    lineAmounts: quote.lineAmounts,
    preDiscountTotal: quote.preDiscountTotalCents,
    finalBaseCents: quote.finalBaseCents,
    payableCents: quote.payableCents,
    waiveCents: quote.waiveCents,
    couponId: quote.couponId,
    memberDiscountCents: quote.memberDiscountCents,
  };

  // 2. 实收必须等于应付。历史前端取整可能产生 ±1 分尾差：并入一笔非储值支付，
  //    保证订单金额与支付流水一致（不再出现「订单记应付、流水记实收」的永久差额）。
  const payments = input.payments.map((p) => ({ ...p }));
  const paidCents = payments.reduce((s, p) => s + p.cents, 0);
  const tailDiff = payableCents - paidCents;
  if (tailDiff !== 0) {
    if (Math.abs(tailDiff) > 1) throw new Error("实收与应收不一致");
    let adjustIndex = payments.findIndex(
      (p) => p.method !== "BALANCE" && p.cents + tailDiff >= 0
    );
    // 纯余额支付场景：仅在余额充足时把尾差并入余额支付
    if (adjustIndex < 0) {
      const balanceIndex = payments.findIndex((p) => p.method === "BALANCE");
      const after = (payments[balanceIndex]?.cents ?? 0) + tailDiff;
      if (balanceIndex >= 0 && after >= 0 && after <= balanceCents) {
        adjustIndex = balanceIndex;
      }
    }
    if (adjustIndex < 0) throw new Error("实收与应收不一致");
    payments[adjustIndex].cents += tailDiff;
  }

  const balancePaidCents =
    payments.find((p) => p.method === "BALANCE")?.cents ?? 0;

  // 3. 校验余额支付（余额充足；会员等级不再限制单笔抵扣上限）
  if (balancePaidCents > balanceCents) throw new Error("储值余额不足");

  // 5. 校验商品库存（用条件查询确保并发安全，扣减时再用条件 update 二次校验）
  const productLines = lineAmounts.filter((l) => l.kind === "PRODUCT");
  for (const line of productLines) {
    const product = await tx.product.findUnique({ where: { id: line.refId } });
    if (!product) throw new Error(`商品不存在：${line.name}`);
    if (line.skuId) {
      // P0-4：有规格时以规格库存为准
      const sku = await tx.productSku.findFirst({
        where: { id: line.skuId, productId: line.refId },
      });
      if (!sku) throw new Error(`商品规格不存在：${line.name}`);
      if (sku.stock < line.quantity)
        throw new Error(`库存不足：${line.name}（${sku.name}）`);
    } else if (product.stock < line.quantity) {
      throw new Error(`库存不足：${line.name}`);
    }
  }

  // 6. 校验套餐核销可用性（缓存 packageType 供后续出库复用，避免重复查询）
  const redemptionLines = lineAmounts.filter(
    (l) => l.kind === "PACKAGE_REDEMPTION"
  );
  const pkgCache = new Map<string, { items: { kind: string; productId: string | null; quantity: number }[] }>();
  for (const line of redemptionLines) {
    if (!member) throw new Error("套餐核销需选择会员");
    const pkg = await tx.package.findUnique({
      where: { id: line.refId },
      include: { packageType: { include: { items: true } } },
    });
    if (!pkg || pkg.memberId !== member.id)
      throw new Error(`套餐不存在或不属于该会员：${line.name}`);
    if (pkg.status !== "ACTIVE" || pkg.expiresAt < new Date())
      throw new Error(`套餐不可用：${line.name}`);
    pkgCache.set(line.refId, {
      items: pkg.packageType.items.map((i) => ({
        kind: i.kind,
        productId: i.productId,
        quantity: i.quantity,
      })),
    });
    // 校验该项剩余次数（redeemKind = 被核销的套餐内项目类型）
    if (!line.redeemKind) throw new Error("套餐核销缺少项目类型");
    const item = pkg.packageType.items.find((i) => i.kind === line.redeemKind);
    if (!item) throw new Error(`套餐不包含该项目：${line.name}`);
    // 统计该项目已核销次数
    // P2-4：优先用核销记录自带的 `redeemKind`；历史记录该字段为空时回退查 orderItem。
    //   orderItem 被删（重新结算会 deleteMany 明细）时，两边都取不到 → 不计入额度
    //   （宁可少算也不虚高：少算只是少扣次数，多算会让会员超额核销）。
    const redemptions = await tx.packageRedemption.findMany({
      where: { packageId: pkg.id },
      include: { orderItem: { select: { redeemKind: true } } },
    });
    const usedForKind = redemptions
      .filter((r) => (r.redeemKind ?? r.orderItem?.redeemKind) === line.redeemKind)
      .reduce((s, r) => s + r.quantity, 0);
    if (usedForKind + line.quantity > item.quantity)
      throw new Error(`套餐次数不足：${line.name}`);
    // 套餐内商品核销需同时校验实物库存
    if (line.redeemKind === "PRODUCT" && item.productId) {
      const product = await tx.product.findUnique({
        where: { id: item.productId },
      });
      if (!product) throw new Error(`套餐商品不存在：${line.name}`);
      if (product.stock < line.quantity)
        throw new Error(`库存不足：${line.name}`);
    }
  }

  // 6.5 校验套餐购买可用性
  const packageLines = lineAmounts.filter((l) => l.kind === "PACKAGE");
  const packageIdByRef = new Map<string, string>();
  for (const line of packageLines) {
    if (!member) throw new Error("购买套餐需选择会员");
    const pkgType = await tx.packageType.findUnique({
      where: { id: line.refId },
    });
    if (!pkgType || pkgType.status !== "ON_SALE")
      throw new Error(`套餐已下架或不存在：${line.name}`);
    if (line.unitCents !== toCents(Number(pkgType.price)))
      throw new Error(`套餐价格不符：${line.name}`);
  }

  // 7. 创建订单，或更新已有 PENDING 订单（挂单 / 预约签到）
  //    discountAmount 含行折扣 + 券优惠（若采用券）的总折让；抹零独立记 waiveAmount
  const orderData = {
    memberId,
    // 结算已载入的待结算单时，未指定销售员则沿用原单销售员：
    // 预约签到的 PENDING 单带指派员工，若此处写成 null 会把原单销售员抹掉。
    staffId: input.staffId ?? existingOrder?.staffId ?? null,
    status: "PAID" as const,
    totalAmount: toYuan(preDiscountTotal),
    discountAmount: toYuan(preDiscountTotal - finalBaseCents),
    waiveAmount: toYuan(waiveCents),
    actualAmount: toYuan(payableCents),
    balanceAmount: toYuan(balancePaidCents),
    // P1-D：使用的优惠券
    couponId: orderCouponId,
    remark: redemptionLines.length > 0 ? "含套餐核销" : null,
  };
  let order: { id: string; orderNo: string };
  if (existingOrder) {
    // PENDING 订单尚无支付 / 核销记录：清空原明细后按当前购物车重建，保留原单号
    //
    // P2-4：删明细前必须先清掉**该单的套餐核销记录**。
    //   `PackageRedemption.orderItemId` 指向 OrderItem，明细被删后核销记录就成了孤儿
    //   （orderItemId 悬空 → 查出来的 redeemKind 是 undefined）：
    //   · 显示侧漏算已用次数 → 剩余次数虚高；
    //   · 校验侧同样漏算 → 能超额核销。
    //   重新结算是「替换购物车」，旧核销本就不该继续占用次数，所以直接清除。
    const staleRedemptions = await tx.packageRedemption.findMany({
      where: { orderItem: { orderId: existingOrder.id } },
      select: { id: true, packageId: true },
    });
    if (staleRedemptions.length > 0) {
      await tx.packageRedemption.deleteMany({
        where: { id: { in: staleRedemptions.map((r) => r.id) } },
      });
      // 卡状态恢复：核销次数被清掉后，不能还停在 USED_UP
      for (const pkgId of new Set(staleRedemptions.map((r) => r.packageId))) {
        const pkg = await tx.package.findUnique({
          where: { id: pkgId },
          include: { packageType: { include: { items: true } } },
        });
        if (!pkg) continue;
        const used = await tx.packageRedemption.aggregate({
          where: { packageId: pkgId },
          _sum: { quantity: true },
        });
        const totalUsed = used._sum.quantity ?? 0;
        const totalQty = pkg.packageType.items.reduce((s, i) => s + i.quantity, 0);
        if (totalUsed < totalQty && pkg.status === "USED_UP") {
          await tx.package.update({
            where: { id: pkgId },
            data: { status: pkg.expiresAt < new Date() ? "EXPIRED" : "ACTIVE" },
          });
        }
      }
    }
    await tx.orderItem.deleteMany({ where: { orderId: existingOrder.id } });
    await tx.order.update({ where: { id: existingOrder.id }, data: orderData });
    order = { id: existingOrder.id, orderNo: existingOrder.orderNo };
  } else {
    const created = await tx.order.create({
      data: { orderNo: generateNo("ORD"), ...orderData },
    });
    order = { id: created.id, orderNo: created.orderNo };
  }

  // 7.1 P1-D：券置 USED（条件 updateMany 防并发双花）
  if (orderCouponId) {
    const used = await tx.coupon.updateMany({
      where: { id: orderCouponId, status: "AVAILABLE" },
      data: { status: "USED", orderId: order.id, usedAt: new Date() },
    });
    if (used.count === 0) throw new Error("优惠券已被使用，请刷新后重试");
  }

  // 7.5 创建已售套餐记录（每行 PACKAGE 独立成卡，售出不扣商品库存）
  for (const line of packageLines) {
    const pkgType = await tx.packageType.findUnique({
      where: { id: line.refId },
    });
    if (!pkgType) continue;
    const now = new Date();
    const expiry = new Date(now);
    expiry.setMonth(expiry.getMonth() + pkgType.validMonths);
    for (let i = 0; i < line.quantity; i++) {
      const created = await tx.package.create({
        data: {
          packageTypeId: pkgType.id,
          memberId: member!.id,
          orderId: order.id,
          purchasedAt: now,
          expiresAt: expiry,
          status: "ACTIVE",
        },
      });
      // OrderItem.packageId 是单值字段，只能记该行的「代表卡」（首张）。
      // 其余卡靠 Package.orderId 关联订单；退款作废按「订单 + 行退款张数」精确处理，
      // 不依赖这个单值映射（见 refundOrder 的「套餐卡作废」段）。
      if (!packageIdByRef.has(line.refId)) {
        packageIdByRef.set(line.refId, created.id);
      }
    }
  }

  // 7.9 行级实付分摊：按行折后小计比例把整单实付分摊到每一行（合计精确等于实付），
  //     供行级部分退款校验「可退上限」使用（paidAmount）。
  const paidAllocations = allocateCents(
    payableCents,
    lineAmounts.map((l) => l.subtotalCents)
  );

  // 8. 创建条目（按行记录对应 itemId，供套餐核销关联；PRODUCT 行快照商品进价成本 P1-C）
  const itemIds: string[] = [];
  const productIds = productLines.map((l) => l.refId);
  const productsWithCost = productIds.length
    ? await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, costPrice: true },
      })
    : [];
  const costByProduct = new Map(productsWithCost.map((p) => [p.id, Number(p.costPrice)]));
  // P0-4：规格名与规格进价快照
  const skuIds = productLines.map((l) => l.skuId).filter(Boolean) as string[];
  const skus = skuIds.length
    ? await tx.productSku.findMany({
        where: { id: { in: skuIds } },
        select: { id: true, name: true, costPrice: true },
      })
    : [];
  const skuById = new Map(skus.map((s) => [s.id, s]));
  // 提成规则快照预取（SERVICE 行）：结算时冻结服务当前的提成规则，
  // 服务后续改价改率不影响历史订单的提成。
  const serviceIds = [
    ...new Set(
      lineAmounts.filter((l) => l.kind === "SERVICE").map((l) => l.refId)
    ),
  ];
  const services = serviceIds.length
    ? await tx.service.findMany({
        where: { id: { in: serviceIds } },
        select: {
          id: true,
          commissionType: true,
          commissionRate: true,
          commissionFixed: true,
        },
      })
    : [];
  const serviceRuleById = new Map(services.map((s) => [s.id, s]));
  for (const [lineIdx, line] of lineAmounts.entries()) {
    const sku = line.skuId ? skuById.get(line.skuId) : undefined;
    // 提成规则快照：仅 SERVICE 行且服务存在时写入；
    // 服务缺失或未配提成（rate/fixed 为空）时留空，查询时按「无规则」处理。
    const serviceRule =
      line.kind === "SERVICE" ? serviceRuleById.get(line.refId) : undefined;
    const snapshotRate =
      serviceRule?.commissionType === "PERCENT" && serviceRule.commissionRate !== null
        ? serviceRule.commissionRate
        : null;
    const snapshotFixed =
      serviceRule?.commissionType === "FIXED" && serviceRule.commissionFixed !== null
        ? serviceRule.commissionFixed
        : null;
    const item = await tx.orderItem.create({
      data: {
        orderId: order.id,
        kind: line.kind,
        // 明细名称快照（小票 / 订单详情 / 退款记录展示用；历史订单为空时回退关联名称）
        name: line.name,
        redeemKind:
          line.kind === "PACKAGE_REDEMPTION" ? line.redeemKind : undefined,
        serviceId: line.kind === "SERVICE" ? line.refId : undefined,
        // 服务项销售员（老板为空）；非服务条目不带销售员
        staffId: line.kind === "SERVICE" ? line.staffId ?? undefined : undefined,
        productId: line.kind === "PRODUCT" ? line.refId : undefined,
        skuId: line.kind === "PRODUCT" && sku ? sku.id : undefined,
        skuName: line.kind === "PRODUCT" && sku ? sku.name : undefined,
        packageId:
          line.kind === "PACKAGE_REDEMPTION"
            ? line.refId
            : line.kind === "PACKAGE"
              ? packageIdByRef.get(line.refId) ?? undefined
              : undefined,
        quantity: line.quantity,
        unitPrice: toYuan(line.unitCents),
        subtotal: toYuan(line.subtotalCents),
        // 行实付（分摊后）：行级退款的可退金额上限
        paidAmount: toYuan(paidAllocations[lineIdx] ?? 0),
        // P1-C：商品成本快照（仅直售 PRODUCT 行；有规格时取规格进价）
        costPrice:
          line.kind === "PRODUCT"
            ? (sku ? Number(sku.costPrice) : costByProduct.get(line.refId) ?? null)
            : null,
        // 提成规则快照：结算时冻结，服务后续改价改率不影响历史订单提成
        commissionType: serviceRule?.commissionType ?? null,
        commissionRate: snapshotRate,
        commissionFixed: snapshotFixed,
      },
    });
    itemIds.push(item.id);
  }

  // 9. 套餐核销记录 + 状态更新
  const pkgIds: string[] = [];
  for (const line of lineAmounts) {
    if (line.kind === "PACKAGE_REDEMPTION") pkgIds.push(line.refId);
  }
  for (const [i, line] of lineAmounts.entries()) {
    if (line.kind !== "PACKAGE_REDEMPTION") continue;
    await tx.packageRedemption.create({
      data: {
        packageId: line.refId,
        orderItemId: itemIds[i],
        // P2-4：核销类型冗余存一份，核销记录不依赖 orderItem 存活
        redeemKind: line.redeemKind ?? null,
        quantity: line.quantity,
      },
    });
  }
  for (const pkgId of pkgIds) {
    const pkg = await tx.package.findUnique({
      where: { id: pkgId },
      include: { packageType: { include: { items: true } } },
    });
    if (!pkg) continue;
    const used = await tx.packageRedemption.aggregate({
      where: { packageId: pkgId },
      _sum: { quantity: true },
    });
    const totalUsed = used._sum.quantity ?? 0;
    const totalQty = pkg.packageType.items.reduce((s, i) => s + i.quantity, 0);
    if (totalUsed >= totalQty) {
      await tx.package.update({
        where: { id: pkgId },
        data: { status: "USED_UP" },
      });
    }
  }

  // 10. 支付记录
  for (const p of payments) {
    await tx.paymentRecord.create({
      data: {
        orderId: order.id,
        method: p.method as PaymentMethod,
        amount: toYuan(p.cents),
        status: "SUCCESS",
      },
    });
  }

  // 11. 余额支付扣储值（赠送金优先）+ 累计会员折扣
  if (member) {
    const giftUsedCents = Math.min(giftBalanceCents, balancePaidCents);
    const newBalanceCents = balanceCents - balancePaidCents;
    await tx.member.update({
      where: { id: member.id },
      data: {
        ...(balancePaidCents > 0
          ? {
              balance: toYuan(newBalanceCents),
              giftBalance: toYuan(giftBalanceCents - giftUsedCents),
            }
          : {}),
        ...(memberDiscountCents > 0
          ? { accumulatedDiscount: { increment: toYuan(memberDiscountCents) } }
          : {}),
      },
    });
    if (balancePaidCents > 0) {
      await tx.balanceLog.create({
        data: {
          memberId: member.id,
          type: "CONSUME",
          amount: -balancePaidCents,
          giftAmount: -giftUsedCents,
          balanceAfter: newBalanceCents,
          orderId: order.id,
          staffId: input.staffId,
          remark: `订单消费 ${toYuan(balancePaidCents).toFixed(2)} 元`,
        },
      });
    }
  }

  // 12. 商品出库（FEFO 批次扣减，条件 update 防超卖，见 deductStockFEFO）
  for (const line of productLines) {
    await deductStockFEFO(tx, line.refId, line.quantity, {
      type: "SALE_OUT",
      orderId: order.id,
      ...(line.skuId ? { skuId: line.skuId } : {}),
    });
  }

  // 套餐内商品核销出库（§3.3：套餐商品同样消耗实物库存，FEFO）
  for (const line of lineAmounts) {
    if (line.kind !== "PACKAGE_REDEMPTION" || line.redeemKind !== "PRODUCT")
      continue;
    const cached = pkgCache.get(line.refId);
    const item = cached?.items.find((i) => i.kind === "PRODUCT" && i.productId);
    if (!item?.productId) continue;
    await deductStockFEFO(tx, item.productId, line.quantity, {
      type: "SALE_OUT",
      orderId: order.id,
      remark: "套餐商品核销",
    });
  }

  // 15. 生成电子小票快照（P0-1）
  const receipt = await buildReceiptSnapshot(tx, order.id);

  return {
    orderId: order.id,
    orderNo: order.orderNo,
    totalCents: payableCents,
    receipt,
  };
}

// 对外入口：自开事务调用 settleOrderTx
export async function settleOrder(input: SettleOrderInput): Promise<SettleResult> {
  return await prisma.$transaction((tx) => settleOrderTx(tx, input));
}

// ============ 储值（储值即会员） ============

export type AddBalanceResult = {
  // 变动后总余额（分）
  newBalance: number;
  // 变动后赠送金余额（分）
  giftBalance: number;
  memberLevel: string;
  levelLabel: string;
  memberExpiresAt: string | null;
  benefitStatus: BenefitStatus;
  levelChanged: boolean;
  previousLevel: string;
  previousLevelLabel: string;
};

// 充值：本金 P + 赠送金 G 计入余额；按本次本金匹配等级，有效期内只升不降并顺延，
// 已过期按本次金额重新评级；未达银卡门槛仅加余额，不改等级 / 到期日。
export async function addBalance(input: {
  memberId: string;
  // 员工名册 id（老板本人操作时为空）
  staffId: string | null;
  // 充值本金（分）
  amountCents: number;
  // 本次赠送金（分）
  giftCents?: number;
  remark?: string;
}): Promise<AddBalanceResult> {
  if (input.amountCents <= 0) throw new Error("储值金额必须大于 0");
  const giftCents = input.giftCents ?? 0;
  if (giftCents < 0) throw new Error("赠送金不能为负数");
  if (giftCents > input.amountCents) throw new Error("赠送金不能超过充值本金");

  return await prisma.$transaction(async (tx) => {
    const member = await tx.member.findUnique({ where: { id: input.memberId } });
    if (!member) throw new Error("会员不存在");

    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });
    const levels = resolveLevels(settings?.memberLevelConfig);
    const globalValidMonths = settings?.memberValidMonths ?? 12;
    const renewRequireLevelThreshold =
      settings?.renewRequireLevelThreshold ?? false;

    const now = new Date();
    const previousLevel = member.memberLevel;
    const expiresAt = member.memberExpiresAt;
    const inPeriod = expiresAt != null && now.getTime() <= expiresAt.getTime();

    // 1. 本次本金可开通的最高等级
    const target = levelForRecharge(input.amountCents, levels);
    let newLevelKey = previousLevel;
    let newExpiresAt = expiresAt;
    let lastRechargeAt = member.lastRechargeAt;

    if (target.key !== baseLevelKey(levels)) {
      if (inPeriod) {
        // 有效期内：只升不降；开启保级门槛时须达当前等级配置的保级门槛，否则按本次金额降级
        let candidate = maxLevelKey(previousLevel, target.key, levels);
        if (
          renewRequireLevelThreshold &&
          input.amountCents < getLevelByKey(previousLevel, levels).renewThreshold
        ) {
          candidate = target.key;
        }
        newLevelKey = candidate;
        newExpiresAt = addMonths(expiresAt!, globalValidMonths);
      } else {
        // 已过期：按本次金额重新评级（可升可降）
        newLevelKey = target.key;
        newExpiresAt = addMonths(now, globalValidMonths);
      }
      lastRechargeAt = now;
    }

    const newBalanceCents = toCents(Number(member.balance)) + input.amountCents + giftCents;
    const newGiftCents = toCents(Number(member.giftBalance)) + giftCents;

    await tx.member.update({
      where: { id: member.id },
      data: {
        balance: toYuan(newBalanceCents),
        giftBalance: toYuan(newGiftCents),
        ...(newLevelKey !== previousLevel ? { memberLevel: newLevelKey } : {}),
        ...(newExpiresAt !== expiresAt ? { memberExpiresAt: newExpiresAt } : {}),
        ...(lastRechargeAt !== member.lastRechargeAt ? { lastRechargeAt } : {}),
      },
    });

    await tx.balanceLog.create({
      data: {
        memberId: member.id,
        type: "RECHARGE",
        amount: input.amountCents,
        giftAmount: giftCents,
        balanceAfter: newBalanceCents,
        staffId: input.staffId,
        remark:
          input.remark ??
          `储值 ${toYuan(input.amountCents).toFixed(2)} 元${giftCents > 0 ? `（赠送 ${toYuan(giftCents).toFixed(2)} 元）` : ""}`,
      },
    });

    const benefit = resolveMemberBenefit(
      {
        memberLevel: newLevelKey,
        memberExpiresAt: newExpiresAt,
        balance: toYuan(newBalanceCents),
      },
      settings
    );

    return {
      newBalance: newBalanceCents,
      giftBalance: newGiftCents,
      memberLevel: newLevelKey,
      levelLabel: getLevelByKey(newLevelKey, levels).label,
      memberExpiresAt: newExpiresAt ? newExpiresAt.toISOString() : null,
      benefitStatus: benefit.status,
      levelChanged: newLevelKey !== previousLevel,
      previousLevel,
      previousLevelLabel: getLevelByKey(previousLevel, levels).label,
    };
  });
}

// ============ 退款（行级） ============

// 行级退款：指定订单明细行 + 退款数量 / 金额，支持同一行多次部分退款。
// - 可退上限：行实付（paidAmount，结算时按行分摊整单优惠/券/抹零）与订单累计实付双校验
// - 商品按实际退款数量精确回库（不再按金额比例 floor 估算）
// - 储值 / 押金抵充部分按累计退款比例原路退回会员余额；外付部分记为线下退还
// - 券恢复、套餐作废、支付记录标记已退仅在整单退完（累计退款达到实付）时触发
// - 每次退款写入 RefundRecord / RefundItem，可追溯行、数量、金额、原因、经办员工
export async function refundOrder(input: {
  orderId: string;
  items: { orderItemId: string; quantity: number; refundCents: number }[];
  reason?: string;
  // 员工名册 id（老板本人操作时为空）
  staffId: string | null;
}): Promise<{
  refundCents: number;
  balanceRefundCents: number;
  externalRefundCents: number;
  fullyRefunded: boolean;
}> {
  if (!input.items || input.items.length === 0)
    throw new Error("请选择要退款的明细");

  return await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        items: {
          include: {
            service: { select: { name: true } },
            product: { select: { name: true } },
            package: { select: { packageType: { select: { name: true } } } },
          },
        },
        paymentRecords: true,
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== "PAID") throw new Error("订单不可退款");

    const orderCents = toCents(Number(order.actualAmount));
    const alreadyRefundedCents = toCents(Number(order.refundedAmount));

    const itemById = new Map(order.items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const lines: {
      item: (typeof order.items)[number];
      quantity: number;
      refundCents: number;
      name: string;
    }[] = [];

    for (const raw of input.items) {
      if (seen.has(raw.orderItemId)) throw new Error("同一明细不能重复提交");
      seen.add(raw.orderItemId);
      const item = itemById.get(raw.orderItemId);
      if (!item) throw new Error("退款明细不存在");
      if (!Number.isInteger(raw.quantity) || raw.quantity < 0)
        throw new Error("退款数量无效");
      if (!Number.isInteger(raw.refundCents) || raw.refundCents < 0)
        throw new Error("退款金额无效");
      if (raw.quantity === 0 && raw.refundCents === 0) continue;

      const name = orderItemName(item);
      const remainingQty = item.quantity - item.refundedQuantity;
      if (raw.quantity > remainingQty) {
        throw new Error(`退款数量超过可退：${name}（可退 ${remainingQty}）`);
      }
      const paidCents = toCents(Number(item.paidAmount));
      const refundedCents = toCents(Number(item.refundedAmount));
      const remainingPaid = Math.max(0, paidCents - refundedCents);
      if (raw.refundCents > remainingPaid) {
        throw new Error(
          `退款金额超过可退：${name}（可退 ¥${toYuan(remainingPaid).toFixed(2)}）`
        );
      }
      lines.push({
        item,
        quantity: raw.quantity,
        refundCents: raw.refundCents,
        name,
      });
    }
    if (lines.length === 0) throw new Error("请选择要退款的明细");

    const totalRefundCents = lines.reduce((s, l) => s + l.refundCents, 0);
    const cumulativeRefundCents = alreadyRefundedCents + totalRefundCents;
    if (cumulativeRefundCents > orderCents) {
      throw new Error(
        `退款金额超过可退（已退 ${toYuan(alreadyRefundedCents).toFixed(2)}，可退 ${toYuan(orderCents - alreadyRefundedCents).toFixed(2)}）`
      );
    }
    const fullyRefunded = cumulativeRefundCents >= orderCents;

    // 1. 订单累计退款额与状态
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: fullyRefunded ? "REFUNDED" : "PAID",
        refundedAmount: toYuan(cumulativeRefundCents),
      },
    });

    // 2. 行级累计已退数量 / 金额
    for (const line of lines) {
      await tx.orderItem.update({
        where: { id: line.item.id },
        data: {
          refundedQuantity: line.item.refundedQuantity + line.quantity,
          refundedAmount: toYuan(
            toCents(Number(line.item.refundedAmount)) + line.refundCents
          ),
        },
      });
    }

    // 3. 仅整单退完才标记支付记录已退、恢复优惠券、作废已购套餐
    if (fullyRefunded) {
      await tx.paymentRecord.updateMany({
        where: { orderId: order.id },
        data: { status: "REFUNDED" },
      });
    }
    if (fullyRefunded && order.couponId) {
      const coupon = await tx.coupon.findUnique({
        where: { id: order.couponId },
      });
      if (coupon && coupon.status === "USED") {
        await tx.coupon.update({
          where: { id: coupon.id },
          data: {
            status: coupon.expiresAt >= new Date() ? "AVAILABLE" : "EXPIRED",
            orderId: null,
            usedAt: null,
          },
        });
      }
    }
    // 3.5 套餐卡作废：按**行实际退款张数**精确作废
    //     · Package.orderId 关联订单，但 OrderItem.packageId 只记首张卡（见 settleOrderTx 的
    //       packageIdByRef），所以不能只按 item.packageId 作废 —— 多张套餐整单退款时
    //       只会作废一张，其余卡仍 ACTIVE 可核销，等于白送。
    //     · 从该订单当前 ACTIVE 的卡池中按创建顺序取走，取走即作废：多次部分退款各自
    //       从收缩后的池子里取，累计不会多作废也不会漏作废。
    const pkgRefunds = lines.filter(
      (l) => l.item.kind === "PACKAGE" && l.quantity > 0
    );
    if (pkgRefunds.length > 0) {
      const activeCards = await tx.package.findMany({
        where: { orderId: order.id, status: "ACTIVE" },
        orderBy: { id: "asc" },
        select: { id: true, packageTypeId: true },
      });
      // 行 → 套餐类型：用 OrderItem.packageId 指向的首张卡反查
      const typeByItemId = new Map<string, string>();
      for (const l of pkgRefunds) {
        if (!l.item.packageId) continue;
        const card =
          activeCards.find((c) => c.id === l.item.packageId) ??
          (await tx.package.findUnique({
            where: { id: l.item.packageId },
            select: { packageTypeId: true },
          }));
        if (card) typeByItemId.set(l.item.id, card.packageTypeId);
      }
      const voided = new Set<string>();
      for (const l of pkgRefunds) {
        const typeId = typeByItemId.get(l.item.id);
        const pool = activeCards.filter(
          (c) => !voided.has(c.id) && (typeId ? c.packageTypeId === typeId : true)
        );
        for (const card of pool.slice(0, l.quantity)) {
          await tx.package.update({
            where: { id: card.id },
            data: { status: "CANCELLED" },
          });
          voided.add(card.id);
        }
      }
    }

    // 4. 按行精确回库：本次实际退了多少件就回多少件（仅商品行 / 套餐内商品核销行）
    const saleLogs = await tx.stockLog.findMany({
      where: { orderId: order.id, type: "SALE_OUT", batchId: { not: null } },
      select: { productId: true, skuId: true, batchId: true },
    });
    // P2-8：批次回溯必须按**规格**索引 —— 同商品不同规格的批次不能混用，
    //   否则退小包会退回到大包的批次，效期台账直接串味。
    const preferredBatchByProductSku = new Map<string, string>();
    for (const l of saleLogs) {
      if (!l.batchId) continue;
      const key = `${l.productId}::${l.skuId ?? ""}`;
      if (!preferredBatchByProductSku.has(key)) {
        preferredBatchByProductSku.set(key, l.batchId);
      }
    }
    for (const line of lines) {
      if (line.quantity <= 0) continue;
      const item = line.item;
      if (item.kind === "PRODUCT" && item.productId) {
        const key = `${item.productId}::${item.skuId ?? ""}`;
        await restockToBatch(tx, item.productId, line.quantity, {
          orderId: order.id,
          remark: "行级退款回库",
          preferredBatchId: preferredBatchByProductSku.get(key),
          ...(item.skuId ? { skuId: item.skuId } : {}),
        });
      } else if (item.kind === "PACKAGE_REDEMPTION") {
        const pkg = item.packageId
          ? await tx.package.findUnique({
              where: { id: item.packageId },
              include: { packageType: { include: { items: true } } },
            })
          : null;

        // 核销次数返还：按本次退款件数冲销核销记录（退完则删除该记录）。
        //   不冲销会让「套餐已用次数」被永久占用 —— 会员退了这次服务，剩余次数却用不了。
        const redemption = await tx.packageRedemption.findFirst({
          where: { orderItemId: item.id },
          orderBy: { createdAt: "desc" },
        });
        if (redemption) {
          const remain = redemption.quantity - line.quantity;
          if (remain <= 0) {
            await tx.packageRedemption.delete({ where: { id: redemption.id } });
          } else {
            await tx.packageRedemption.update({
              where: { id: redemption.id },
              data: { quantity: remain },
            });
          }
        }

        // 次数返还后：套餐卡若此前因「核销用满」被置为 USED_UP，需恢复为 ACTIVE，
        //   否则会员退了服务、卡却仍显示已用完，剩余次数用不了。
        if (pkg && pkg.status === "USED_UP") {
          const used = await tx.packageRedemption.aggregate({
            where: { packageId: pkg.id },
            _sum: { quantity: true },
          });
          const totalUsed = used._sum.quantity ?? 0;
          const totalQty = pkg.packageType.items.reduce((s, i) => s + i.quantity, 0);
          if (totalUsed < totalQty) {
            await tx.package.update({
              where: { id: pkg.id },
              data: {
                status: pkg.expiresAt < new Date() ? "EXPIRED" : "ACTIVE",
              },
            });
          }
        }

        // 套餐内商品核销退款回库（实物件随退款回库）
        if (item.redeemKind === "PRODUCT" && pkg) {
          const pkgItem = pkg.packageType.items.find(
            (i) => i.kind === "PRODUCT" && i.productId
          );
          if (pkgItem?.productId) {
            // 套餐核销行没有 skuId，按商品维度回库（与核销时的一致）
            const key = `${pkgItem.productId}::`;
            await restockToBatch(tx, pkgItem.productId, line.quantity, {
              orderId: order.id,
              remark: "套餐商品核销退款回库",
              preferredBatchId: preferredBatchByProductSku.get(key),
            });
          }
        }
      }
    }

    // 5. 储值 / 押金抵充部分按累计退款比例原路退回会员余额
    //    （按累计口径计算目标值再减去已回补，多次部分退款既不重复退也不漏退尾差）
    const internalPaidCents = order.paymentRecords
      .filter((p) => p.method === "BALANCE" || p.method === "DEPOSIT")
      .reduce((s, p) => s + toCents(Number(p.amount)), 0);
    const priorBalanceRefunds = await tx.balanceLog.findMany({
      where: { orderId: order.id, type: "ORDER_REFUND" },
      select: { amount: true },
    });
    const alreadyBalanceRefundCents = priorBalanceRefunds.reduce(
      (sum, log) => sum + Math.abs(log.amount),
      0
    );
    const targetBalanceRefundCents = fullyRefunded
      ? internalPaidCents
      : orderCents > 0
        ? Math.floor((internalPaidCents * cumulativeRefundCents) / orderCents)
        : 0;
    const balanceRefundCents = Math.max(
      0,
      Math.min(internalPaidCents, targetBalanceRefundCents) -
        alreadyBalanceRefundCents
    );
    if (balanceRefundCents > 0 && order.memberId) {
      const m = await tx.member.findUnique({ where: { id: order.memberId } });
      if (m) {
        const newBalanceCents = toCents(Number(m.balance)) + balanceRefundCents;
        await tx.member.update({
          where: { id: order.memberId },
          data: { balance: toYuan(newBalanceCents) },
        });
        await tx.balanceLog.create({
          data: {
            memberId: order.memberId,
            type: "ORDER_REFUND",
            amount: balanceRefundCents,
            giftAmount: 0,
            balanceAfter: newBalanceCents,
            orderId: order.id,
            staffId: input.staffId,
            remark: `订单退款回补余额 ${toYuan(balanceRefundCents).toFixed(2)} 元${
              input.reason?.trim() ? `（${input.reason.trim()}）` : ""
            }`,
          },
        });
      }
    }
    const externalRefundCents = Math.max(0, totalRefundCents - balanceRefundCents);

    // 6. 退款记录（审计：哪一行、退了多少件、退了多少钱、原因、经办员工）
    await tx.refundRecord.create({
      data: {
        orderId: order.id,
        staffId: input.staffId,
        amount: toYuan(totalRefundCents),
        balanceRefundAmount: toYuan(balanceRefundCents),
        externalRefundAmount: toYuan(externalRefundCents),
        reason: input.reason?.trim() || null,
        items: {
          create: lines.map((l) => ({
            orderItemId: l.item.id,
            name: l.name,
            quantity: l.quantity,
            amount: toYuan(l.refundCents),
          })),
        },
      },
    });

    return {
      refundCents: totalRefundCents,
      balanceRefundCents,
      externalRefundCents,
      fullyRefunded,
    };
  });
}

// 行级展示名（明细快照名优先；历史数据回退关联名称 / 类型标签）
function orderItemName(item: {
  name: string | null;
  kind: string;
  skuName: string | null;
  service?: { name: string } | null;
  product?: { name: string } | null;
  package?: { packageType: { name: string } } | null;
}): string {
  const base =
    item.name ??
    item.service?.name ??
    item.product?.name ??
    item.package?.packageType.name ??
    ITEM_KIND_LABEL[item.kind] ??
    item.kind;
  return item.skuName ? `${base}（${item.skuName}）` : base;
}

// ============ 退卡（余额退还 + 会员注销） ============

export type CardRefundBreakdown = {
  // 退卡前总余额
  balanceCents: number;
  // 退卡前赠送金
  giftBalanceCents: number;
  // 本金余额 = 总余额 - 赠送金
  principalCents: number;
  // 可退基数（仅退本金时为本金，否则为总余额）
  baseCents: number;
  // 扣除的未消费赠送金
  giftDeductedCents: number;
  // 扣除的已享会员优惠
  discountDeductedCents: number;
  // 扣除的违约金
  feeDeductedCents: number;
  // 实际退还金额
  refundCents: number;
};

export type CardRefundPreview = CardRefundBreakdown & {
  memberId: string;
  memberName: string;
  memberLevel: string;
  levelLabel: string;
  accumulatedDiscountCents: number;
  memberExpiresAt: string | null;
  // 当前配置（供预览页逐项说明）
  refundPrincipalOnly: boolean;
  refundDeductUsedDiscount: boolean;
  refundFeeRate: number;
};

type RefundSettings = {
  refundPrincipalOnly: boolean | null;
  refundDeductUsedDiscount: boolean | null;
  refundFeeRate: unknown;
};

function computeCardRefund(
  member: {
    balance: unknown;
    giftBalance: unknown;
    accumulatedDiscount: unknown;
  },
  settings: RefundSettings | null | undefined
): CardRefundBreakdown {
  const balanceCents = toCents(Number(member.balance));
  const giftBalanceCents = toCents(Number(member.giftBalance));
  const principalCents = Math.max(0, balanceCents - giftBalanceCents);
  const principalOnly = settings?.refundPrincipalOnly ?? true;
  const deductUsedDiscount = settings?.refundDeductUsedDiscount ?? false;
  const feeRate = Number(settings?.refundFeeRate ?? 0);

  const baseCents = principalOnly ? principalCents : balanceCents;
  const giftDeductedCents = principalOnly
    ? Math.min(giftBalanceCents, balanceCents)
    : 0;
  const discountDeductedCents = deductUsedDiscount
    ? Math.min(toCents(Number(member.accumulatedDiscount)), baseCents)
    : 0;
  const feeDeductedCents = Math.round(baseCents * Math.max(0, feeRate));
  const refundCents = Math.max(
    0,
    baseCents - discountDeductedCents - feeDeductedCents
  );

  return {
    balanceCents,
    giftBalanceCents,
    principalCents,
    baseCents,
    giftDeductedCents,
    discountDeductedCents,
    feeDeductedCents,
    refundCents,
  };
}

// 退卡预览：返回扣减明细，必须在提交前展示给店员 / 会员
export async function previewRefundMemberCard(
  memberId: string
): Promise<CardRefundPreview> {
  const [member, settings] = await Promise.all([
    prisma.member.findUnique({ where: { id: memberId } }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!member) throw new Error("会员不存在");

  const breakdown = computeCardRefund(member, settings);
  return {
    ...breakdown,
    memberId: member.id,
    memberName: member.name,
    memberLevel: member.memberLevel,
    levelLabel: getLevelByKey(
      member.memberLevel,
      resolveLevels(settings?.memberLevelConfig)
    ).label,
    accumulatedDiscountCents: toCents(Number(member.accumulatedDiscount)),
    memberExpiresAt: member.memberExpiresAt
      ? member.memberExpiresAt.toISOString()
      : null,
    refundPrincipalOnly: settings?.refundPrincipalOnly ?? true,
    refundDeductUsedDiscount: settings?.refundDeductUsedDiscount ?? false,
    refundFeeRate: Number(settings?.refundFeeRate ?? 0),
  };
}

// 退卡：清户（余额清零、等级注销）并写入退卡流水 + 余额流水
export async function refundMemberCard(input: {
  memberId: string;
  refundMethod: "CASH" | "WECHAT" | "ALIPAY";
  // 员工名册 id（老板本人操作时为空）
  staffId: string | null;
  remark?: string;
}): Promise<{ refundCents: number; breakdown: CardRefundBreakdown }> {
  return await prisma.$transaction(async (tx) => {
    const member = await tx.member.findUnique({ where: { id: input.memberId } });
    if (!member) throw new Error("会员不存在");

    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });
    const levels = resolveLevels(settings?.memberLevelConfig);
    const breakdown = computeCardRefund(member, settings);
    if (breakdown.balanceCents <= 0) throw new Error("该会员余额为 0，无需退卡");

    await tx.member.update({
      where: { id: member.id },
      data: {
        balance: 0,
        giftBalance: 0,
        memberLevel: baseLevelKey(levels),
        memberExpiresAt: null,
      },
    });

    await tx.cardRefundLog.create({
      data: {
        memberId: member.id,
        refundAmount: toYuan(breakdown.refundCents),
        refundMethod: input.refundMethod,
        balanceBefore: toYuan(breakdown.balanceCents),
        balanceAfter: 0,
        giftDeducted: toYuan(breakdown.giftDeductedCents),
        discountDeducted: toYuan(breakdown.discountDeductedCents),
        feeDeducted: toYuan(breakdown.feeDeductedCents),
        levelBefore: member.memberLevel,
        remark: input.remark,
        staffId: input.staffId ?? undefined,
      },
    });

    await tx.balanceLog.create({
      data: {
        memberId: member.id,
        type: "REFUND_CARD",
        amount: -breakdown.principalCents,
        giftAmount: -breakdown.giftBalanceCents,
        balanceAfter: 0,
        staffId: input.staffId,
        remark: `退卡退还会员 ${toYuan(breakdown.refundCents).toFixed(2)} 元`,
      },
    });

    return { refundCents: breakdown.refundCents, breakdown };
  });
}
