// 员工提成业务 handler（主进程）。
//
// 职责：查库 → 映射为 `CommissionSourceItem` → 调用纯函数内核 `src/lib/commission.ts` → 输出契约类型。
// 计算逻辑不在本文件：内核是唯一实现，看板与提成页共用同一份，避免口径漂移。
//
// 口径见 `docs/plans/员工提成计算页设计方案.md` §5.1。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { resolveDashboardRange } from "@/lib/dashboard-core";
import { computeCommission, type CommissionSourceItem } from "@/lib/commission";
import { formatLocalDate } from "@/lib/staff";
import type { Ctx } from "../src/ipc";
import type {
  CommissionDetailView,
  CommissionOverview,
  CommissionOverviewInput,
  CommissionPeriodResult,
  CommissionPeriodStatus,
  CommissionPeriodView,
  CommissionRangeInput,
  CommissionStaffView,
} from "@/lib/contract/commission";

// ============ 查询入参校验 ============

const rangeSchema = z.object({
  preset: z.enum([
    "thisMonth",
    "lastMonth",
    "thisQuarter",
    "thisYear",
    "month",
    "custom",
  ]),
  month: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
});

const detailQuerySchema = z.object({
  staffId: z.string().optional(),
  serviceKeyword: z.string().optional(),
  estimatedOnly: z.boolean().optional(),
  skip: z.number().int().min(0).optional(),
  take: z.number().int().min(1).max(500).optional(),
});

// ============ 数据层映射 ============

/**
 * 查区间内的服务明细并映射为内核输入。
 *
 * 过滤在此收口（不交给内核）：
 *   - 订单：status = PAID 且 refundedAmount < totalAmount（有效订单；全额退款订单 status 已是 REFUNDED）
 *   - 条目：kind = SERVICE（内核也会再过滤一次，双保险）
 *
 * 规则来源：OrderItem 快照优先；无快照回退服务当前值（由内核标记 estimated）。
 */
export async function loadCommissionSources(
  start: Date,
  end: Date
): Promise<CommissionSourceItem[]> {
  const orders = await prisma.order.findMany({
    where: {
      status: "PAID",
      createdAt: { gte: start, lt: end },
    },
    select: {
      id: true,
      orderNo: true,
      createdAt: true,
      totalAmount: true,
      refundedAmount: true,
      staffId: true,
      staff: { select: { name: true } },
      member: { select: { name: true } },
      items: {
        where: { kind: "SERVICE" },
        select: {
          id: true,
          kind: true,
          name: true,
          quantity: true,
          refundedQuantity: true,
          unitPrice: true,
          paidAmount: true,
          refundedAmount: true,
          staffId: true,
          staff: { select: { name: true } },
          serviceId: true,
          commissionType: true,
          commissionRate: true,
          commissionFixed: true,
          service: {
            select: { commissionType: true, commissionRate: true, commissionFixed: true },
          },
        },
      },
    },
  });

  const sources: CommissionSourceItem[] = [];
  for (const o of orders) {
    // 有效订单：未全额退款（部分退款订单仍有效，条目级再按净额扣减）
    if (Number(o.refundedAmount) >= Number(o.totalAmount)) continue;
    for (const i of o.items) {
      sources.push({
        orderItemId: i.id,
        orderId: o.id,
        orderNo: o.orderNo,
        occurredAt: o.createdAt.toISOString(),
        memberName: o.member?.name ?? null,
        kind: i.kind,
        quantity: i.quantity,
        refundedQuantity: i.refundedQuantity,
        unitPrice: Number(i.unitPrice),
        paidAmount: Number(i.paidAmount),
        refundedAmount: Number(i.refundedAmount),
        itemStaffId: i.staffId,
        itemStaffName: i.staff?.name ?? null,
        orderStaffId: o.staffId,
        orderStaffName: o.staff?.name ?? null,
        serviceName: i.name,
        snapshot:
          i.commissionType === null
            ? null
            : {
                type: i.commissionType as "FIXED" | "PERCENT",
                rate: i.commissionRate === null ? null : Number(i.commissionRate),
                fixed: i.commissionFixed === null ? null : Number(i.commissionFixed),
              },
        current: i.service
          ? {
              type: i.service.commissionType as "FIXED" | "PERCENT",
              rate:
                i.service.commissionRate === null ? null : Number(i.service.commissionRate),
              fixed:
                i.service.commissionFixed === null
                  ? null
                  : Number(i.service.commissionFixed),
            }
          : null,
      });
    }
  }
  return sources;
}

