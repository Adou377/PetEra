import "server-only";

import { prisma } from "@/lib/prisma";
import { availablePoints } from "@/lib/points";
import { consumePointsFIFO, deductStockFEFO, generateNo } from "@/lib/ledger";

// 积分兑换专区（设计文档 §3.3 / §3.7）
// - 仅允许兑换标记了 allowPointsRedeem 的在售商品，积分价 = pointsCost
// - 走积分批次 FIFO 消耗，扣库存（REDEMPTION_OUT），不产生现金流水
// - 兑换不涉及成长值（§2.5）
// 本模块所有写操作均 throw Error（由 action 层 catch 转 {ok,error}），
// 保证事务在异常时正常回滚（避免「积分已扣 / 兑换单已建 但库存未扣」等不一致）。

export type RedeemableProduct = {
  id: string;
  name: string;
  brand: string | null;
  spec: string | null;
  stock: number;
  pointsCost: number;
};

export async function listRedeemableProducts(): Promise<RedeemableProduct[]> {
  const products = await prisma.product.findMany({
    where: { status: "ON_SALE", allowPointsRedeem: true, pointsCost: { not: null } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      brand: true,
      spec: true,
      stock: true,
      pointsCost: true,
    },
  });
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    brand: p.brand,
    spec: p.spec,
    stock: p.stock,
    pointsCost: p.pointsCost ?? 0,
  }));
}

export type RedemptionView = {
  id: string;
  redemptionNo: string;
  memberName: string;
  productName: string;
  quantity: number;
  pointsCost: number;
  totalPoints: number;
  status: "PENDING" | "COMPLETED" | "CANCELLED";
  createdAt: string;
};

export async function listRedemptions(): Promise<RedemptionView[]> {
  const list = await prisma.pointsRedemption.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      member: { select: { name: true } },
      product: { select: { name: true } },
    },
  });
  return list.map((r) => ({
    id: r.id,
    redemptionNo: r.redemptionNo,
    memberName: r.member.name,
    productName: r.product.name,
    quantity: r.quantity,
    pointsCost: r.pointsCost,
    totalPoints: r.totalPoints,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
  }));
}

export type RedeemResult = { redemptionId: string; redemptionNo: string };

// 兑换商品：FIFO 消耗积分 + 扣库存 + 写积分/库存日志
// 任何校验失败均 throw，整个 $transaction 回滚，保证积分/库存/兑换单一致。
export async function redeemProduct(input: {
  memberId: string;
  productId: string;
  quantity: number;
  staffId: string;
}): Promise<RedeemResult> {
  if (input.quantity <= 0) throw new Error("数量必须大于 0");

  return await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: input.productId } });
    if (!product) throw new Error("商品不存在");
    if (!product.allowPointsRedeem || product.status !== "ON_SALE" || !product.pointsCost) {
      throw new Error("该商品不支持积分兑换");
    }
    if (product.stock < input.quantity) throw new Error("库存不足");

    const member = await tx.member.findUnique({ where: { id: input.memberId } });
    if (!member) throw new Error("会员不存在");

    const needPoints = product.pointsCost * input.quantity;
    const batches = await tx.pointsBatch.findMany({
      where: {
        memberId: member.id,
        remainingPoints: { gt: 0 },
        expiresAt: { gt: new Date() },
      },
      select: { remainingPoints: true, expiresAt: true },
    });
    const have = availablePoints(
      batches.map((b) => ({ remainingPoints: b.remainingPoints, expiresAt: b.expiresAt }))
    );
    if (have < needPoints) {
      throw new Error(`积分不足（需 ${needPoints}，现有 ${have}）`);
    }

    // 兑换单（先建单，供积分/库存日志关联）
    const redemption = await tx.pointsRedemption.create({
      data: {
        redemptionNo: generateNo("PR"),
        memberId: member.id,
        productId: product.id,
        quantity: input.quantity,
        pointsCost: product.pointsCost,
        totalPoints: needPoints,
        status: "COMPLETED",
      },
    });

    // 扣积分（FIFO，记录 SPEND 日志并关联兑换单）
    const afterPoints = have - needPoints;
    const deducted = await consumePointsFIFO(
      tx,
      member.id,
      afterPoints,
      needPoints,
      `积分兑换 ${product.name} ×${input.quantity}`,
      [],
      { redemptionId: redemption.id }
    );
    // 正常情况下前置校验已保证 have >= needPoints，扣减不足视为并发冲突，
    // 直接 throw 让事务回滚（已建兑换单、已扣积分一并回滚）。
    if (deducted < needPoints) {
      throw new Error("积分扣减失败，请重试");
    }

    // 扣库存 + 库存日志（FEFO 批次扣减，条件 update 防超卖）
    await deductStockFEFO(tx, product.id, input.quantity, {
      type: "REDEMPTION_OUT",
      redemptionId: redemption.id,
      remark: `积分兑换出库 ${product.name}`,
    });

    return { redemptionId: redemption.id, redemptionNo: redemption.redemptionNo };
  });
}
