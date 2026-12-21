import "server-only";

import { prisma } from "@/lib/prisma";
import {
  resolveMemberBenefit,
  settleOrderTx,
  toCents,
  toYuan,
  generateNo,
  type Tx,
} from "@/lib/ledger";
import type { OrderReceipt } from "@/lib/contract/orders";
import type {
  BoardingExtraKind,
  BoardingExtraLineInput,
  PreviewBoardingFeeData,
} from "@/lib/contract/boarding";

// 寄养管理核心逻辑（设计文档 §3.5）
// - 入住登记：校验笼位空闲，创建 Boarding 记录，笼位置占用，关联预约置完成
// - 自动计费：按入住/离店自然日计费（当天入住当天离店 = 1 天）
// - 离店结算：押金抵充费用（DEPOSIT），不足部分补付，押金多退到会员余额；笼位释放为空闲
// 本模块所有写操作均 throw Error（由 action 层 catch 转 {ok,error}），
// 保证事务在异常时正常回滚。

// 计费天数：同一天入住/离店 = 1 天；跨天 = (离店自然日 - 入住自然日) + 1
export function boardingDays(checkInAt: Date, actualCheckOutAt: Date): number {
  const a = new Date(checkInAt);
  a.setHours(0, 0, 0, 0);
  const b = new Date(actualCheckOutAt);
  b.setHours(0, 0, 0, 0);
  const diff = Math.round((b.getTime() - a.getTime()) / 86400000);
  return Math.max(1, diff + 1);
}

// ============ 入住登记 ============

export async function checkInBoarding(input: {
  memberId: string;
  petId: string;
  cageId: string;
  staffId: string | null;
  appointmentId?: string;
  checkInAt: Date;
  expectedCheckOutAt: Date;
  dailyRateCents: number;
  depositCents: number;
  feedingNotes?: string;
  emergencyContact?: string;
}): Promise<{ boardingId: string }> {
  if (input.dailyRateCents < 0) throw new Error("每日费用不能为负");
  if (input.expectedCheckOutAt <= input.checkInAt) {
    throw new Error("预计离店时间必须晚于入住时间");
  }

  return await prisma.$transaction(async (tx) => {
    const cage = await tx.cage.findUnique({ where: { id: input.cageId } });
    if (!cage) throw new Error("笼位不存在");
    if (cage.status !== "FREE") throw new Error("笼位当前不可用");

    const pet = await tx.pet.findUnique({ where: { id: input.petId } });
    if (!pet || pet.memberId !== input.memberId) {
      throw new Error("宠物不属于该会员");
    }

    // 关联的寄养预约：若已签到则激活入住，否则直接置完成
    let appointmentId: string | undefined;
    if (input.appointmentId) {
      const appt = await tx.appointment.findUnique({
        where: { id: input.appointmentId },
      });
      if (!appt || appt.kind !== "BOARDING") {
        throw new Error("关联预约不存在或非寄养预约");
      }
      if (appt.status === "CANCELLED" || appt.status === "COMPLETED") {
        throw new Error("该预约已结束，无法入住");
      }
      await tx.appointment.update({
        where: { id: appt.id },
        data: { status: "COMPLETED" },
      });
      appointmentId = appt.id;
    }

    const boarding = await tx.boarding.create({
      data: {
        boardingNo: generateNo("BD"),
        memberId: input.memberId,
        petId: input.petId,
        cageId: input.cageId,
        staffId: input.staffId,
        appointmentId,
        checkInAt: input.checkInAt,
        expectedCheckOutAt: input.expectedCheckOutAt,
        dailyRate: toYuan(input.dailyRateCents),
        deposit: toYuan(input.depositCents),
        feedingNotes: input.feedingNotes,
        emergencyContact: input.emergencyContact,
        status: "CHECKED_IN",
      },
    });

    await tx.cage.update({
      where: { id: input.cageId },
      data: { status: "OCCUPIED" },
    });

    return { boardingId: boarding.id };
  });
}

// ============ 计费预览（离店弹窗实时展示） ============

export type BoardingFeePreview = PreviewBoardingFeeData;

type PricingMember = {
  memberLevel: string;
  memberExpiresAt: Date | null;
  balance: unknown;
} | null;

type PricingSettings = {
  suspendBenefitOnZeroBalance: boolean;
  requireFullBalancePay: boolean;
  memberLevelConfig?: unknown;
} | null | undefined;