/** 员工档案元信息（岗位 / 启用状态 / 离职日期），用于汇总行展示 */
export async function loadStaffMeta(): Promise<
  Record<
    string,
    { name: string; position: string | null; active: boolean; leaveDate: string | null }
  >
> {
  const staffs = await prisma.staff.findMany({
    select: { id: true, name: true, position: true, active: true, leaveDate: true },
  });
  const map: Record<
    string,
    { name: string; position: string | null; active: boolean; leaveDate: string | null }
  > = {};
  for (const s of staffs) {
    map[s.id] = {
      name: s.name,
      position: s.position,
      active: s.active,
      leaveDate: formatLocalDate(s.leaveDate),
    };
  }
  return map;
}

// ============ 提成概览 ============

export async function getCommissionOverview(
  args: CommissionOverviewInput | undefined,
  _ctx: Ctx
): Promise<CommissionOverview> {
  const parsed = rangeSchema.safeParse(args ?? { preset: "thisMonth" });
  const input = parsed.success ? parsed.data : { preset: "thisMonth" as const };
  const { start, end, range } = resolveDashboardRange(input);

  const [sources, staffMeta] = await Promise.all([
    loadCommissionSources(start, end),
    loadStaffMeta(),
  ]);
  const result = computeCommission(sources, staffMeta);

  // 明细分页：先算全量（口径需闭合），再按筛选条件切页
  let details = result.details;
  if (args && typeof args === "object") {
    const q = detailQuerySchema.safeParse(args);
    if (q.success) {
      const { staffId, serviceKeyword, estimatedOnly } = q.data;
      if (staffId) {
        details = details.filter((d) =>
          staffId === "unassigned" ? d.staffId === null : d.staffId === staffId
        );
      }
      if (serviceKeyword) {
        const kw = serviceKeyword.trim().toLowerCase();
        if (kw) {
          details = details.filter((d) =>
            (d.serviceName ?? "").toLowerCase().includes(kw)
          );
        }
      }
      if (estimatedOnly) {
        details = details.filter((d) => d.estimated);
      }
    }
  }
  const detailCount = details.length;
  const skip = (args as { skip?: number } | undefined)?.skip ?? 0;
  const take = (args as { take?: number } | undefined)?.take ?? 50;
  const paged = details.slice(skip, skip + take);

  return {
    range,
    totals: result.totals,
    byStaff: result.byStaff as CommissionStaffView[],
    details: paged as CommissionDetailView[],
    detailCount,
  };
}

// ============ 导出 ============

/**
 * 导出提成明细（按所选周期取全量，不受分页限制）。
 * 与页面看到的是同一份口径（同一个内核），只是不切页。
 */
export async function exportCommissionDetails(
  args: CommissionRangeInput | undefined,
  _ctx: Ctx
): Promise<CommissionDetailView[]> {
  const parsed = rangeSchema.safeParse(args ?? { preset: "thisMonth" });
  const input = parsed.success ? parsed.data : { preset: "thisMonth" as const };
  const { start, end } = resolveDashboardRange(input);
  const sources = await loadCommissionSources(start, end);
  const result = computeCommission(sources);
  return result.details as CommissionDetailView[];
}

// ============ 结算单 ============

/** 由结算月（yyyy-MM）推导该月的自然区间 */
export function monthRange(period: string): { start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) throw new Error("结算月格式不正确");
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) throw new Error("结算月格式不正确");
  return {
    start: new Date(y, mo, 1),
    end: new Date(y, mo + 1, 1),
  };
}

