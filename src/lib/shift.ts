// 交班/日结核心（P0-T3）：开班、关班汇总、班次查询。渲染层与主进程共享。
// 设计约定：
// 1) 同一员工同时只能有一个 OPEN 班次；BOSS 可查看全部，STAFF 仅本人。
// 2) 结算时自动把订单挂到当班员工的 OPEN 班次（见 electron/backend/pos.ts）；
//    未开班也允许结算，订单 shiftId 为空，不计入任何班次。
// 3) 销售额按支付方式汇总 PaymentRecord(status=SUCCESS)；全额退款订单的支付记录
//    状态为 REFUNDED，天然剔除；部分退款订单保留 SUCCESS，退款额另计 refundAmount。
// 4) 退款不记录原支付方式，应交现金按「期初 + 现金原始收款（含后被全额退款的
//    REFUNDED 记录）- 退款总额」估算（假设退款均从现金抽屉出），与实点现金的
//    差额记为现金盈亏；展示用「现金销售额」仍只统计 SUCCESS（全额退款自动剔除）。
import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { toCents, toYuan } from "@/lib/ledger";

type ShiftWithStaff = Prisma.ShiftGetPayload<{ include: { staff: true } }>;

export type ShiftStatus = "OPEN" | "CLOSED";

export type ShiftTotals = {
  cashCents: number;
  wechatCents: number;
  alipayCents: number;
  balanceCents: number;
  orderCount: number;
  refundCents: number;
  // 班次期间该员工创建的挂单数（HoldOrder 无 shiftId，按员工+时间窗统计）
  holdCount: number;
  // 应交现金（分）= 期初备用金 + 现金收款总额（含后被全额退款的原始收款）- 退款总额
  cashInDrawerCents: number;
};

export type ShiftSummary = {
  id: string;
  shiftNo: string;
  staffId: string;
  staffName: string;
  status: ShiftStatus;
  openedAt: string;
  closedAt: string | null;
  openingFloatYuan: number;
  closingFloatYuan: number | null;
  cashSalesYuan: number;
  wechatSalesYuan: number;
  alipaySalesYuan: number;
  balanceSalesYuan: number;
  orderCount: number;
  holdCount: number;
  refundAmountYuan: number;
  cashInDrawerYuan: number;
  // 现金盈亏 = 实点 - 应交（正=长款，负=短款）；未录入实点为 null
  cashVarianceYuan: number | null;
  note: string | null;
};

export type ShiftOrderRow = {
  id: string;
  orderNo: string;
  createdAt: string;
  memberName: string | null;
  actualAmountYuan: number;
  refundedAmountYuan: number;
  status: string;
  payments: { method: string; amountYuan: number; status: string }[];
};

export type ShiftDetail = ShiftSummary & { orders: ShiftOrderRow[] };

// 班次号：SH + 日期 + - + 当日 3 位序号（含已关班，保证当日唯一递增）
async function nextShiftNo(): Promise<string> {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const prefix = `SH${date}-`;
  const todays = await prisma.shift.count({
    where: { shiftNo: { startsWith: prefix } },
  });
  return `${prefix}${String(todays + 1).padStart(3, "0")}`;
}

export async function getOpenShift(staffId: string) {
  return prisma.shift.findFirst({
    where: { staffId, status: "OPEN" },
    orderBy: { openedAt: "desc" },
  });
}

// 全局最新 OPEN 班次（同一时间全店仅允许一个 OPEN，P0-T3 安全约束）
export async function getAnyOpenShift() {
  return prisma.shift.findFirst({
    where: { status: "OPEN" },
    orderBy: { openedAt: "desc" },
    include: { staff: true },
  });
}

export async function openShift(input: {
  staffId: string;
  openingFloatYuan?: number;
}): Promise<ShiftSummary> {
  const openingFloatCents = toCents(input.openingFloatYuan ?? 0);
  if (openingFloatCents < 0) throw new Error("期初备用金不能为负");

  // 全局唯一 OPEN：避免多班次并行导致订单归属歧义；
  // 旧班次需由本人交班，或由 BOSS 强制关闭后再开新班。
  const anyOpen = await getAnyOpenShift();
  if (anyOpen) {
    throw new Error(
      `已有进行中的班次 ${anyOpen.shiftNo}（${anyOpen.staff.name}），请先交班`
    );
  }

  const shift = await prisma.shift.create({
    data: {
      shiftNo: await nextShiftNo(),
      staffId: input.staffId,
      openingFloat: toYuan(openingFloatCents),
      status: "OPEN",
    },
    include: { staff: true },
  });
  return toSummary(shift, emptyTotals(openingFloatCents), null);
}