type ExtraLineRaw = {
  kind: BoardingExtraKind;
  refId: string;
  name: string;
  skuId?: string;
  skuName: string | null;
  unitPriceCents: number;
  quantity: number;
  // 套餐核销：被核销的套餐内项目类型
  redeemKind?: "SERVICE" | "PRODUCT";
  // 服务类附加项销售员（员工名册 id；null = 老板，不参与提成）；其余类型无此字段
  staffId?: string | null;
};

type ResolvedExtraLine = ExtraLineRaw & {
  unitCents: number;
  subtotalCents: number;
  memberDiscountCents: number;
};

type BoardingPricing = {
  days: number;
  boardingStandardCents: number;
  boardingTotalCents: number;
  boardingMemberDiscountCents: number;
  extraLines: ResolvedExtraLine[];
  extraTotalCents: number;
  extraMemberDiscountCents: number;
  totalCents: number;
  memberDiscountCents: number;
  depositCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  payableCents: number;
};

// 解析附加消费行（服务 / 商品 / 套餐购买 / 套餐核销）：由后端按 refId 取当前价格与名称，不信任前端传价
async function resolveExtraLinesRaw(
  db: Tx,
  extraLines: BoardingExtraLineInput[] | undefined,
  memberId: string
): Promise<ExtraLineRaw[]> {
  const raw = extraLines ?? [];
  const out: ExtraLineRaw[] = [];
  for (const line of raw) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new Error("附加消费数量无效");
    }
    if (line.kind === "PACKAGE") {
      // 套餐购买：按套餐类型当前售价入账（会员折扣不适用，与收银台一致）
      const pkgType = await db.packageType.findUnique({
        where: { id: line.refId },
        select: { id: true, name: true, price: true, status: true },
      });
      if (!pkgType) throw new Error("套餐不存在");
      if (pkgType.status !== "ON_SALE") throw new Error(`套餐已下架：${pkgType.name}`);
      out.push({
        kind: "PACKAGE",
        refId: pkgType.id,
        name: pkgType.name,
        skuName: null,
        unitPriceCents: toCents(Number(pkgType.price)),
        quantity: line.quantity,
      });
      continue;
    }
    if (line.kind === "PACKAGE_REDEMPTION") {
      // 套餐核销：校验归属会员、有效期与该项目剩余次数；不收费但占套餐次数
      if (!line.redeemKind) throw new Error("套餐核销缺少项目类型");
      const pkg = await db.package.findUnique({
        where: { id: line.refId },
        include: {
          packageType: {
            include: {
              items: {
                include: {
                  service: { select: { name: true } },
                  product: { select: { name: true } },
                },
              },
            },
          },
        },
      });
      if (!pkg || pkg.memberId !== memberId) {
        throw new Error("套餐不存在或不属于该会员");
      }
      if (pkg.status !== "ACTIVE" || pkg.expiresAt < new Date()) {
        throw new Error(`套餐不可用：${pkg.packageType.name}`);
      }
      const pkgItem = pkg.packageType.items.find((i) => i.kind === line.redeemKind);
      if (!pkgItem) throw new Error(`套餐不包含该项目：${pkg.packageType.name}`);
      const redemptions = await db.packageRedemption.findMany({
        where: { packageId: pkg.id },
        include: { orderItem: { select: { redeemKind: true } } },
      });
      const usedForKind = redemptions
        .filter((r) => r.orderItem?.redeemKind === line.redeemKind)
        .reduce((s, r) => s + r.quantity, 0);
      if (usedForKind + line.quantity > pkgItem.quantity) {
        throw new Error(`套餐次数不足：${pkg.packageType.name}`);
      }
      const itemName =
        pkgItem.service?.name ??
        pkgItem.product?.name ??
        (pkgItem.kind === "SERVICE" ? "服务" : "商品");
      out.push({
        kind: "PACKAGE_REDEMPTION",
        refId: pkg.id,
        name: `${pkg.packageType.name} · ${itemName}`,
        skuName: null,
        unitPriceCents: 0,
        quantity: line.quantity,
        redeemKind: line.redeemKind,
      });
      continue;
    }
    if (line.kind === "SERVICE") {
      const svc = await db.service.findUnique({
        where: { id: line.refId },
        select: { id: true, name: true, standardPrice: true, status: true },
      });
      if (!svc) throw new Error("服务项目不存在");
      if (svc.status !== "ON_SALE") throw new Error(`服务项目已下架：${svc.name}`);
      // 与收银台同口径：服务项销售员必须是有效在职员工；空 = 老板，不参与提成
      let staffId: string | null = null;
      if (line.staffId) {
        const staff = await db.staff.findUnique({
          where: { id: line.staffId },
          select: { id: true, active: true },
        });
        if (!staff || !staff.active) throw new Error("销售员不存在或已停用");
        staffId = staff.id;
      }
      out.push({
        kind: "SERVICE",
        refId: svc.id,
        name: svc.name,
        skuName: null,
        unitPriceCents: toCents(Number(svc.standardPrice)),
        quantity: line.quantity,
        staffId,
      });
    } else {
      const product = await db.product.findUnique({
        where: { id: line.refId },
        select: { id: true, name: true, retailPrice: true, status: true },
      });
      if (!product) throw new Error("商品不存在");
      if (product.status !== "ON_SALE") throw new Error(`商品已下架：${product.name}`);
      let skuId: string | undefined;
      let skuName: string | null = null;
      let unitPriceCents = toCents(Number(product.retailPrice));
      if (line.skuId) {
        const sku = await db.productSku.findFirst({
          where: { id: line.skuId, productId: line.refId },
          select: { id: true, name: true, retailPrice: true, status: true },
        });
        if (!sku) throw new Error(`商品规格不存在：${product.name}`);
        if (sku.status !== "ON_SALE")
          throw new Error(`商品规格已下架：${product.name}（${sku.name}）`);
        skuId = sku.id;
        skuName = sku.name;
        unitPriceCents = toCents(Number(sku.retailPrice));
      }
      out.push({
        kind: "PRODUCT",
        refId: product.id,
        name: product.name,
        ...(skuId ? { skuId } : {}),
        skuName,
        unitPriceCents,
        quantity: line.quantity,
      });
    }
  }
  return out;
}