export async function listCommissionPeriods(
  args: { period?: string } | undefined,
  _ctx: Ctx
): Promise<CommissionPeriodView[]> {
  const period = args?.period;
  const periods = await prisma.commissionPeriod.findMany({
    where: period ? { period } : undefined,
    orderBy: [{ period: "desc" }, { createdAt: "asc" }],
    include: { staff: { select: { name: true } } },
  });

  // 同一轮列表内按结算月缓存重算结果：同一月 N 个员工的结算单只重算一次
  // （原实现每个结算单都全量取数 + 全量重算一遍 → N+1，结算单一多就明显变慢）
  const recalcCache = new Map<
    string,
    Map<string, { count: number; commission: number }>
  >();
  const loadPeriodRecalc = async (
    recalcPeriod: string
  ): Promise<Map<string, { count: number; commission: number }>> => {
    const cached = recalcCache.get(recalcPeriod);
    if (cached) return cached;
    const { start, end } = monthRange(recalcPeriod);
    const sources = await loadCommissionSources(start, end);
    const result = computeCommission(sources);
    // 按员工聚合：有效服务数量与提成合计（未归属用空串作键）
    // P2-5：count 用 `effectiveQuantity`（数量 − 已退数量）之和，与结算单的
    //   `serviceCount` **完全同源**（`src/lib/commission.ts` 的 bucket.serviceCount）。
    //   原实现用明细条数（cur.count += 1）—— 同样是「数量」却一个数条数一个数件数，
    //   同名不同义。1 条 10 件的服务在两处分别是 1 和 10。
    const byStaff = new Map<string, { count: number; commission: number }>();
    for (const d of result.details) {
      const key = d.staffId ?? "";
      const cur = byStaff.get(key) ?? { count: 0, commission: 0 };
      cur.count += d.effectiveQuantity;
      cur.commission += d.commission;
      byStaff.set(key, cur);
    }
    recalcCache.set(recalcPeriod, byStaff);
    return byStaff;
  };

  const views: CommissionPeriodView[] = [];
  for (const p of periods) {
    views.push({
      id: p.id,
      staffId: p.staffId,
      staffName: p.staff.name,
      period: p.period,
      status: p.status as CommissionPeriodStatus,
      serviceCount: p.serviceCount,
      revenue: Number(p.revenue),
      commission: Number(p.commission),
      confirmedAt: p.confirmedAt?.toISOString() ?? null,
      paidAt: p.paidAt?.toISOString() ?? null,
      voidedAt: p.voidedAt?.toISOString() ?? null,
      voidReason: p.voidReason,
      note: p.note,
      createdAt: p.createdAt.toISOString(),
      drift: await computeDrift(p, loadPeriodRecalc),
    });
  }
  return views;
}

/**
 * 已锁定结算单与当前重算结果的差异。
 * 未锁定不校验（金额本就会随订单变动）；已锁定/已发放才比对。
 *
 * P2-5：返回的 `count` 是**有效服务数量**（与结算单 `serviceCount` 同源），
 *   不是明细条数 —— 原实现用 `mine.length`（条数），与 `serviceCount`（件数）同名不同义。
 *
 * `loadPeriodRecalc` 由调用方传入：**同一轮列表内**按结算月缓存重算结果。
 * 原实现每个结算单都跑一次「全量取数 + 全量重算」—— 同一月有 N 个员工的结算单
 * 就要查 N 遍库、算 N 遍（典型 N+1）。重算结果只与「结算月」有关，跨员工可共享。
 *
 * 缓存必须是**单轮内**的，不能做成模块级常驻 —— drift 的定义就是「与当前重算结果的差异」，
 * 订单变了必须重新算，常驻缓存会让 drift 永远停在旧值。
 */
async function computeDrift(
  p: { id: string; staffId: string; period: string; status: string; commission: unknown },
  loadPeriodRecalc: (
    period: string
  ) => Promise<Map<string, { count: number; commission: number }>>
): Promise<{ count: number; amount: number } | null> {
  if (p.status === "DRAFT" || p.status === "VOID") return null;
  const byStaff = await loadPeriodRecalc(p.period);
  // 未归属（staffId = null）的明细用空串作键；结算单一定有员工 id，不会误配
  const mine = byStaff.get(p.staffId);
  const current = mine?.commission ?? 0;
  const amount = Number((current - Number(p.commission)).toFixed(2));
  const count = mine?.count ?? 0;
  if (Math.abs(amount) < 0.005) return { count, amount: 0 };
  return { count, amount };
}

/**
 * 生成结算单草稿（幂等：同一员工 + 结算月已存在则复用，不覆盖）。
 */
