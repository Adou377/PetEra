// 财务业务 handler（P1-C）：费用管理 + 利润报表
// 全部信道仅老板可见（registerChannel role: BOSS）。
// 统计范围同经营看板：自然周期（本月/上月/本季度/本年/指定月份/自定义区间）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { toCents, toYuan } from "@/lib/ledger";
import { resolveDashboardRange, trendGranularityFor } from "@/lib/dashboard";
import type { Ctx } from "../src/ipc";
import type {
  ExpenseView,
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  FinanceRangeInput,
  ProfitReport,
  ProfitDailyPoint,
  ProfitTrend,
} from "@/lib/contract/finance";

// ============ 自然日工具 ============

function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// 解析 yyyy-MM-dd 为本地自然日 0 点；非法返回 null
function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

// 自然周（周一 0 点起）区间 [start, end)
function weekBounds(now: Date): { start: Date; end: Date } {
  const start = dayStart(now);
  const dow = (start.getDay() + 6) % 7; // 周一 = 0
  start.setDate(start.getDate() - dow);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start, end };
}

// 自然月区间 [start, end)
function monthBounds(now: Date): { start: Date; end: Date } {
  return {
    start: new Date(now.getFullYear(), now.getMonth(), 1),
    end: new Date(now.getFullYear(), now.getMonth() + 1, 1),
  };
}

// ============ 费用 ============

const addExpenseSchema = z.object({
  category: z.string().min(1, "费用类别必填").max(20),
  amount: z.number().positive("金额必须大于 0"),
  occurredAt: z.string().optional(),
  remark: z.string().max(200).optional(),
});

export async function addExpense(args: AddExpenseInput, _ctx: Ctx): Promise<AddExpenseResult> {
  const parsed = addExpenseSchema.safeParse(args);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = parsed.data;
  let occurredAt = new Date();
  if (d.occurredAt) {
    // 优先按本地自然日解析（避免 UTC 零点导致跨日），非日期格式再回退标准解析
    const localDay = parseLocalDate(d.occurredAt);
    if (localDay) {
      occurredAt = localDay;
    } else {
      const parsedDate = new Date(d.occurredAt);
      if (Number.isNaN(parsedDate.getTime())) return { error: "发生日期格式不正确" };
      occurredAt = parsedDate;
    }
  }
  try {
    const exp = await prisma.expense.create({
      data: {
        category: d.category,
        // 金额按分核对后落库（Decimal 元），避免浮点误差
        amount: toYuan(toCents(d.amount)),
        occurredAt,
        remark: d.remark || undefined,
        staffId: undefined,
      },
    });
    return { id: exp.id };
  } catch (e) {
    return { error: (e as Error).message || "添加费用失败" };
  }
}

export async function listExpenses(
  args: ListExpensesInput,
  _ctx: Ctx
): Promise<ExpenseListResult> {
  const range = args?.range ?? "all";
  const now = new Date();
  let where: { occurredAt?: { gte: Date; lt: Date } } = {};
  if (range === "today") {
    const start = dayStart(now);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    where = { occurredAt: { gte: start, lt: end } };
  } else if (range === "thisWeek") {
    const { start, end } = weekBounds(now);
    where = { occurredAt: { gte: start, lt: end } };
  } else if (range === "thisMonth") {
    const { start, end } = monthBounds(now);
    where = { occurredAt: { gte: start, lt: end } };
  }

  const [expenses, count, sums] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { occurredAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
    }),
    prisma.expense.count({ where }),
    prisma.expense.aggregate({ where, _sum: { amount: true } }),
  ]);
  const staffIds = [...new Set(expenses.map((e) => e.staffId).filter(Boolean))] as string[];
  const staffs = staffIds.length
    ? await prisma.staff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(staffs.map((u) => [u.id, u.name]));

  const view: ExpenseView[] = expenses.map((e) => ({
    id: e.id,
    category: e.category,
    amount: Number(e.amount),
    occurredAt: e.occurredAt.toISOString(),
    remark: e.remark,
    staffName: e.staffId ? nameById.get(e.staffId) ?? null : null,
    createdAt: e.createdAt.toISOString(),
  }));
  return { expenses: view, total: Number(sums._sum.amount ?? 0), count };
}

