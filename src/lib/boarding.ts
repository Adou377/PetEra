import "server-only";

import { prisma } from "@/lib/prisma";
// 计费天数口径：与客户端弹窗、Electron 主进程共用同一实现，改一处即改全部
import { boardingDays } from "@/lib/boarding-days";
import {
  quoteOrder,
  resolveCouponForQuote,
  settleOrderTx,
  toCents,
  toYuan,
  generateNo,
  type CartLineInput,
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
// 实现见 @/lib/boarding-days（渲染层与服务端共用，禁止在此处另写一份）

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
        .filter((r) => (r.redeemKind ?? r.orderItem?.redeemKind) === line.redeemKind)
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

// 统一计价（预览、登记预估、结算共用同一口径，统一走 quoteOrder）：
// - 寄养行：标准价 = 天数×日费 + 加收服务费 - 手动优惠；会员寄养折扣由 quoteOrder 计算
// - 附加行：标准价 × 会员服务/商品折扣率（由 quoteOrder 计算）
// - 押金先抵充整单应付，超出部分退回会员余额，不足部分为需补付
// 说明：本函数不含优惠券；券在收银台统一结算入口（settleWithBoardings）由 quoteOrder 叠加，
//       因此登记页展示的是「会员折后、券前」的预估，最终以收银台结算口径为准。
async function computeBoardingPricing(
  db: Tx,
  boarding: {
    id: string;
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

  // 与收银台结算同口径：寄养行 + 附加行统一交给 quoteOrder（会员权益按整单折前合计判定）
  const quoteLines: CartLineInput[] = [
    {
      kind: "BOARDING_FEE",
      refId: boarding.id,
      name: "寄养费用",
      unitPriceCents: boardingStandardCents,
      quantity: 1,
      discount: 1,
    },
    ...rawExtras.map((l) => ({
      kind: l.kind,
      refId: l.refId,
      name: l.name,
      unitPriceCents: l.unitPriceCents,
      quantity: l.quantity,
      discount: 1,
      ...(l.skuId ? { skuId: l.skuId } : {}),
      ...(l.kind === "SERVICE" ? { staffId: l.staffId ?? null } : {}),
      ...(l.redeemKind ? { redeemKind: l.redeemKind } : {}),
    })),
  ];
  const quote = quoteOrder({
    lines: quoteLines,
    member,
    settings,
    coupon: null,
    waiveCents: 0,
  });

  const boardingLine = quote.lineAmounts[0];
  const boardingTotalCents = boardingLine.subtotalCents;
  const boardingMemberDiscountCents =
    (boardingLine.unitPriceCents - boardingLine.unitCents) * boardingLine.quantity;

  const extraLines: ResolvedExtraLine[] = rawExtras.map((raw, i) => {
    const line = quote.lineAmounts[i + 1];
    return {
      ...raw,
      unitCents: line.unitCents,
      subtotalCents: line.subtotalCents,
      memberDiscountCents: (raw.unitPriceCents - line.unitCents) * raw.quantity,
    };
  });
  const extraTotalCents = extraLines.reduce((s, l) => s + l.subtotalCents, 0);
  const extraMemberDiscountCents = extraLines.reduce(
    (s, l) => s + l.memberDiscountCents,
    0
  );

  const totalCents = quote.totalCents;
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
    memberDiscountCents: quote.memberDiscountCents,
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

// ============ 离店登记（两段式第一步） ============
// 登记即关单并释放笼位（离店语义），同时生成一张 BOARDING 来源的 PENDING 订单（只含寄养费行），
// 欠款以待结算单追踪；附加消费、用券、押金抵充、补付在收银台结算通道完成。
// 幂等：已登记且关联的 PENDING 单仍有效时复用原单，不重复关单 / 放笼位。

export type RegisterBoardingCheckOutResult = {
  orderId: string;
  orderNo: string;
  boardingId: string;
  boardingNo: string;
};

export async function registerBoardingCheckOut(input: {
  boardingId: string;
  actualCheckOutAt: Date;
  discountCents: number;
  extraFeeCents: number;
}): Promise<RegisterBoardingCheckOutResult> {
  return await prisma.$transaction(async (tx) => {
    const boarding = await tx.boarding.findUnique({
      where: { id: input.boardingId },
      include: {
        pet: { select: { name: true } },
        member: {
          select: { memberLevel: true, memberExpiresAt: true, balance: true },
        },
      },
    });
    if (!boarding) throw new Error("寄养记录不存在");

    // 幂等：已登记离店，且关联的待结算单仍在 → 复用原单
    if (boarding.status === "CHECKED_OUT") {
      if (boarding.orderId) {
        const existing = await tx.order.findUnique({
          where: { id: boarding.orderId },
          select: { id: true, orderNo: true, status: true },
        });
        if (existing && existing.status === "PENDING") {
          return {
            orderId: existing.id,
            orderNo: existing.orderNo,
            boardingId: boarding.id,
            boardingNo: boarding.boardingNo,
          };
        }
      }
      throw new Error("该记录已离店");
    }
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
      }
    );

    // 生成 BOARDING 来源的 PENDING 订单：只含寄养费行（标准价入账，会员折扣/券交结算引擎）
    const order = await tx.order.create({
      data: {
        orderNo: generateNo("ORD"),
        memberId: boarding.memberId,
        status: "PENDING",
        totalAmount: toYuan(pricing.boardingStandardCents),
        actualAmount: 0,
        items: {
          create: [
            {
              kind: "BOARDING_FEE",
              name: `寄养结算 · ${boarding.boardingNo}（${boarding.pet?.name ?? ""}）`,
              quantity: 1,
              unitPrice: toYuan(pricing.boardingStandardCents),
              subtotal: toYuan(pricing.boardingStandardCents),
            },
          ],
        },
      },
      select: { id: true, orderNo: true },
    });

    // 登记即关单 + 释放笼位（同一事务）
    await tx.boarding.update({
      where: { id: boarding.id },
      data: {
        status: "CHECKED_OUT",
        actualCheckOutAt: input.actualCheckOutAt,
        // 寄养记录只记寄养部分费用；附加消费挂在其合并订单上
        totalFee: toYuan(pricing.boardingTotalCents),
        // 手工减免 + 会员寄养折扣
        discountAmount: toYuan(
          input.discountCents + pricing.boardingMemberDiscountCents
        ),
        extraFee: toYuan(input.extraFeeCents),
        orderId: order.id,
      },
    });
    await tx.cage.update({
      where: { id: boarding.cageId },
      data: { status: "FREE" },
    });

    return {
      orderId: order.id,
      orderNo: order.orderNo,
      boardingId: boarding.id,
      boardingNo: boarding.boardingNo,
    };
  });
}

// ============ 挂单场景：收银台寄养草稿登记离店并挂到指定挂单 ============
// 与离店登记（registerBoardingCheckOut）同语义：关单 + 放笼位 + 服务端计费，
// 差异：不新建 PENDING 单，而是把 Boarding.orderId 挂到调用方传入的挂单上。
// 结算时挂单走 settleWithBoardings 的预登记路径：押金入池抵充、服务端价不信任前端。
export async function attachBoardingDraftsToPendingOrder(
  tx: Tx,
  input: {
    orderId: string;
    memberId: string | null;
    drafts: {
      boardingId: string;
      actualCheckOutAt: Date;
      discountCents: number;
      extraFeeCents: number;
    }[];
  }
): Promise<{
  memberId: string | null;
  boardings: Array<{
    boardingId: string;
    boardingNo: string;
    petName: string;
    standardCents: number;
  }>;
}> {
  const seen = new Set<string>();
  const out: Array<{
    boardingId: string;
    boardingNo: string;
    petName: string;
    standardCents: number;
  }> = [];
  let effectiveMemberId = input.memberId;
  for (const d of input.drafts) {
    if (seen.has(d.boardingId)) throw new Error("同一只寄养不能重复加入");
    seen.add(d.boardingId);
    if (!Number.isInteger(d.discountCents) || d.discountCents < 0) {
      throw new Error("优惠金额无效");
    }
    if (!Number.isInteger(d.extraFeeCents) || d.extraFeeCents < 0) {
      throw new Error("加收服务费无效");
    }
    const b = await tx.boarding.findUnique({
      where: { id: d.boardingId },
      include: { pet: { select: { name: true } } },
    });
    if (!b) throw new Error("寄养记录不存在");
    if (b.status !== "CHECKED_IN") {
      throw new Error(`寄养 ${b.boardingNo} 不在住或已离店`);
    }
    if (d.actualCheckOutAt < b.checkInAt) {
      throw new Error(`离店时间早于入住时间：${b.boardingNo}`);
    }
    if (effectiveMemberId && b.memberId !== effectiveMemberId) {
      throw new Error(`寄养 ${b.boardingNo} 不属于挂单会员`);
    }
    // 散客挂单带寄养草稿时，挂单归属寄养所在会员（结算押金/会员折扣都需要）
    effectiveMemberId = effectiveMemberId ?? b.memberId;
    const standardCents = Math.max(
      0,
      boardingDays(b.checkInAt, d.actualCheckOutAt) * toCents(Number(b.dailyRate)) +
        d.extraFeeCents -
        d.discountCents
    );
    await tx.boarding.update({
      where: { id: b.id },
      data: {
        status: "CHECKED_OUT",
        actualCheckOutAt: d.actualCheckOutAt,
        totalFee: toYuan(standardCents),
        discountAmount: toYuan(d.discountCents),
        extraFee: toYuan(d.extraFeeCents),
        orderId: input.orderId,
      },
    });
    await tx.cage.update({
      where: { id: b.cageId },
      data: { status: "FREE" },
    });
    out.push({
      boardingId: b.id,
      boardingNo: b.boardingNo,
      petName: b.pet.name,
      standardCents,
    });
  }
  return { memberId: effectiveMemberId, boardings: out };
}

// ============ 收银台统一结算（含寄养草稿 / 多只寄养 / 合并待结算单） ============
// 核心原则：载入 ≠ 离店。草稿寄养在结算事务内校验仍在住并逐只关单放笼位；
// 可同时含：购物车原有行 + N 只寄养草稿 + 已载入的 PENDING 单（挂单/预约/预登记寄养单）。
// 押金按所有寄养汇总抵充整单，多退合并为一笔余额流水；失败整体回滚（寄养仍在住、笼位仍占用）。

export type SettleWithBoardingsInput = {
  orderId?: string | null;
  memberId: string | null;
  staffId: string | null;
  lines: CartLineInput[];
  payments: { method: string; cents: number }[];
  waiveCents?: number;
  couponCode?: string;
  boardingDrafts?: {
    boardingId: string;
    actualCheckOutAt: Date;
    discountCents: number;
    extraFeeCents: number;
  }[];
};

export type SettleWithBoardingsResult = {
  orderId: string;
  orderNo: string;
  totalCents: number;
  receipt: OrderReceipt;
};

export async function settleWithBoardings(
  input: SettleWithBoardingsInput
): Promise<SettleWithBoardingsResult> {
  return await prisma.$transaction(async (tx) => {
    // 1. 已载入的待结算单（HOLD / APPOINTMENT / 预登记 BOARDING）
    let existingOrder: {
      id: string;
      memberId: string | null;
      staffId: string | null;
      boardings: { id: string; boardingNo: string; deposit: unknown; staffId: string | null }[];
    } | null = null;
    if (input.orderId) {
      const o = await tx.order.findUnique({
        where: { id: input.orderId },
        select: {
          id: true,
          memberId: true,
          staffId: true,
          status: true,
          boardings: {
            select: { id: true, boardingNo: true, deposit: true, staffId: true },
          },
        },
      });
      if (!o) throw new Error("订单不存在");
      if (o.status !== "PENDING") throw new Error("订单已结算或已关闭");
      existingOrder = {
        id: o.id,
        memberId: o.memberId,
        staffId: o.staffId,
        boardings: o.boardings,
      };
    }
    // 会员一致性：待结算单已有会员时，必须与所选会员一致；散客单（无会员）可由所选会员绑定
    if (
      existingOrder?.memberId &&
      input.memberId &&
      existingOrder.memberId !== input.memberId
    ) {
      throw new Error("待结算单会员与当前会员不一致，请先切换会员或取消载入待结算单");
    }
    const effectiveMemberId = input.memberId ?? existingOrder?.memberId ?? null;

    let member: {
      memberLevel: string;
      memberExpiresAt: Date | null;
      balance: unknown;
    } | null = null;
    if (effectiveMemberId) {
      member = await tx.member.findUnique({
        where: { id: effectiveMemberId },
        select: { memberLevel: true, memberExpiresAt: true, balance: true },
      });
      if (!member) throw new Error("会员不存在");
    }
    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });
    const couponRule = await resolveCouponForQuote(
      tx,
      input.couponCode,
      effectiveMemberId
    );

    // 2. 校验草稿寄养（必须仍在住、属于当前会员）
    const drafts = input.boardingDrafts ?? [];
    const seen = new Set<string>();
    const draftInfo: {
      boarding: {
        id: string;
        boardingNo: string;
        memberId: string;
        cageId: string;
        checkInAt: Date;
        dailyRate: unknown;
        deposit: unknown;
        staffId: string | null;
        pet: { name: string };
      };
      actualCheckOutAt: Date;
      discountCents: number;
      extraFeeCents: number;
      standardCents: number;
    }[] = [];
    for (const d of drafts) {
      if (seen.has(d.boardingId)) throw new Error("同一只寄养不能重复加入");
      seen.add(d.boardingId);
      if (!Number.isInteger(d.discountCents) || d.discountCents < 0) {
        throw new Error("优惠金额无效");
      }
      if (!Number.isInteger(d.extraFeeCents) || d.extraFeeCents < 0) {
        throw new Error("加收服务费无效");
      }
      const b = await tx.boarding.findUnique({
        where: { id: d.boardingId },
        include: { pet: { select: { name: true } } },
      });
      if (!b) throw new Error("寄养记录不存在");
      if (b.status !== "CHECKED_IN") throw new Error(`寄养 ${b.boardingNo} 不在住或已离店`);
      if (!effectiveMemberId || b.memberId !== effectiveMemberId) {
        throw new Error(`寄养 ${b.boardingNo} 不属于当前会员`);
      }
      if (d.actualCheckOutAt < b.checkInAt) {
        throw new Error(`离店时间早于入住时间：${b.boardingNo}`);
      }
      const days = boardingDays(b.checkInAt, d.actualCheckOutAt);
      const standardCents = Math.max(
        0,
        days * toCents(Number(b.dailyRate)) + d.extraFeeCents - d.discountCents
      );
      draftInfo.push({
        boarding: b,
        actualCheckOutAt: d.actualCheckOutAt,
        discountCents: d.discountCents,
        extraFeeCents: d.extraFeeCents,
        standardCents,
      });
    }

    // 3. 组装全量行：客户端行（过滤掉草稿寄养行以免信任前端价） + 服务端生成的草稿寄养行
    const clientLines = input.lines.filter(
      (l) => !(l.kind === "BOARDING_FEE" && seen.has(l.refId))
    );
    const draftLines: CartLineInput[] = draftInfo.map((x) => ({
      kind: "BOARDING_FEE",
      refId: x.boarding.id,
      name: `寄养结算 · ${x.boarding.boardingNo}（${x.boarding.pet.name}）`,
      unitPriceCents: x.standardCents,
      quantity: 1,
      discount: 1,
    }));
    const allLines = [...clientLines, ...draftLines];
    if (allLines.length === 0) throw new Error("订单为空");

    // 4. 统一报价（会员折扣 → 券互斥取更优 → 抹零）
    const quote = quoteOrder({
      lines: allLines,
      member,
      settings,
      coupon: couponRule,
      waiveCents: input.waiveCents ?? 0,
    });
    const payableCents = quote.payableCents;

    // 5. 押金汇总：草稿寄养 + 已载入预登记寄养的押金池
    const existingDeposits = (existingOrder?.boardings ?? []).reduce(
      (s, b) => s + toCents(Number(b.deposit)),
      0
    );
    const draftDeposits = draftInfo.reduce(
      (s, x) => s + toCents(Number(x.boarding.deposit)),
      0
    );
    const totalDepositCents = existingDeposits + draftDeposits;
    const depositUsedCents = Math.min(totalDepositCents, payableCents);
    const balanceRefundCents = Math.max(0, totalDepositCents - payableCents);
    const cashDueCents = payableCents - depositUsedCents;

    // 6. 支付校验 + 组装 DEPOSIT 支付行
    const paidCents = input.payments.reduce((s, p) => s + p.cents, 0);
    if (Math.abs(cashDueCents - paidCents) > 1) {
      throw new Error("实收与应收不一致");
    }
    const fullPayments = [
      ...(depositUsedCents > 0
        ? [{ method: "DEPOSIT", cents: depositUsedCents }]
        : []),
      ...input.payments.filter((p) => p.cents > 0),
    ];

    // 订单级销售员优先级（自上而下，先到先得）：
    //   1) 本次结算显式指定（收银台选择的销售员 / 首个有归属的服务项）
    //   2) 仅一只草稿寄养时，沿用该寄养的指派员工
    //   3) 已载入的待结算单上的销售员（预约签到单的指派员工）—— 不可被结算抹掉
    //   4) 已载入待结算单上预登记寄养的指派员工
    const staffId =
      input.staffId ??
      (draftInfo.length === 1 ? draftInfo[0].boarding.staffId : null) ??
      existingOrder?.staffId ??
      existingOrder?.boardings[0]?.staffId ??
      null;

    // 7. 记账（复用/新建订单、按全量行重建明细）
    const result = await settleOrderTx(tx, {
      memberId: effectiveMemberId,
      staffId,
      lines: allLines,
      payments: fullPayments,
      waiveCents: input.waiveCents ?? 0,
      ...(input.couponCode ? { couponCode: input.couponCode } : {}),
      ...(input.orderId ? { orderId: input.orderId } : {}),
    });

    // 8. 草稿寄养逐只关单 + 放笼位（预登记已 CHECKED_OUT 的寄养不动）
    for (let i = 0; i < draftInfo.length; i++) {
      const x = draftInfo[i];
      const line = quote.lineAmounts[clientLines.length + i];
      const memberDiscountCents = (x.standardCents - line.unitCents) * line.quantity;
      await tx.boarding.update({
        where: { id: x.boarding.id },
        data: {
          status: "CHECKED_OUT",
          actualCheckOutAt: x.actualCheckOutAt,
          totalFee: toYuan(line.subtotalCents),
          discountAmount: toYuan(x.discountCents + memberDiscountCents),
          extraFee: toYuan(x.extraFeeCents),
          orderId: result.orderId,
        },
      });
      await tx.cage.update({
        where: { id: x.boarding.cageId },
        data: { status: "FREE" },
      });
    }

    // 9. 押金多退：多只合并为一笔汇总余额流水（D-5），备注列出全部寄养单号
    if (balanceRefundCents > 0 && effectiveMemberId) {
      const m = await tx.member.findUnique({
        where: { id: effectiveMemberId },
        select: { balance: true },
      });
      if (!m) throw new Error("会员不存在，押金无法退回余额");
      const newBalance = toCents(Number(m.balance)) + balanceRefundCents;
      await tx.member.update({
        where: { id: effectiveMemberId },
        data: { balance: toYuan(newBalance) },
      });
      const nos = [
        ...(existingOrder?.boardings ?? []).map((b) => b.boardingNo),
        ...draftInfo.map((x) => x.boarding.boardingNo),
      ];
      await tx.balanceLog.create({
        data: {
          memberId: effectiveMemberId,
          type: "ORDER_REFUND",
          amount: balanceRefundCents,
          giftAmount: 0,
          balanceAfter: newBalance,
          staffId:
            draftInfo[0]?.boarding.staffId ??
            existingOrder?.staffId ??
            existingOrder?.boardings[0]?.staffId ??
            null,
          remark: `寄养押金退还 · ${nos.join("、")}`,
        },
      });
    }

    return {
      orderId: result.orderId,
      orderNo: result.orderNo,
      totalCents: payableCents,
      receipt: result.receipt,
    };
  });
}