export async function generateCommissionPeriod(
  args: { staffId: string; period: string; note?: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const staffId = z.string().min(1, "请选择员工").safeParse(args?.staffId);
  const period = z.string().regex(/^\d{4}-\d{2}$/, "结算月格式不正确").safeParse(args?.period);
  if (!staffId.success) return { ok: false, error: staffId.error.issues[0]?.message };
  if (!period.success) return { ok: false, error: period.error.issues[0]?.message };

  const staff = await prisma.staff.findUnique({ where: { id: staffId.data } });
  if (!staff) return { ok: false, error: "员工不存在" };

  // 幂等：已存在则复用
  const existing = await prisma.commissionPeriod.findUnique({
    where: { staffId_period: { staffId: staffId.data, period: period.data } },
  });
  if (existing) return { ok: true, id: existing.id, reused: true };

  const { start, end } = monthRange(period.data);
  const [sources, staffMeta] = await Promise.all([
    loadCommissionSources(start, end),
    loadStaffMeta(),
  ]);
  const result = computeCommission(sources, staffMeta);
  const mine = result.details.filter((d) => d.staffId === staffId.data);

  try {
    const created = await prisma.commissionPeriod.create({
      data: {
        staffId: staffId.data,
        period: period.data,
        status: "DRAFT",
        serviceCount: mine.reduce((s, d) => s + d.effectiveQuantity, 0),
        revenue: mine.reduce((s, d) => s + d.revenue, 0),
        commission: mine.reduce((s, d) => s + d.commission, 0),
        note: args?.note ?? null,
        items: {
          create: mine.map((d) => ({
            orderItemId: d.orderItemId,
            orderNo: d.orderNo,
            occurredAt: new Date(d.occurredAt),
            staffId: d.staffId,
            serviceName: d.serviceName ?? "",
            quantity: d.quantity,
            effectiveQuantity: d.effectiveQuantity,
            unitPrice: d.unitPrice,
            revenue: d.revenue,
            refundedAmount: d.refundedAmount,
            commissionType: d.commissionType ?? "PERCENT",
            commissionRate: d.commissionRate,
            commissionFixed: d.commissionFixed,
            commission: d.commission,
            estimated: d.estimated,
          })),
        },
      },
    });
    return { ok: true, id: created.id };
  } catch (e) {
    // 唯一键冲突：并发下另一方已创建，复用之（幂等）
    const conflict = await prisma.commissionPeriod.findUnique({
      where: { staffId_period: { staffId: staffId.data, period: period.data } },
    });
    if (conflict) return { ok: true, id: conflict.id, reused: true };
    return { ok: false, error: (e as Error).message || "生成结算单失败" };
  }
}

/**
 * 锁定结算单（DRAFT → CONFIRMED）。
 * 锁定时刷新快照金额（按当前计算），此后订单改动不再影响该单。
 */
export async function confirmCommissionPeriod(
  args: { id: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const id = z.string().min(1, "结算单不存在").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };

  const period = await prisma.commissionPeriod.findUnique({ where: { id: id.data } });
  if (!period) return { ok: false, error: "结算单不存在" };
  if (period.status !== "DRAFT") {
    return { ok: false, error: "只有草稿状态的结算单可以锁定" };
  }

  const { start, end } = monthRange(period.period);
  const sources = await loadCommissionSources(start, end);
  const result = computeCommission(sources);
  const mine = result.details.filter((d) => d.staffId === period.staffId);

  try {
    await prisma.$transaction([
      // 明细快照整体替换：与当前计算一致
      prisma.commissionPeriodItem.deleteMany({ where: { periodId: period.id } }),
      prisma.commissionPeriodItem.createMany({
        data: mine.map((d) => ({
          periodId: period.id,
          orderItemId: d.orderItemId,
          orderNo: d.orderNo,
          occurredAt: new Date(d.occurredAt),
          staffId: d.staffId,
          serviceName: d.serviceName ?? "",
          quantity: d.quantity,
          effectiveQuantity: d.effectiveQuantity,
          unitPrice: d.unitPrice,
          revenue: d.revenue,
          refundedAmount: d.refundedAmount,
          commissionType: d.commissionType ?? "PERCENT",
          commissionRate: d.commissionRate,
          commissionFixed: d.commissionFixed,
          commission: d.commission,
          estimated: d.estimated,
        })),
      }),
      prisma.commissionPeriod.update({
        where: { id: period.id },
        data: {
          status: "CONFIRMED",
          confirmedAt: new Date(),
          serviceCount: mine.reduce((s, d) => s + d.effectiveQuantity, 0),
          revenue: mine.reduce((s, d) => s + d.revenue, 0),
          commission: mine.reduce((s, d) => s + d.commission, 0),
        },
      }),
    ]);
    return { ok: true, id: period.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "锁定结算单失败" };
  }
}

/** 标记已发放（CONFIRMED → PAID） */
export async function markCommissionPeriodPaid(
  args: { id: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const id = z.string().min(1, "结算单不存在").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };

  const period = await prisma.commissionPeriod.findUnique({ where: { id: id.data } });
  if (!period) return { ok: false, error: "结算单不存在" };
  if (period.status !== "CONFIRMED") {
    return { ok: false, error: "只有已锁定的结算单可以标记已发放" };
  }
  try {
    await prisma.commissionPeriod.update({
      where: { id: period.id },
      data: { status: "PAID", paidAt: new Date() },
    });
    return { ok: true, id: period.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "标记发放失败" };
  }
}

/**
 * 删除草稿结算单（仅 DRAFT）。
 *
 * 作废接口对 DRAFT 会提示「草稿状态直接删除即可，无需作废」—— 本 handler 就是那个
 * 「删除」的落点。没有它时该提示指向一个不存在的功能，草稿单只能一直挂着：
 * 员工办理离职会自动生成当月草稿结算单，生成错了就清不掉。
 *
 * 已锁定 / 已发放的结算单不可删（那是工资凭据），只能作废。
 */
export async function deleteCommissionPeriod(
  args: { id: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const id = z.string().min(1, "结算单不存在").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };

  const period = await prisma.commissionPeriod.findUnique({
    where: { id: id.data },
    select: { id: true, status: true },
  });
  if (!period) return { ok: false, error: "结算单不存在" };
  if (period.status !== "DRAFT") {
    return {
      ok: false,
      error: "只有草稿状态的结算单可以删除；已锁定 / 已发放的请先作废",
    };
  }
  try {
    // 明细随主单级联删除（CommissionPeriodItem.periodId onDelete: Cascade）
    await prisma.commissionPeriod.delete({ where: { id: id.data } });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "删除结算单失败" };
  }
}