// 统一计价（预览与结算共用同一口径，保证与 settleOrderTx 完全一致）：
// - 寄养行：标准价 = 天数×日费 + 加收服务费 - 手动优惠；再按会员寄养折扣率折算
// - 附加行：标准价 × 会员服务/商品折扣率
// - 押金先抵充整单合计，超出部分退回会员余额，不足部分为需补付
async function computeBoardingPricing(
  db: Tx,
  boarding: {
    memberId: string;
    checkInAt: Date;
    dailyRate: unknown;
    deposit: unknown;
  },
  member: PricingMember,
  settings: PricingSettings,
  input: {
    checkOutAt: Date;
    discountCents: number;
    extraFeeCents: number;
    extraLines?: BoardingExtraLineInput[];
  }
): Promise<BoardingPricing> {
  if (!Number.isInteger(input.discountCents) || input.discountCents < 0) {
    throw new Error("优惠金额无效");
  }
  if (!Number.isInteger(input.extraFeeCents) || input.extraFeeCents < 0) {
    throw new Error("加收服务费无效");
  }

  const days = boardingDays(boarding.checkInAt, input.checkOutAt);
  const dailyRateCents = toCents(Number(boarding.dailyRate));
  const boardingStandardCents = Math.max(
    0,
    days * dailyRateCents + input.extraFeeCents - input.discountCents
  );
  const rawExtras = await resolveExtraLinesRaw(
    db,
    input.extraLines,
    boarding.memberId
  );

  // 与 settleOrderTx 同口径：会员权益按整单折前合计判定（含「仅全额余额支付才享权益」规则）
  const preDiscountTotal =
    boardingStandardCents +
    rawExtras.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0);
  const benefit = member
    ? resolveMemberBenefit(member, settings, preDiscountTotal)
    : null;

  const boardingRate = benefit ? benefit.boardingDiscount : 1;
  const boardingTotalCents = Math.round(boardingStandardCents * boardingRate);
  const boardingMemberDiscountCents = boardingStandardCents - boardingTotalCents;

  const extraLines: ResolvedExtraLine[] = rawExtras.map((l) => {
    // 与收银台同口径：仅服务 / 商品享受会员等级折扣；套餐购买与套餐核销按原价（核销为 0）
    const rate = benefit
      ? l.kind === "SERVICE"
        ? benefit.serviceDiscount
        : l.kind === "PRODUCT"
          ? benefit.productDiscount
          : 1
      : 1;
    const unitCents = Math.round(l.unitPriceCents * rate);
    return {
      ...l,
      unitCents,
      subtotalCents: unitCents * l.quantity,
      memberDiscountCents: (l.unitPriceCents - unitCents) * l.quantity,
    };
  });
  const extraTotalCents = extraLines.reduce((s, l) => s + l.subtotalCents, 0);
  const extraMemberDiscountCents = extraLines.reduce(
    (s, l) => s + l.memberDiscountCents,
    0
  );

  const totalCents = boardingTotalCents + extraTotalCents;
  const depositCents = toCents(Number(boarding.deposit));
  const depositUsedCents = Math.min(depositCents, totalCents);
  const balanceRefundCents = Math.max(0, depositCents - totalCents);
  const payableCents = totalCents - depositUsedCents;

  return {
    days,
    boardingStandardCents,
    boardingTotalCents,
    boardingMemberDiscountCents,
    extraLines,
    extraTotalCents,
    extraMemberDiscountCents,
    totalCents,
    memberDiscountCents: boardingMemberDiscountCents + extraMemberDiscountCents,
    depositCents,
    depositUsedCents,
    balanceRefundCents,
    payableCents,
  };
}