const deleteExpenseSchema = z.object({ id: z.string().min(1) });

export async function deleteExpense(args: { id: string }, _ctx: Ctx): Promise<AddExpenseResult> {
  const parsed = deleteExpenseSchema.safeParse(args);
  if (!parsed.success) return { error: "参数错误" };
  try {
    await prisma.expense.delete({ where: { id: parsed.data.id } });
    return { id: parsed.data.id };
  } catch {
    return { error: "费用记录不存在或已删除" };
  }
}

// ============ 利润报表 ============

// 期间收入：status=PAID 且 refundedAmount<totalAmount 的订单（净额口径用实际实收）
async function periodRevenue(start: Date, end: Date): Promise<{ total: number; serviceOrderCount: number }> {
  const orders = await prisma.order.findMany({
    where: { status: "PAID", createdAt: { gte: start, lt: end } },
    select: { actualAmount: true, refundedAmount: true, totalAmount: true, items: { select: { kind: true } } },
  });
  const valid = orders.filter((o) => Number(o.refundedAmount) < Number(o.totalAmount));
  const total = valid.reduce((s, o) => s + Number(o.actualAmount), 0);
  const serviceOrderCount = valid.filter((o) => o.items.some((i) => i.kind === "SERVICE")).length;
  return { total, serviceOrderCount };
}

// 商品成本：Σ(costPrice × quantity) 仅 kind=PRODUCT；costPrice=null → 按当前进价估算
async function periodProductCost(start: Date, end: Date): Promise<{ cost: number; estimated: boolean }> {
  const items = await prisma.orderItem.findMany({
    where: { kind: "PRODUCT", order: { status: "PAID", createdAt: { gte: start, lt: end } } },
    select: { quantity: true, costPrice: true, product: { select: { costPrice: true } } },
  });
  let cost = 0;
  let estimated = false;
  for (const it of items) {
    let unitCost = it.costPrice;
    if (unitCost === null) {
      unitCost = it.product?.costPrice ?? null;
      if (unitCost !== null) estimated = true;
    }
    if (unitCost !== null) cost += Number(unitCost) * it.quantity;
  }
  return { cost, estimated };
}

export async function getProfitReport(
  input: FinanceRangeInput | undefined,
  _ctx: Ctx
): Promise<ProfitReport> {
  const { start, end, range } = resolveDashboardRange(input);

  const [revenue, costInfo, expenses] = await Promise.all([
    periodRevenue(start, end),
    periodProductCost(start, end),
    prisma.expense.aggregate({
      where: { occurredAt: { gte: start, lt: end } },
      _sum: { amount: true },
    }),
  ]);

  const revenueSum = revenue.total;
  const productCost = costInfo.cost;
  const expense = Number(expenses._sum.amount ?? 0);
  const profit = revenueSum - productCost - expense;
  const avgOrderValue = revenue.serviceOrderCount > 0 ? revenueSum / revenue.serviceOrderCount : 0;
  const grossMargin = revenueSum > 0 ? (revenueSum - productCost) / revenueSum : 0;

  return {
    range,
    revenue: Math.round(revenueSum * 100) / 100,
    productCost: Math.round(productCost * 100) / 100,
    costEstimated: costInfo.estimated,
    expense: Math.round(expense * 100) / 100,
    profit: Math.round(profit * 100) / 100,
    avgOrderValue: Math.round(avgOrderValue * 100) / 100,
    grossMargin: Math.round(grossMargin * 10000) / 10000,
    orderCount: revenue.serviceOrderCount,
  };
}

type TrendBucket = {
  label: string;
  start: number;
  end: number;
  revenue: number;
  productCost: number;
  expense: number;
};