function emptyTotals(openingFloatCents: number): ShiftTotals {
  return {
    cashCents: 0,
    wechatCents: 0,
    alipayCents: 0,
    balanceCents: 0,
    orderCount: 0,
    refundCents: 0,
    holdCount: 0,
    cashInDrawerCents: openingFloatCents,
  };
}

// 实时汇总（开班中也可预览）
export async function computeShiftTotals(shiftId: string): Promise<ShiftTotals> {
  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift) throw new Error("班次不存在");
  const openingFloatCents = toCents(Number(shift.openingFloat));

  const orders = await prisma.order.findMany({
    where: { shiftId, status: { not: "PENDING" } },
    select: {
      id: true,
      refundedAmount: true,
      paymentRecords: { select: { method: true, amount: true, status: true } },
    },
  });

  const totals: ShiftTotals = emptyTotals(openingFloatCents);
  let cashGrossCents = 0;
  totals.orderCount = orders.length;
  // 班次窗口内本班员工创建的挂单数（含已取单/已取消）
  totals.holdCount = await prisma.holdOrder.count({
    where: {
      staffId: shift.staffId,
      createdAt: {
        gte: shift.openedAt,
        ...(shift.closedAt ? { lte: shift.closedAt } : {}),
      },
    },
  });
  for (const o of orders) {
    totals.refundCents += toCents(Number(o.refundedAmount));
    for (const p of o.paymentRecords) {
      const cents = toCents(Number(p.amount));
      // 现金收款总额：全额退款订单的原收款记录状态为 REFUNDED，
      // 计算抽屉现金时需先计入原始收款、再统一扣减退款（见下方公式）。
      if (p.method === "CASH" && p.status !== "PENDING") cashGrossCents += cents;
      if (p.status !== "SUCCESS") continue;
      if (p.method === "CASH") totals.cashCents += cents;
      else if (p.method === "WECHAT") totals.wechatCents += cents;
      else if (p.method === "ALIPAY") totals.alipayCents += cents;
      else if (p.method === "BALANCE") totals.balanceCents += cents;
    }
  }
  // 应交现金 = 期初 + 现金原始收款 - 退款（假设退款均从现金抽屉出）
  totals.cashInDrawerCents = openingFloatCents + cashGrossCents - totals.refundCents;
  return totals;
}

function toSummary(
  shift: ShiftWithStaff,
  totals: ShiftTotals,
  closingFloatCents: number | null
): ShiftSummary {
  return {
    id: shift.id,
    shiftNo: shift.shiftNo,
    staffId: shift.staffId,
    staffName: shift.staff.name,
    status: shift.status as ShiftStatus,
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
    openingFloatYuan: Number(shift.openingFloat),
    closingFloatYuan:
      closingFloatCents != null ? Number(toYuan(closingFloatCents)) : null,
    cashSalesYuan: Number(toYuan(totals.cashCents)),
    wechatSalesYuan: Number(toYuan(totals.wechatCents)),
    alipaySalesYuan: Number(toYuan(totals.alipayCents)),
    balanceSalesYuan: Number(toYuan(totals.balanceCents)),
    orderCount: totals.orderCount,
    holdCount: totals.holdCount,
    refundAmountYuan: Number(toYuan(totals.refundCents)),
    cashInDrawerYuan: Number(toYuan(totals.cashInDrawerCents)),
    cashVarianceYuan:
      closingFloatCents != null
        ? Number(toYuan(closingFloatCents - totals.cashInDrawerCents))
        : null,
    note: shift.note,
  };
}

export async function getShiftSummary(shiftId: string): Promise<ShiftSummary> {
  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: { staff: true },
  });
  if (!shift) throw new Error("班次不存在");
  const totals = await computeShiftTotals(shiftId);
  const closingFloatCents =
    shift.closingFloat != null ? toCents(Number(shift.closingFloat)) : null;
  return toSummary(shift, totals, closingFloatCents);
}