export async function previewBoardingFee(input: {
  boardingId: string;
  checkOutAt: Date;
  discountCents: number;
  extraFeeCents: number;
  extraLines?: BoardingExtraLineInput[];
}): Promise<PreviewBoardingFeeData> {
  const boarding = await prisma.boarding.findUnique({
    where: { id: input.boardingId },
    select: {
      id: true,
      status: true,
      checkInAt: true,
      dailyRate: true,
      deposit: true,
      memberId: true,
    },
  });
  if (!boarding) throw new Error("寄养记录不存在");
  if (boarding.status !== "CHECKED_IN") throw new Error("该记录已离店");
  if (input.checkOutAt < boarding.checkInAt) throw new Error("离店时间早于入住时间");

  const [member, settings] = await Promise.all([
    prisma.member.findUnique({
      where: { id: boarding.memberId },
      select: { memberLevel: true, memberExpiresAt: true, balance: true },
    }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);

  const p = await computeBoardingPricing(prisma, boarding, member, settings, {
    checkOutAt: input.checkOutAt,
    discountCents: input.discountCents,
    extraFeeCents: input.extraFeeCents,
    extraLines: input.extraLines,
  });

  return {
    days: p.days,
    boardingStandardCents: p.boardingStandardCents,
    boardingTotalCents: p.boardingTotalCents,
    boardingMemberDiscountCents: p.boardingMemberDiscountCents,
    extraLines: p.extraLines.map((l) => ({
      kind: l.kind,
      refId: l.refId,
      name: l.name,
      skuId: l.skuId,
      skuName: l.skuName,
      ...(l.redeemKind ? { redeemKind: l.redeemKind } : {}),
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      unitCents: l.unitCents,
      subtotalCents: l.subtotalCents,
      memberDiscountCents: l.memberDiscountCents,
      staffId: l.staffId ?? null,
    })),
    extraTotalCents: p.extraTotalCents,
    extraMemberDiscountCents: p.extraMemberDiscountCents,
    totalCents: p.totalCents,
    memberDiscountCents: p.memberDiscountCents,
    depositUsedCents: p.depositUsedCents,
    balanceRefundCents: p.balanceRefundCents,
    payableCents: p.payableCents,
  };
}

// ============ 离店结算 ============

export type CheckOutResult = {
  orderId: string | null;
  orderNo: string | null;
  // 整单实收（寄养 + 附加消费）
  totalCents: number;
  // 寄养部分（含会员寄养折扣）
  boardingTotalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  receipt: OrderReceipt | null;
};

// 离店结算：寄养费（BOARDING_FEE）与附加消费（洗护/美容/商品）合并为同一张订单，
// 押金抵充 + 补付一次收款、一张小票；押金多退到余额、关闭寄养记录、释放笼位全部在同一事务内。
export async function checkOutBoarding(input: {
  boardingId: string;
  actualCheckOutAt: Date;
  discountCents: number;
  extraFeeCents: number;
  cashMethod: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  extraLines?: BoardingExtraLineInput[];
}): Promise<CheckOutResult> {
  return await prisma.$transaction(async (tx) => {
    const boarding = await tx.boarding.findUnique({
      where: { id: input.boardingId },
      include: {
        pet: { select: { name: true } },
        member: {
          select: {
            id: true,
            memberLevel: true,
            memberExpiresAt: true,
            balance: true,
          },
        },
      },
    });
    if (!boarding) throw new Error("寄养记录不存在");
    if (boarding.status !== "CHECKED_IN") throw new Error("该记录已离店");
    if (input.actualCheckOutAt < boarding.checkInAt) {
      throw new Error("离店时间早于入住时间");
    }

    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });
    const pricing = await computeBoardingPricing(
      tx,
      boarding,
      boarding.member,
      settings,
      {
        checkOutAt: input.actualCheckOutAt,
        discountCents: input.discountCents,
        extraFeeCents: input.extraFeeCents,
        extraLines: input.extraLines,
      }
    );
    const {
      totalCents,
      depositUsedCents,
      balanceRefundCents,
      boardingTotalCents,
    } = pricing;

    // 1. 生成合并结算订单（寄养行 + 附加消费行，复用 settleOrderTx 统一记账）
    //    - 寄养行以标准价入账（会员寄养折扣由 settleOrderTx 统一计价，与 preview 同口径）
    //    - DEPOSIT 记录押金抵充，补付部分按所选现金方式
    let orderId: string | null = null;
    let orderNo: string | null = null;
    let receipt: OrderReceipt | null = null;
    if (totalCents > 0 || pricing.extraLines.length > 0) {
      const cashCents = totalCents - depositUsedCents;
      const payments: { method: string; cents: number }[] = [
        ...(depositUsedCents > 0
          ? [{ method: "DEPOSIT", cents: depositUsedCents }]
          : []),
        ...(cashCents > 0 ? [{ method: input.cashMethod, cents: cashCents }] : []),
      ];
      // 订单级销售员与收银台同口径：含服务项时取首个带销售员的服务项（均为老板则空）；
      // 无服务项时保留寄养指派员工，仅用于订单展示（提成只按 SERVICE 明细的 staffId 统计）
      const serviceExtras = pricing.extraLines.filter((l) => l.kind === "SERVICE");
      const orderStaffId =
        serviceExtras.length > 0
          ? serviceExtras.find((l) => l.staffId)?.staffId ?? null
          : boarding.staffId;
      const result = await settleOrderTx(tx, {
        memberId: boarding.memberId,
        staffId: orderStaffId,
        lines: [
          {
            kind: "BOARDING_FEE",
            refId: boarding.id,
            name: `寄养结算 · ${boarding.boardingNo}（${boarding.pet?.name ?? ""}）`,
            // 传标准价：会员寄养折扣由 settleOrderTx 统一计价（与 totalCents 同口径）
            unitPriceCents: pricing.boardingStandardCents,
            quantity: 1,
            discount: 1,
          },
          ...pricing.extraLines.map((l) => ({
            kind: l.kind,
            refId: l.refId,
            name: l.name,
            unitPriceCents: l.unitPriceCents,
            quantity: l.quantity,
            discount: 1,
            ...(l.skuId ? { skuId: l.skuId } : {}),
            // 服务项销售员（员工名册 id；null = 老板，不参与提成），与收银台结算同口径
            ...(l.kind === "SERVICE" ? { staffId: l.staffId ?? null } : {}),
            // 套餐核销：被核销的套餐内项目类型（与服务/商品销售员无关）
            ...(l.kind === "PACKAGE_REDEMPTION" ? { redeemKind: l.redeemKind } : {}),
          })),
        ],
        payments,
      });
      orderId = result.orderId;
      orderNo = result.orderNo;
      receipt = result.receipt;
    }

    // 2. 押金多退到会员余额（独立余额流水，刻意不关联订单：避免该订单后续退款把押金退还误计为订单退款）
    if (balanceRefundCents > 0) {
      const member = await tx.member.findUnique({
        where: { id: boarding.memberId },
      });
      if (!member) throw new Error("会员不存在，押金无法退回余额");
      const newBalance = toCents(Number(member.balance)) + balanceRefundCents;
      await tx.member.update({
        where: { id: boarding.memberId },
        data: { balance: toYuan(newBalance) },
      });
      await tx.balanceLog.create({
        data: {
          memberId: boarding.memberId,
          type: "ORDER_REFUND",
          amount: balanceRefundCents,
          giftAmount: 0,
          balanceAfter: newBalance,
          staffId: boarding.staffId,
          remark: `寄养押金退还 · ${boarding.boardingNo}`,
        },
      });
    }

    // 3. 关闭寄养记录 + 释放笼位（与记账同一事务，保证一致性）
    await tx.boarding.update({
      where: { id: boarding.id },
      data: {
        status: "CHECKED_OUT",
        actualCheckOutAt: input.actualCheckOutAt,
        // 寄养记录只记寄养部分费用；附加消费挂在其合并订单上
        totalFee: toYuan(boardingTotalCents),
        // 手工减免 + 会员寄养折扣
        discountAmount: toYuan(
          input.discountCents + pricing.boardingMemberDiscountCents
        ),
        extraFee: toYuan(input.extraFeeCents),
        orderId,
      },
    });
    await tx.cage.update({
      where: { id: boarding.cageId },
      data: { status: "FREE" },
    });

    return {
      orderId,
      orderNo,
      totalCents,
      boardingTotalCents,
      depositUsedCents,
      balanceRefundCents,
      receipt,
    };
  });
}