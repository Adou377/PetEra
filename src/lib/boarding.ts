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

export type BoardingFeePreview = {
  days: number;
  totalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  payableCents: number;
  // P2：会员寄养折扣金额（分）
  memberDiscountCents: number;
};

// P2：会员寄养折扣率 —— 权益 ACTIVE 时按等级 boardingDiscount 计价，否则原价
async function boardingMemberRate(
  db: Tx,
  memberId: string | null,
  standardCents: number
): Promise<number> {
  if (!memberId) return 1;
  // 事务内顺序查询（交互式事务不并发发查询）
  const member = await db.member.findUnique({
    where: { id: memberId },
    select: { memberLevel: true, memberExpiresAt: true, balance: true },
  });
  const settings = await db.storeSettings.findUnique({ where: { id: 1 } });
  if (!member) return 1;
  const benefit = resolveMemberBenefit(member, settings, standardCents);
  return benefit.status === "ACTIVE" ? benefit.boardingDiscount : 1;
}

export async function previewBoardingFee(input: {
  boardingId: string;
  checkOutAt: Date;
  discountCents: number;
  extraFeeCents: number;
}): Promise<BoardingFeePreview> {
  const boarding = await prisma.boarding.findUnique({ where: { id: input.boardingId } });
  if (!boarding) throw new Error("寄养记录不存在");
  if (boarding.status !== "CHECKED_IN") throw new Error("该记录已离店");
  if (input.checkOutAt < boarding.checkInAt) throw new Error("离店时间早于入住时间");

  const days = boardingDays(boarding.checkInAt, input.checkOutAt);
  const standardCents = Math.max(
    0,
    days * toCents(Number(boarding.dailyRate)) + input.extraFeeCents - input.discountCents
  );
  // P2：会员寄养折扣（与结算口径一致：先算标准价，再按等级折扣率取整）
  const memberRate = await boardingMemberRate(prisma, boarding.memberId, standardCents);
  const totalCents = Math.round(standardCents * memberRate);
  const depositCents = toCents(Number(boarding.deposit));
  const depositUsedCents = Math.min(depositCents, totalCents);
  const balanceRefundCents = Math.max(0, depositCents - totalCents);
  const payableCents = totalCents - depositUsedCents;

  return {
    days,
    totalCents,
    depositUsedCents,
    balanceRefundCents,
    payableCents,
    memberDiscountCents: standardCents - totalCents,
  };
}

// ============ 离店结算 ============

export type CheckOutResult = {
  orderId: string | null;
  totalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
};

// 离店结算：押金抵充、补付、押金多退到余额、笼位释放，全部在单一事务内完成，
// 复用 settleOrderTx 记账，保证「钱已扣 + 笼位已释放 + boarding 已关闭」原子一致。
export async function checkOutBoarding(input: {
  boardingId: string;
  actualCheckOutAt: Date;
  discountCents: number;
  extraFeeCents: number;
  cashMethod: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
}): Promise<CheckOutResult> {
  return await prisma.$transaction(async (tx) => {
    const boarding = await tx.boarding.findUnique({
      where: { id: input.boardingId },
      include: { member: { select: { id: true } }, pet: { select: { name: true } } },
    });
    if (!boarding) throw new Error("寄养记录不存在");
    if (boarding.status !== "CHECKED_IN") throw new Error("该记录已离店");
    if (input.actualCheckOutAt < boarding.checkInAt) {
      throw new Error("离店时间早于入住时间");
    }

    const days = boardingDays(boarding.checkInAt, input.actualCheckOutAt);
    const dailyRateCents = toCents(Number(boarding.dailyRate));
    const standardCents = Math.max(
      0,
      days * dailyRateCents + input.extraFeeCents - input.discountCents
    );
    // P2：会员寄养折扣（settleOrderTx 内按同一折扣率再次计价，二者口径一致）
    const memberRate = await boardingMemberRate(tx, boarding.memberId, standardCents);
    const totalCents = Math.round(standardCents * memberRate);
    const memberDiscountCents = standardCents - totalCents;
    const depositCents = toCents(Number(boarding.deposit));
    const depositUsedCents = Math.min(depositCents, totalCents);
    const cashCents = totalCents - depositUsedCents;
    const balanceRefundCents = Math.max(0, depositCents - totalCents);

    // 1. 生成寄养结算订单（复用 settleOrderTx，在本事务内）：
    //    - BOARDING_FEE 一条，金额 = 总费用（押金抵充 + 补付）
    //    - DEPOSIT 记录押金抵充部分
    //    - 补付部分按现金方式
    let orderId: string | null = null;
    if (totalCents > 0) {
      const payments = [
        { method: "DEPOSIT" as const, cents: depositUsedCents },
        ...(cashCents > 0 ? [{ method: input.cashMethod, cents: cashCents }] : []),
      ];
      const result = await settleOrderTx(tx, {
        memberId: boarding.memberId,
        staffId: boarding.staffId,
        lines: [
          {
            kind: "BOARDING_FEE",
            refId: boarding.id,
            name: `寄养结算 · ${boarding.boardingNo}（${boarding.pet.name ?? ""}）`,
            // 传标准价：会员寄养折扣由 settleOrderTx 统一计价（与 totalCents 同口径）
            unitPriceCents: standardCents,
            quantity: 1,
            discount: 1,
          },
        ],
        payments,
      });
      orderId = result.orderId;
    }

    // 2. 押金多退到会员余额 + 关闭记录 + 释放笼位（与记账同一事务，保证一致性）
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
      // 押金多退同属余额入账，必须留流水，保证余额账与流水可对账
      await tx.balanceLog.create({
        data: {
          memberId: boarding.memberId,
          type: "ORDER_REFUND",
          amount: balanceRefundCents,
          giftAmount: 0,
          balanceAfter: newBalance,
          // 不关联寄养结算订单：避免该订单后续退款时把押金退还误计为订单退款
          staffId: boarding.staffId,
          remark: `寄养押金退还 · ${boarding.boardingNo}`,
        },
      });
    }
    await tx.boarding.update({
      where: { id: boarding.id },
      data: {
        status: "CHECKED_OUT",
        actualCheckOutAt: input.actualCheckOutAt,
        totalFee: toYuan(totalCents),
        // 手工减免 + 会员寄养折扣
        discountAmount: toYuan(input.discountCents + memberDiscountCents),
        extraFee: toYuan(input.extraFeeCents),
        orderId,
      },
    });
    await tx.cage.update({
      where: { id: boarding.cageId },
      data: { status: "FREE" },
    });

    return { orderId, totalCents, depositUsedCents, balanceRefundCents };
  });
}
