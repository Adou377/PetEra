// 财务业务 handler（P1-C）：费用管理 + 利润报表
// 全部信道仅老板可见（registerChannel role: BOSS）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { toCents, toYuan } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  ExpenseView,
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ProfitReport,
  ProfitDailyPoint,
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
  try {
    const exp = await prisma.expense.create({
      data: {
        category: d.category,
        // 金额按分核对后落库（Decimal 元），避免浮点误差
        amount: toYuan(toCents(d.amount)),
        occurredAt: d.occurredAt ? new Date(d.occurredAt) : new Date(),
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
  let gte: Date | undefined;
  if (range === "today") {
    gte = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (range === "week") {
    gte = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    gte.setDate(gte.getDate() - 6);
  } else if (range === "month") {
    gte = new Date(now.getFullYear(), now.getMonth(), 1);
  }

  const where = gte ? { occurredAt: { gte } } : {};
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

function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 近 n 天（含今天）自然日数组
function recentDays(n: number): Date[] {
  const days: Date[] = [];
  const today = dayStart(new Date());
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    days.push(d);
  }
  return days;
}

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

export async function getProfitReport(args: { days?: number }, _ctx: Ctx): Promise<ProfitReport> {
  // 默认 30 天
  const days = Math.min(Math.max(args?.days ?? 30, 1), 365);
  const end = dayStart(new Date());
  end.setDate(end.getDate() + 1);
  const start = new Date(end);
  start.setDate(start.getDate() - days);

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
    days,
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

// 利润明细（近 n 天按日聚合，供财务页图表）
export async function getProfitDaily(args: { days?: number }, _ctx: Ctx): Promise<ProfitDailyPoint[]> {
  const days = Math.min(Math.max(args?.days ?? 7, 1), 60);
  const list = recentDays(days);
  const buckets = new Map<string, ProfitDailyPoint>();
  for (const d of list) {
    buckets.set(dateKey(d), {
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      revenue: 0,
      productCost: 0,
      expense: 0,
      profit: 0,
    });
  }

  const start = list[0];
  const end = dayStart(new Date());
  end.setDate(end.getDate() + 1);

  const [orders, items, expenses] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: { actualAmount: true, refundedAmount: true, totalAmount: true, createdAt: true, items: { select: { kind: true } } },
    }),
    prisma.orderItem.findMany({
      where: { kind: "PRODUCT", order: { status: "PAID", createdAt: { gte: start, lt: end } } },
      select: { quantity: true, costPrice: true, product: { select: { costPrice: true } }, order: { select: { createdAt: true } } },
    }),
    prisma.expense.findMany({
      where: { occurredAt: { gte: start, lt: end } },
      select: { amount: true, occurredAt: true },
    }),
  ]);

  for (const o of orders) {
    if (Number(o.refundedAmount) >= Number(o.totalAmount)) continue; // 全额已退不计
    const key = dateKey(o.createdAt);
    const b = buckets.get(key);
    if (b) b.revenue += Number(o.actualAmount);
  }
  for (const it of items) {
    const key = dateKey(it.order.createdAt);
    const b = buckets.get(key);
    if (!b) continue;
    const unitCost = it.costPrice ?? it.product?.costPrice;
    if (unitCost !== null && unitCost !== undefined) {
      b.productCost += Number(unitCost) * it.quantity;
    }
  }
  for (const e of expenses) {
    if (!e) continue;
    const key = dateKey(e.occurredAt);
    const b = buckets.get(key);
    if (b) b.expense += Number(e.amount);
  }

  return [...buckets.values()].map((p) => ({
    ...p,
    revenue: Math.round(p.revenue * 100) / 100,
    productCost: Math.round(p.productCost * 100) / 100,
    expense: Math.round(p.expense * 100) / 100,
    profit: Math.round(p.profit * 100) / 100,
  }));
}