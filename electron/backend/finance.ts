// 财务业务 handler（P1-C）：费用管理 + 利润报表
// 全部信道仅老板可见（registerChannel role: BOSS）。
// 统计范围同经营看板：自然周期（本月/上月/本季度/本年/指定月份/自定义区间）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { toCents, toYuan } from "@/lib/ledger";
import { loadPeriodRows } from "@/lib/dashboard";
import {
  aggregatePeriod,
  buildBuckets,
  buildProfitTrend,
  FIXED_EXPENSE_CATEGORIES,
  PURCHASE_CATEGORY,
  resolveRange,
  toAggItems,
  toAggOrders,
  trendGranularityFor,
} from "@/lib/dashboard-core";
import { parseLocalDate } from "@/lib/date";
import type { Ctx } from "../src/ipc";
import type {
  ExpenseView,
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ExpenseExportRow,
  FinanceRangeInput,
  ProfitReport,
  ProfitTrend,
} from "@/lib/contract/finance";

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
  // 统一用自然周期（与经营看板同一套语义），不再另起「今日/本周/本月/全部」
  const { start, end, range } = resolveRange(args?.range);
  const where = { occurredAt: { gte: start, lt: end } };

  const [expenses, count, sums, grouped] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { occurredAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
    }),
    prisma.expense.count({ where }),
    prisma.expense.aggregate({ where, _sum: { amount: true } }),
    prisma.expense.groupBy({
      by: ["category"],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);
  const staffIds = [...new Set(expenses.map((e) => e.staffId).filter(Boolean))] as string[];
  const staffs = staffIds.length
    ? await prisma.staff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(staffs.map((u) => [u.id, u.name]));

  const byCategory = grouped
    .map((g) => ({
      category: g.category,
      amount: Number(g._sum.amount ?? 0),
      count: g._count._all,
    }))
    .sort((a, b) => b.amount - a.amount);

  const view: ExpenseView[] = expenses.map((e) => ({
    id: e.id,
    category: e.category,
    amount: Number(e.amount),
    occurredAt: e.occurredAt.toISOString(),
    remark: e.remark,
    staffName: e.staffId ? nameById.get(e.staffId) ?? null : null,
    createdAt: e.createdAt.toISOString(),
    countsInProfit: e.category !== PURCHASE_CATEGORY,
  }));

  return {
    range,
    expenses: view,
    total: Number(sums._sum.amount ?? 0),
    count,
    byCategory,
    // 计入利润的费用（排除采购类）
    profitCountingTotal: byCategory
      .filter((c) => c.category !== PURCHASE_CATEGORY)
      .reduce((s, c) => s + c.amount, 0),
    // 固定费用（房租 + 工资 + 水电）
    fixedTotal: byCategory
      .filter((c) => FIXED_EXPENSE_CATEGORIES.includes(c.category))
      .reduce((s, c) => s + c.amount, 0),
  };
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

// ============ 利润报表（与经营看板同源，口径唯一） ============
//
// ★ 全部计算走 `@/lib/dashboard-core.ts`（纯函数内核），与经营看板**完全同源**：
//   同一份取数（`loadPeriodRows`）+ 同一份口径（`aggregatePeriod`）。
//   本文件只负责「取数 → 调内核 → 组装返回值」，**不重写任何口径**。
//   两边同区间的数值必须逐项相等（scripts/dashboard-parity.e2e.ts 守护）。

export async function getProfitReport(
  input: FinanceRangeInput | undefined,
  _ctx: Ctx
): Promise<ProfitReport> {
  const { start, end, range } = resolveRange(input);
  const { rows, expenses } = await loadPeriodRows(start, end);
  const { expense, profit } = aggregatePeriod(rows, expenses);

  return {
    range,
    revenue: profit.revenue,
    revenueGross: profit.revenueGross,
    refunded: profit.refunded,
    productCost: profit.productCost,
    costEstimated: profit.costEstimated,
    expense: profit.expense,
    expenseExcludedPurchase: expense.excludedPurchase,
    expenseRate: profit.expenseRate,
    profit: profit.profit,
    avgOrderValue: profit.avgOrderValue,
    serviceAvgValue: profit.serviceAvgValue,
    grossMargin: profit.grossMargin,
    netMargin: profit.netMargin,
    orderCount: profit.orderCount,
    serviceOrderCount: profit.serviceOrderCount,
  };
}

export async function getProfitDaily(
  input: FinanceRangeInput | undefined,
  _ctx: Ctx
): Promise<ProfitTrend> {
  const { start, end, range } = resolveRange(input);
  const granularity = trendGranularityFor(range.preset, range.days);
  const { rows, expenses } = await loadPeriodRows(start, end);
  const buckets = buildBuckets(start, end, granularity);
  const points = buildProfitTrend(
    buckets,
    toAggOrders(rows),
    toAggItems(rows),
    expenses
  );
  return { granularity, points };
}

// ============ 导出 ============

/**
 * 支出流水导出（按所选自然周期，导出**全部**记录而非当前页）。
 *
 * 与 `listExpenses` 共用同一份查询口径（同一个 `resolveRange` + 同一个 where），
 * 所以「页面显示的合计」与「导出的合计」必然相等。
 */
export async function exportExpenses(
  input: FinanceRangeInput | undefined,
  _ctx: Ctx
): Promise<ExpenseExportRow[]> {
  const { start, end } = resolveRange(input);
  const expenses = await prisma.expense.findMany({
    where: { occurredAt: { gte: start, lt: end } },
    orderBy: { occurredAt: "desc" },
  });
  const staffIds = [
    ...new Set(expenses.map((e) => e.staffId).filter(Boolean)),
  ] as string[];
  const staffs = staffIds.length
    ? await prisma.staff.findMany({
        where: { id: { in: staffIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(staffs.map((u) => [u.id, u.name]));
  return expenses.map((e) => ({
    occurredAt: e.occurredAt.toISOString(),
    category: e.category,
    amount: Number(e.amount),
    remark: e.remark,
    staffName: e.staffId ? nameById.get(e.staffId) ?? null : null,
    countsInProfit: e.category !== PURCHASE_CATEGORY,
  }));
}