/** 作废结算单（CONFIRMED / PAID → VOID），需填原因 */
export async function voidCommissionPeriod(
  args: { id: string; reason?: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const id = z.string().min(1, "结算单不存在").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };
  const reason = z.string().max(200).optional().safeParse(args?.reason);
  if (!reason.success) return { ok: false, error: reason.error.issues[0]?.message };

  const period = await prisma.commissionPeriod.findUnique({ where: { id: id.data } });
  if (!period) return { ok: false, error: "结算单不存在" };
  if (period.status === "VOID") return { ok: false, error: "结算单已作废" };
  if (period.status === "DRAFT") {
    return { ok: false, error: "草稿状态直接删除即可，无需作废" };
  }
  try {
    await prisma.commissionPeriod.update({
      where: { id: period.id },
      data: {
        status: "VOID",
        voidedAt: new Date(),
        voidReason: args?.reason ?? null,
      },
    });
    return { ok: true, id: period.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "作废结算单失败" };
  }
}

/**
 * 重置结算单：按当前计算重新生成快照，回到 DRAFT。
 * 已发放（PAID）的单不可重置 —— 已发的工资不能被系统悄悄改掉。
 */
export async function resetCommissionPeriod(
  args: { id: string },
  _ctx: Ctx
): Promise<CommissionPeriodResult> {
  const id = z.string().min(1, "结算单不存在").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };

  const period = await prisma.commissionPeriod.findUnique({ where: { id: id.data } });
  if (!period) return { ok: false, error: "结算单不存在" };
  if (period.status === "PAID") {
    return { ok: false, error: "已发放的结算单不可重置，请先作废" };
  }
  if (period.status === "VOID") {
    return { ok: false, error: "已作废的结算单不可重置" };
  }

  const { start, end } = monthRange(period.period);
  const sources = await loadCommissionSources(start, end);
  const result = computeCommission(sources);
  const mine = result.details.filter((d) => d.staffId === period.staffId);

  try {
    await prisma.$transaction([
      prisma.commissionPeriodItem.deleteMany({ where: { periodId: period.id } }),
      prisma.commissionPeriodItem.createMany({
        data: mine.map((d) => ({
          periodId: period.id,
          orderItemId: d.orderItemId,
          orderNo: d.orderNo,
          occurredAt: new Date(d.occurredAt),
          staffId: d.staffId,
          serviceName: d.serviceName ?? "",
          quantity: d.quantity,
          effectiveQuantity: d.effectiveQuantity,
          unitPrice: d.unitPrice,
          revenue: d.revenue,
          refundedAmount: d.refundedAmount,
          commissionType: d.commissionType ?? "PERCENT",
          commissionRate: d.commissionRate,
          commissionFixed: d.commissionFixed,
          commission: d.commission,
          estimated: d.estimated,
        })),
      }),
      prisma.commissionPeriod.update({
        where: { id: period.id },
        data: {
          status: "DRAFT",
          confirmedAt: null,
          paidAt: null,
          serviceCount: mine.reduce((s, d) => s + d.effectiveQuantity, 0),
          revenue: mine.reduce((s, d) => s + d.revenue, 0),
          commission: mine.reduce((s, d) => s + d.commission, 0),
        },
      }),
    ]);
    return { ok: true, id: period.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "重置结算单失败" };
  }
}
