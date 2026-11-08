import "server-only";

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

// 记账核心（设计文档 §2.3–2.7）
// 所有金额用分为单位（Int），避免浮点误差；落库时转 Decimal。
// 金额运算一律整数运算。

// 分 ⇄ 元
export const toCents = (yuan: number): number => Math.round(yuan * 100);
export const toYuan = (cents: number): number => cents / 100;

// 生成业务单号
export function generateNo(prefix: string): string {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}${date}${rand}`;
}

// 生成默认批次号（P1-B）：B + 入库日期 + 随机数
export function genBatchNo(): string {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `B${date}${rand}`;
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
  let remaining = quantity;
  const batches = await tx.productBatch.findMany({
    where: { productId, quantity: { gt: 0 } },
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
        quantity: { gt: 0 },
        OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
      },
    });
  }
  if (!target) {
    const candidates = await tx.productBatch.findMany({
      where: {
        productId,
        quantity: { gt: 0 },
        OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
      },
    });
    candidates.sort((a, b) => {
      const ea = a.expiryDate ? a.expiryDate.getTime() : Infinity;
      const eb = b.expiryDate ? b.expiryDate.getTime() : Infinity;
      return ea - eb;
    });
    target = candidates[0] ?? null;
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
  // P0-4：商品规格（kind=PRODUCT 且有规格时）
  skuId?: string;
};

export type SettleOrderInput = {
  memberId: string | null;
  staffId: string;
  lines: CartLineInput[];
  payments: { method: string; cents: number }[];
  // 整单抹零（分，P0-T1）：折后合计中舍去的尾数
  waiveCents?: number;
  // P1-D：优惠券码（可空）
  couponCode?: string;
  // 归属班次（P0-T3，可空兼容未开班流程）
  shiftId?: string | null;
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
// 拆出 settleOrderTx 供寄养离店结算在统一事务内复用（保证原子性），
// 避免寄养结算跨两个事务时一段成功一段失败造成资金/笼位不一致。
export async function settleOrderTx(
  tx: Tx,
  input: SettleOrderInput
): Promise<SettleResult> {
  if (input.lines.length === 0) throw new Error("订单为空");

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
  if (input.memberId) {
    const m = await tx.member.findUnique({ where: { id: input.memberId } });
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

  // 1. 逐条算折后金额（会员折扣由服务端按权益状态判定；manualDiscount 覆盖，P0-T1）
  const preDiscountTotal = input.lines.reduce(
    (s, l) => s + l.unitPriceCents * l.quantity,
    0
  );
  const benefit = member
    ? resolveMemberBenefit(member, settings, preDiscountTotal)
    : null;
  const lineAmounts = input.lines.map((l) => {
    if (l.manualDiscount != null && !(l.manualDiscount > 0 && l.manualDiscount <= 1)) {
      throw new Error(`折扣率无效：${l.name}`);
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
    const unit = Math.round(l.unitPriceCents * rate);
    return { ...l, unitCents: unit, subtotalCents: unit * l.quantity };
  });
  // 折后合计（行折扣后、抹零前）
  const totalCents = lineAmounts.reduce((s, l) => s + l.subtotalCents, 0);

  // 1.4 P1-D：优惠券抵扣（与会员等级折扣互斥取更优，避免叠加导致负价）
  // 券金额基于折前原价计算；最终应付 = min(等级折扣价, 仅用券价)
  let finalBaseCents = totalCents;
  let orderCouponId: string | null = null;
  if (input.couponCode) {
    const coupon = await tx.coupon.findUnique({
      where: { code: input.couponCode },
      include: { template: true },
    });
    if (!coupon) throw new Error("优惠券不存在");
    if (coupon.status !== "AVAILABLE") throw new Error("优惠券不可用（已使用或作废）");
    if (coupon.expiresAt < new Date()) throw new Error("优惠券已过期");
    if (coupon.template.status !== "ON_SALE") throw new Error("该优惠券已停用");
    if (coupon.memberId && coupon.memberId !== input.memberId) {
      throw new Error("该优惠券不适用于当前会员");
    }
    if (member && coupon.memberId && !input.memberId) {
      throw new Error("该优惠券已绑定会员，需选择对应会员下单");
    }
    const now = new Date();
    if (now < coupon.template.startAt) throw new Error("券活动尚未开始");

    const thresholdCents = toCents(Number(coupon.template.threshold));
    if (thresholdCents > 0 && preDiscountTotal < thresholdCents) {
      throw new Error(`订单需满 ${toYuan(thresholdCents).toFixed(2)} 元可用该券`);
    }
    const value = Number(coupon.template.value);
    const benefit =
      coupon.template.type === "FIXED_AMOUNT"
        ? Math.min(toCents(value), preDiscountTotal)
        : Math.round(preDiscountTotal * (value / 100));
    const couponOnly = preDiscountTotal - benefit;
    if (couponOnly < finalBaseCents) finalBaseCents = couponOnly;
    orderCouponId = coupon.id;
  }

  // 1.5 整单抹零（P0-T1）：整数分，0 ≤ waive ≤ 最终应付基数；应付 = 基数 - 抹零
  const waiveCents = input.waiveCents ?? 0;
  if (!Number.isInteger(waiveCents) || waiveCents < 0)
    throw new Error("抹零金额无效");
  if (waiveCents > finalBaseCents) throw new Error("抹零金额超过订单金额");
  const payableCents = finalBaseCents - waiveCents;

  // 2. 校验实收 = 应付（允许 ±1 分浮点误差）
  const paidCents = input.payments.reduce((s, p) => s + p.cents, 0);
  if (paidCents !== payableCents) {
    if (Math.abs(paidCents - payableCents) > 1) {
      throw new Error("实收与应收不一致");
    }
  }

  const balancePaidCents =
    input.payments.find((p) => p.method === "BALANCE")?.cents ?? 0;

  // 3. 累计已享会员等级折扣（仅会员折扣，不含手动折扣 / 券 / 抹零）
  const memberDiscountCents = lineAmounts.reduce((s, l) => {
    if (!benefit || benefit.status !== "ACTIVE") return s;
    if (l.manualDiscount != null) return s;
    if (l.kind !== "SERVICE" && l.kind !== "PRODUCT" && l.kind !== "BOARDING_FEE")
      return s;
    return s + (l.unitPriceCents - l.unitCents) * l.quantity;
  }, 0);

  // 4. 校验余额支付（等级抵扣上限 / 余额充足）
  const maxDeductCents =
    benefit?.status === "ACTIVE" ? benefit.level.maxDeductPerOrder : null;
  if (maxDeductCents != null && balancePaidCents > maxDeductCents) {
    throw new Error(
      `本单最多可用余额 ¥${toYuan(maxDeductCents).toFixed(2)}，请改用其他支付方式`
    );
  }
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
    // 统计该项目已核销次数（通过 orderItem.redeemKind 过滤）
    const redemptions = await tx.packageRedemption.findMany({
      where: { packageId: pkg.id },
      include: { orderItem: { select: { redeemKind: true } } },
    });
    const usedForKind = redemptions
      .filter((r) => r.orderItem?.redeemKind === line.redeemKind)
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

  // 7. 创建订单
  //    discountAmount 含行折扣 + 券优惠（若采用券）的总折让；抹零独立记 waiveAmount
  const order = await tx.order.create({
    data: {
      orderNo: generateNo("ORD"),
      memberId: input.memberId,
      staffId: input.staffId,
      status: "PAID",
      totalAmount: toYuan(preDiscountTotal),
      discountAmount: toYuan(preDiscountTotal - finalBaseCents),
      waiveAmount: toYuan(waiveCents),
      actualAmount: toYuan(payableCents),
      balanceAmount: toYuan(balancePaidCents),
      // P1-D：使用的优惠券
      ...(orderCouponId ? { couponId: orderCouponId } : {}),
      ...(input.shiftId ? { shiftId: input.shiftId } : {}),
      remark: redemptionLines.length > 0 ? "含套餐核销" : undefined,
    },
  });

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
      if (!packageIdByRef.has(line.refId)) {
        packageIdByRef.set(line.refId, created.id);
      }
    }
  }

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
  for (const line of lineAmounts) {
    const sku = line.skuId ? skuById.get(line.skuId) : undefined;
    const item = await tx.orderItem.create({
      data: {
        orderId: order.id,
        kind: line.kind,
        redeemKind:
          line.kind === "PACKAGE_REDEMPTION" ? line.redeemKind : undefined,
        serviceId: line.kind === "SERVICE" ? line.refId : undefined,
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
        // P1-C：商品成本快照（仅直售 PRODUCT 行；有规格时取规格进价）
        costPrice:
          line.kind === "PRODUCT"
            ? (sku ? Number(sku.costPrice) : costByProduct.get(line.refId) ?? null)
            : null,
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
  for (const p of input.payments) {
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
  staffId: string;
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
        newExpiresAt = addMonths(
          expiresAt!,
          getLevelByKey(candidate, levels).validMonths ?? globalValidMonths
        );
      } else {
        // 已过期：按本次金额重新评级（可升可降）
        newLevelKey = target.key;
        newExpiresAt = addMonths(
          now,
          target.validMonths ?? globalValidMonths
        );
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

// ============ 退款 ============

// 退款/退货（§2.7）：按比例回补余额与库存；等级与成长值不再联动
// 累计已退金额记录在 Order.refundedAmount，部分退款时校验「已退 + 本次 ≤ 实付」，
// 避免多次部分退款叠加超过实付。
export async function refundOrder(input: {
  orderId: string;
  refundCents: number;
  staffId: string;
}) {
  return await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        items: true,
        paymentRecords: true,
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== "PAID") throw new Error("订单不可退款");
    if (input.refundCents <= 0) throw new Error("退款金额必须大于 0");

    const orderCents = toCents(Number(order.actualAmount));
    const alreadyRefundedCents = toCents(Number(order.refundedAmount));
    // 累计校验：已退 + 本次 不得超过实付
    if (alreadyRefundedCents + input.refundCents > orderCents) {
      throw new Error(
        `退款金额超过可退（已退 ${toYuan(alreadyRefundedCents).toFixed(2)}，可退 ${toYuan(orderCents - alreadyRefundedCents).toFixed(2)}）`
      );
    }
    const fullyRefunded = alreadyRefundedCents + input.refundCents >= orderCents;
    const ratio = input.refundCents / orderCents;

    // 更新订单累计退款额与状态
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: fullyRefunded ? "REFUNDED" : "PAID",
        refundedAmount: toYuan(alreadyRefundedCents + input.refundCents),
      },
    });
    // 仅全额退款才把支付记录标记为已退；部分退款订单仍为已支付（支付流水本身不拆分）
    if (fullyRefunded) {
      await tx.paymentRecord.updateMany({
        where: { orderId: order.id },
        data: { status: "REFUNDED" },
      });
    }

    // P1-D：退款时若使用了优惠券且券未过期，券整张恢复 AVAILABLE（不退差价）；
    // 已过期则不恢复。
    if (order.couponId) {
      const coupon = await tx.coupon.findUnique({ where: { id: order.couponId } });
      if (coupon && coupon.expiresAt >= new Date()) {
        await tx.coupon.update({
          where: { id: coupon.id },
          data: { status: "AVAILABLE", orderId: null, usedAt: null },
        });
      }
    }

    // 收集该订单出库时扣减的批次（SALE_OUT 日志 batchId），退款回库时优先加回原批次
    const saleLogs = await tx.stockLog.findMany({
      where: { orderId: order.id, type: "SALE_OUT", batchId: { not: null } },
      select: { productId: true, batchId: true },
    });
    const preferredBatchByProduct = new Map<string, string>();
    for (const l of saleLogs) {
      if (l.batchId && !preferredBatchByProduct.has(l.productId)) {
        preferredBatchByProduct.set(l.productId, l.batchId);
      }
    }

    // 退货回库（RETURN_IN：正数入库，优先回原批次）
    for (const item of order.items) {
      if (item.kind === "PRODUCT" && item.productId) {
        await restockToBatch(tx, item.productId, item.quantity, {
          orderId: order.id,
          remark: "退货回库",
          preferredBatchId: preferredBatchByProduct.get(item.productId),
          ...(item.skuId ? { skuId: item.skuId } : {}),
        });
      }
    }

    // 套餐内商品核销的退货回库（结算时已扣库存，退款时按量加回）
    for (const item of order.items) {
      if (item.kind !== "PACKAGE_REDEMPTION" || item.redeemKind !== "PRODUCT")
        continue;
      const itemPkg = item.packageId
        ? await tx.package.findUnique({
            where: { id: item.packageId },
            include: { packageType: { include: { items: true } } },
          })
        : null;
      const pkgItem = itemPkg?.packageType.items.find(
        (i) => i.kind === "PRODUCT" && i.productId
      );
      if (!pkgItem?.productId) continue;
      await restockToBatch(tx, pkgItem.productId, item.quantity, {
        orderId: order.id,
        remark: "套餐商品核销退款回库",
        preferredBatchId: preferredBatchByProduct.get(pkgItem.productId),
      });
    }

    // 退款作废已购套餐（防止退款后套餐仍可用）
    for (const item of order.items) {
      if (item.kind !== "PACKAGE" || !item.packageId) continue;
      const pkg = await tx.package.findUnique({ where: { id: item.packageId } });
      if (pkg && pkg.status === "ACTIVE") {
        await tx.package.update({
          where: { id: item.packageId },
          data: { status: "CANCELLED" },
        });
      }
    }

    // 储值支付部分按退款比例退回会员余额（全额退款时退回全部）
    const balancePaidCents = toCents(Number(order.balanceAmount));
    const balanceRefundCents = Math.min(balancePaidCents, Math.floor(balancePaidCents * ratio));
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
            remark: `订单退款回补余额 ${toYuan(balanceRefundCents).toFixed(2)} 元`,
          },
        });
      }
    }

    return { refunded: true };
  });
}

// ============ 待结算订单（PENDING）结算 ============

// 预约签到生成的 PENDING 订单在收银台继续结算（§3.6）：
// 按当前会员等级折扣逐条重算金额，补收支付、扣库存。
// 不重复创建 items / 套餐核销记录（orderItem 在签到生成时已建好）。
export async function settlePendingOrder(input: {
  orderId: string;
  staffId: string;
  payments: { method: string; cents: number }[];
  // 归属班次（P0-T3，可空）
  shiftId?: string | null;
}) {
  return await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        items: true,
        member: {
          select: {
            id: true,
            name: true,
            balance: true,
            giftBalance: true,
            memberLevel: true,
            memberExpiresAt: true,
          },
        },
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== "PENDING") throw new Error("订单已结算或已关闭");

    const member = order.member;
    let balanceCents = 0;
    let giftBalanceCents = 0;
    if (member) {
      balanceCents = toCents(Number(member.balance));
      giftBalanceCents = toCents(Number(member.giftBalance));
    }

    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });

    // 1. 按当前会员权益重算折后金额（权益状态由服务端判定）
    const preDiscountTotal = order.items.reduce(
      (s, i) => s + toCents(Number(i.unitPrice)) * i.quantity,
      0
    );
    const benefit = member
      ? resolveMemberBenefit(member, settings, preDiscountTotal)
      : null;
    const lineAmounts = order.items.map((item) => {
      const discount =
        item.kind === "SERVICE"
          ? benefit?.serviceDiscount ?? 1
          : item.kind === "PRODUCT"
            ? benefit?.productDiscount ?? 1
            : item.kind === "BOARDING_FEE"
              ? benefit?.boardingDiscount ?? 1
              : 1;
      const unitCents = Math.round(toCents(Number(item.unitPrice)) * discount);
      return { ...item, unitCents, subtotalCents: unitCents * item.quantity };
    });
    const totalCents = lineAmounts.reduce((s, l) => s + l.subtotalCents, 0);

    // 2. 校验实收 = 折后应收（±1）
    const paidCents = input.payments.reduce((s, p) => s + p.cents, 0);
    if (Math.abs(paidCents - totalCents) > 1) {
      throw new Error("实收与应收不一致");
    }

    const balancePaidCents =
      input.payments.find((p) => p.method === "BALANCE")?.cents ?? 0;

    // 3. 累计已享会员等级折扣
    const memberDiscountCents = lineAmounts.reduce((s, l) => {
      if (!benefit || benefit.status !== "ACTIVE") return s;
      if (l.kind !== "SERVICE" && l.kind !== "PRODUCT" && l.kind !== "BOARDING_FEE")
        return s;
      return s + (toCents(Number(l.unitPrice)) - l.unitCents) * l.quantity;
    }, 0);

    // 4. 校验余额支付（等级抵扣上限 / 余额充足）
    const maxDeductCents =
      benefit?.status === "ACTIVE" ? benefit.level.maxDeductPerOrder : null;
    if (maxDeductCents != null && balancePaidCents > maxDeductCents) {
      throw new Error(
        `本单最多可用余额 ¥${toYuan(maxDeductCents).toFixed(2)}，请改用其他支付方式`
      );
    }
    if (balancePaidCents > balanceCents) throw new Error("储值余额不足");

    // 5. 更新订单与条目
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: "PAID",
        staffId: input.staffId,
        ...(input.shiftId ? { shiftId: input.shiftId } : {}),
        totalAmount: toYuan(preDiscountTotal),
        discountAmount: toYuan(preDiscountTotal - totalCents),
        actualAmount: toYuan(totalCents),
        balanceAmount: toYuan(balancePaidCents),
      },
    });
    for (const line of lineAmounts) {
      // P1-C：结算时补写商品成本快照（kind=PRODUCT 行，按当前进价；若已快照则保留历史值）
      let costPrice: number | null | undefined = undefined;
      if (line.kind === "PRODUCT" && line.productId) {
        const prod = await tx.product.findUnique({
          where: { id: line.productId },
          select: { costPrice: true },
        });
        costPrice = prod ? Number(prod.costPrice) : null;
      }
      await tx.orderItem.update({
        where: { id: line.id },
        data: {
          unitPrice: toYuan(line.unitCents),
          subtotal: toYuan(line.subtotalCents),
          ...(line.kind === "PRODUCT" ? { costPrice } : {}),
        },
      });
    }

    // 6. 支付记录
    for (const p of input.payments) {
      await tx.paymentRecord.create({
        data: {
          orderId: order.id,
          method: p.method as PaymentMethod,
          amount: toYuan(p.cents),
          status: "SUCCESS",
        },
      });
    }

    // 7. 余额扣减（赠送金优先）+ 累计会员折扣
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
            remark: `订单结算 ${toYuan(balancePaidCents).toFixed(2)} 元`,
          },
        });
      }
    }

    // 8. 商品出库（直接购买商品 + 套餐内商品核销，FEFO 批次扣减防超卖）
    for (const line of lineAmounts) {
      if (line.kind === "PRODUCT" && line.productId) {
        await deductStockFEFO(tx, line.productId, line.quantity, {
          type: "SALE_OUT",
          orderId: order.id,
        });
      }
    }
    for (const line of lineAmounts) {
      if (line.kind !== "PACKAGE_REDEMPTION" || line.redeemKind !== "PRODUCT")
        continue;
      const pkg = line.packageId
        ? await tx.package.findUnique({
            where: { id: line.packageId },
            include: { packageType: { include: { items: true } } },
          })
        : null;
      const item = pkg?.packageType.items.find(
        (i) => i.kind === "PRODUCT" && i.productId
      );
      if (!item?.productId) continue;
      await deductStockFEFO(tx, item.productId, line.quantity, {
        type: "SALE_OUT",
        orderId: order.id,
        remark: "套餐商品核销",
      });
    }

    // 10. 电子小票快照（P0-1）
    const receipt = await buildReceiptSnapshot(tx, order.id);

    return { orderId: order.id, orderNo: order.orderNo, totalCents, receipt };
  });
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

// 退卡：清户（余额清零、等级注销）并写入退卡流水 + 余额流水 + 审计
export async function refundMemberCard(input: {
  memberId: string;
  refundMethod: "CASH" | "WECHAT" | "ALIPAY";
  staffId: string;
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
        staffId: input.staffId,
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

    await tx.auditLog.create({
      data: {
        userId: input.staffId,
        action: "member:refundCard",
        targetType: "Member",
        targetId: member.id,
        summary: `退卡退款 ${toYuan(breakdown.refundCents).toFixed(2)} 元（余额 ${toYuan(breakdown.balanceCents).toFixed(2)}，等级 ${member.memberLevel}）`,
      },
    });

    return { refundCents: breakdown.refundCents, breakdown };
  });
}