// 按自然日 / 自然周 / 自然月切分区间桶（首尾按所选区间裁剪）
function buildBuckets(
  start: Date,
  end: Date,
  granularity: "day" | "week" | "month"
): TrendBucket[] {
  const buckets: TrendBucket[] = [];
  if (granularity === "day") {
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const next = new Date(d);
      next.setDate(next.getDate() + 1);
      buckets.push({
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        start: d.getTime(),
        end: Math.min(next.getTime(), end.getTime()),
        revenue: 0,
        productCost: 0,
        expense: 0,
      });
    }
    return buckets;
  }

  if (granularity === "week") {
    let cursor = new Date(start);
    while (cursor.getTime() < end.getTime()) {
      const dow = (cursor.getDay() + 6) % 7; // 周一 = 0
      const nextMonday = new Date(cursor);
      nextMonday.setDate(nextMonday.getDate() + (7 - dow));
      const bucketEnd = nextMonday.getTime() < end.getTime() ? nextMonday : end;
      buckets.push({
        label: `${cursor.getMonth() + 1}/${cursor.getDate()}`,
        start: cursor.getTime(),
        end: bucketEnd.getTime(),
        revenue: 0,
        productCost: 0,
        expense: 0,
      });
      cursor = new Date(bucketEnd);
    }
    return buckets;
  }

  // 按月（自然月），跨年时标签带两位年份避免重复
  const months: { y: number; m: number; start: Date; end: Date }[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  while (cursor.getTime() < end.getTime()) {
    const nextMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    const bucketStart = cursor.getTime() < start.getTime() ? start : new Date(cursor);
    const bucketEnd = nextMonth.getTime() < end.getTime() ? nextMonth : end;
    months.push({
      y: cursor.getFullYear(),
      m: cursor.getMonth() + 1,
      start: bucketStart,
      end: bucketEnd,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const crossYear = months.length > 1 && months[0].y !== months[months.length - 1].y;
  for (const mo of months) {
    buckets.push({
      label: crossYear ? `${String(mo.y).slice(2)}/${mo.m}` : `${mo.m}月`,
      start: mo.start.getTime(),
      end: mo.end.getTime(),
      revenue: 0,
      productCost: 0,
      expense: 0,
    });
  }
  return buckets;
}

function bucketAt(buckets: TrendBucket[], time: number): TrendBucket | undefined {
  return buckets.find((b) => time >= b.start && time < b.end);
}

// 利润明细（按所选自然周期，粒度随跨度自动选择：按日 / 按周 / 按月）
export async function getProfitDaily(
  input: FinanceRangeInput | undefined,
  _ctx: Ctx
): Promise<ProfitTrend> {
  const { start, end, range } = resolveDashboardRange(input);
  const granularity = trendGranularityFor(range.preset, range.days);
  const buckets = buildBuckets(start, end, granularity);

  const [orders, items, expenses] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: { actualAmount: true, refundedAmount: true, totalAmount: true, createdAt: true },
    }),
    prisma.orderItem.findMany({
      where: { kind: "PRODUCT", order: { status: "PAID", createdAt: { gte: start, lt: end } } },
      select: {
        quantity: true,
        costPrice: true,
        product: { select: { costPrice: true } },
        order: { select: { createdAt: true } },
      },
    }),
    prisma.expense.findMany({
      where: { occurredAt: { gte: start, lt: end } },
      select: { amount: true, occurredAt: true },
    }),
  ]);

  for (const o of orders) {
    if (Number(o.refundedAmount) >= Number(o.totalAmount)) continue; // 全额已退不计
    const b = bucketAt(buckets, o.createdAt.getTime());
    if (b) b.revenue += Number(o.actualAmount);
  }
  for (const it of items) {
    const b = bucketAt(buckets, it.order.createdAt.getTime());
    if (!b) continue;
    const unitCost = it.costPrice ?? it.product?.costPrice;
    if (unitCost !== null && unitCost !== undefined) {
      b.productCost += Number(unitCost) * it.quantity;
    }
  }
  for (const e of expenses) {
    const b = bucketAt(buckets, e.occurredAt.getTime());
    if (b) b.expense += Number(e.amount);
  }

  const points: ProfitDailyPoint[] = buckets.map((b) => {
    const revenue = Math.round(b.revenue * 100) / 100;
    const productCost = Math.round(b.productCost * 100) / 100;
    const expense = Math.round(b.expense * 100) / 100;
    return {
      label: b.label,
      revenue,
      productCost,
      expense,
      profit: Math.round((b.revenue - b.productCost - b.expense) * 100) / 100,
    };
  });

  return { granularity, points };
}