export async function closeShift(input: {
  shiftId: string;
  staffId: string;
  // BOSS 可代忘交班的店员强制关闭（P0-T3 安全约束）
  isBoss?: boolean;
  closingFloatYuan?: number | null;
  note?: string | null;
}): Promise<ShiftSummary> {
  const shift = await prisma.shift.findUnique({
    where: { id: input.shiftId },
    include: { staff: true },
  });
  if (!shift) throw new Error("班次不存在");
  if (shift.status === "CLOSED") throw new Error("该班次已交班");
  if (shift.staffId !== input.staffId && !input.isBoss)
    throw new Error("只能结束本人的班次");

  const totals = await computeShiftTotals(shift.id);
  const closingFloatCents =
    input.closingFloatYuan != null ? toCents(input.closingFloatYuan) : null;
  if (closingFloatCents != null && closingFloatCents < 0)
    throw new Error("期末现金不能为负");

  await prisma.shift.update({
    where: { id: shift.id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      closingFloat: closingFloatCents != null ? toYuan(closingFloatCents) : null,
      cashSales: toYuan(totals.cashCents),
      wechatSales: toYuan(totals.wechatCents),
      alipaySales: toYuan(totals.alipayCents),
      balanceSales: toYuan(totals.balanceCents),
      orderCount: totals.orderCount,
      refundAmount: toYuan(totals.refundCents),
      cashInDrawer: toYuan(totals.cashInDrawerCents),
      note: input.note ?? null,
    },
  });

  return getShiftSummary(shift.id);
}

export async function listShifts(filter: {
  staffId?: string;
  status?: ShiftStatus;
  from?: Date;
  to?: Date;
  limit?: number;
  skip?: number;
}): Promise<{ shifts: ShiftSummary[]; total: number }> {
  const where = {
    ...(filter.staffId ? { staffId: filter.staffId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.from || filter.to
      ? {
          openedAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lte: filter.to } : {}),
          },
        }
      : {}),
  };
  const [shifts, total] = await Promise.all([
    prisma.shift.findMany({
      where,
      orderBy: { openedAt: "desc" },
      skip: filter.skip ?? 0,
      take: filter.limit ?? 20,
      include: { staff: true },
    }),
    prisma.shift.count({ where }),
  ]);
  // 列表用关班快照（OPEN 班次实时计算）
  const views = await Promise.all(
    shifts.map(async (s) => {
      if (s.status === "CLOSED") {
        const closingFloatCents =
          s.closingFloat != null ? toCents(Number(s.closingFloat)) : null;
        const holdCount = await prisma.holdOrder.count({
          where: {
            staffId: s.staffId,
            createdAt: { gte: s.openedAt, ...(s.closedAt ? { lte: s.closedAt } : {}) },
          },
        });
        const totals: ShiftTotals = {
          cashCents: toCents(Number(s.cashSales)),
          wechatCents: toCents(Number(s.wechatSales)),
          alipayCents: toCents(Number(s.alipaySales)),
          balanceCents: toCents(Number(s.balanceSales)),
          orderCount: s.orderCount,
          refundCents: toCents(Number(s.refundAmount)),
          holdCount,
          cashInDrawerCents: toCents(Number(s.cashInDrawer)),
        };
        return toSummary(s, totals, closingFloatCents);
      }
      const totals = await computeShiftTotals(s.id);
      return toSummary(s, totals, null);
    })
  );
  return { shifts: views, total };
}

export async function getShiftDetail(shiftId: string): Promise<ShiftDetail> {
  const summary = await getShiftSummary(shiftId);
  const orders = await prisma.order.findMany({
    where: { shiftId, status: { not: "PENDING" } },
    orderBy: { createdAt: "desc" },
    include: { member: true, paymentRecords: true },
  });
  return {
    ...summary,
    orders: orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      createdAt: o.createdAt.toISOString(),
      memberName: o.member?.name ?? null,
      actualAmountYuan: Number(o.actualAmount),
      refundedAmountYuan: Number(o.refundedAmount),
      status: o.status,
      payments: o.paymentRecords.map((p) => ({
        method: p.method,
        amountYuan: Number(p.amount),
        status: p.status,
      })),
    })),
  };
}
