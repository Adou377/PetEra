// 经营指标内核（纯函数，零依赖）：看板与支出管理共用同一份口径。
//
// 为什么独立成文件：经营口径散落在 `src/lib/dashboard.ts`（看板）与
// `electron/backend/finance.ts`（财务）两份实现里，改一处漏一处必然漂移。
// 本模块是唯一事实源 —— 两边都调用它，禁止在别处重写任何一条口径。
//
// 依赖约束：本模块**不得**引入 `server-only` / prisma / `node:*`，
// 保持纯函数可被单测直接覆盖，也避免被打进浏览器包。
//
// 金额口径：入参一律为「元」（number），由数据层在聚合后统一从 Decimal 转换；
// 聚合过程禁止浮点累加误差扩散，统一按分取整（round2 / toCents 语义）。
//
// 口径定义见 `docs/plans/经营看板重构设计方案.md` §4.3（指标字典）。

import {
  MAX_CUSTOM_DAYS,
  dateKey,
  dayStart,
  parseLocalDate as parseDateLabel,
  parseMonthLabel,
} from "@/lib/date";
import type {
  CashPosition,
  DashboardKpi,
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
  KpiComparison,
  RevenueMixPoint,
  StoragePosition,
  TrendGranularity,
  TrendPoint,
  TrendSeries,
  UnitPriceItem,
  WaterfallStep,
} from "@/lib/contract/dashboard";

// ============ 通用工具 ============

/** 保留两位小数（金额统一出口） */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 比率保留四位小数（如毛利率 0.6815） */
export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** 安全除法：分母为 0 时返回 0（比率型指标无意义时统一按 0 处理） */
export function safeDiv(a: number, b: number): number {
  return b === 0 ? 0 : a / b;
}

// ============ 时间范围解析（自然周期） ============

export type ResolvedRange = {
  start: Date; // 含（自然日 0 点）
  end: Date; // 不含（结束日次日 0 点）
  range: DashboardRange;
};

function isRangePreset(value: unknown): value is DashboardRangePreset {
  return (
    value === "today" ||
    value === "yesterday" ||
    value === "thisWeek" ||
    value === "lastWeek" ||
    value === "thisMonth" ||
    value === "lastMonth" ||
    value === "thisQuarter" ||
    value === "thisYear" ||
    value === "month" ||
    value === "custom"
  );
}

/** 自然月信息：start 含、end 不含（次月 1 日 0 点）、lastDay 为当月最后一天 */
function monthMeta(y: number, m0: number) {
  const start = new Date(y, m0, 1);
  const end = new Date(y, m0 + 1, 1);
  const lastDay = new Date(y, m0 + 1, 0);
  const days = lastDay.getDate();
  return { start, end, lastDay, days, periodLabel: `${y}年${m0 + 1}月` };
}

/**
 * 解析统计周期 → 起止时间。
 * 口径：整月 / 整季 / 整年 / 任意指定月 / 自定义区间（最长 MAX_CUSTOM_DAYS 天）。
 */
export function resolveRange(input?: DashboardRangeInput): ResolvedRange {  const rawPreset = input?.preset;
  const preset: DashboardRangePreset = isRangePreset(rawPreset) ? rawPreset : "thisMonth";
  const today = dayStart(new Date());

  if (preset === "custom") {
    const start = parseDateLabel(input?.start);
    const endDay = parseDateLabel(input?.end);
    if (!start || !endDay) throw new Error("请选择完整的开始和结束日期");
    if (start.getTime() > endDay.getTime()) throw new Error("开始日期不能晚于结束日期");
    const days = Math.round((endDay.getTime() - start.getTime()) / 86400000) + 1;
    if (days > MAX_CUSTOM_DAYS) throw new Error(`自定义区间最长支持 ${MAX_CUSTOM_DAYS} 天`);
    const end = new Date(endDay);
    end.setDate(end.getDate() + 1);
    return {
      start,
      end,
      range: {
        preset,
        label: "自定义区间",
        periodLabel: "自定义区间",
        startLabel: dateKey(start),
        endLabel: dateKey(endDay),
        days,
      },
    };
  }

  if (preset === "month") {
    const parsed = parseMonthLabel(input?.month);
    if (!parsed) throw new Error("请选择要查看的月份");
    const m = monthMeta(parsed.y, parsed.m0);
    return {
      start: m.start,
      end: m.end,
      range: {
        preset,
        label: m.periodLabel,
        periodLabel: m.periodLabel,
        startLabel: dateKey(m.start),
        endLabel: dateKey(m.lastDay),
        days: m.days,
      },
    };
  }

  // 今日 / 昨日（老板每天高频查看）
  if (preset === "today" || preset === "yesterday") {
    const today = dayStart(new Date());
    const day =
      preset === "today" ? today : new Date(today.getTime() - 86400000);
    const start = day;
    const end = new Date(day.getTime() + 86400000);
    return {
      start,
      end,
      range: {
        preset,
        label: preset === "today" ? "今日" : "昨日",
        periodLabel: `${day.getFullYear()}年${day.getMonth() + 1}月${day.getDate()}日`,
        startLabel: dateKey(start),
        endLabel: dateKey(day),
        days: 1,
      },
    };
  }

  // 本周 / 上周（自然周：周一 ~ 周日）
  if (preset === "thisWeek" || preset === "lastWeek") {
    const today = dayStart(new Date());
    const dow = (today.getDay() + 6) % 7; // 周一 = 0
    const thisMonday = new Date(today.getTime() - dow * 86400000);
    const start =
      preset === "thisWeek" ? thisMonday : new Date(thisMonday.getTime() - 7 * 86400000);
    const end = new Date(start.getTime() + 7 * 86400000);
    const lastDay = new Date(end.getTime() - 86400000);
    return {
      start,
      end,
      range: {
        preset,
        label: preset === "thisWeek" ? "本周" : "上周",
        periodLabel: preset === "thisWeek" ? "本周" : "上周",
        startLabel: dateKey(start),
        endLabel: dateKey(lastDay),
        days: 7,
      },
    };
  }

  if (preset === "thisMonth" || preset === "lastMonth") {
    const anchor =
      preset === "lastMonth" ? new Date(today.getFullYear(), today.getMonth() - 1, 1) : today;
    const m = monthMeta(anchor.getFullYear(), anchor.getMonth());
    return {
      start: m.start,
      end: m.end,
      range: {
        preset,
        label: preset === "thisMonth" ? "本月" : "上月",
        periodLabel: m.periodLabel,
        startLabel: dateKey(m.start),
        endLabel: dateKey(m.lastDay),
        days: m.days,
      },
    };
  }

  if (preset === "thisQuarter") {
    const y = today.getFullYear();
    const q = Math.floor(today.getMonth() / 3);
    const start = new Date(y, q * 3, 1);
    const end = new Date(y, q * 3 + 3, 1);
    const lastDay = new Date(y, q * 3 + 3, 0);
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    return {
      start,
      end,
      range: {
        preset,
        label: "本季度",
        periodLabel: `${y}年第${q + 1}季度`,
        startLabel: dateKey(start),
        endLabel: dateKey(lastDay),
        days,
      },
    };
  }

  // thisYear
  const y = today.getFullYear();
  const start = new Date(y, 0, 1);
  const end = new Date(y + 1, 0, 1);
  const lastDay = new Date(y, 11, 31);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000);
  return {
    start,
    end,
    range: {
      preset,
      label: "本年",
      periodLabel: `${y}年`,
      startLabel: dateKey(start),
      endLabel: dateKey(lastDay),
      days,
    },
  };
}

/**
 * 环比区间：与「紧邻的上一等长周期」比较。
 * 例：本月 12/01-12/31 → 上月 11/01-11/30；自定义 10 天 → 上一个 10 天。
 */
export function previousRange(resolved: ResolvedRange): { start: Date; end: Date } {
  const { start, end } = resolved;
  const spanMs = end.getTime() - start.getTime();
  return { start: new Date(start.getTime() - spanMs), end: new Date(start.getTime()) };
}

/**
 * 同比区间：与「去年同期」比较（自然周期按同月同日；自定义按同一天数向前平移一年）。
 */
export function yoyRange(resolved: ResolvedRange): { start: Date; end: Date } {
  const { start, end } = resolved;
  const shift = (d: Date): Date => {
    const x = new Date(d);
    x.setFullYear(x.getFullYear() - 1);
    return x;
  };
  const ys = shift(start);
  const ye = shift(end);
  // 2/29 落到非闰年时会被 JS 自动进位到 3/1，这里回退到 2/28，保证区间不越界
  if (ys.getMonth() !== start.getMonth()) ys.setDate(0);
  if (ye.getMonth() !== end.getMonth()) ye.setDate(0);
  return { start: ys, end: ye };
}

/** 兼容既有调用点的别名（与 resolveRange 等价） */
export const resolveDashboardRange = resolveRange;

/** 趋势图粒度：月类按日、季度按自然周、年度按自然月；自定义按跨度自动选择 */
export function trendGranularityFor(preset: DashboardRangePreset, days: number): TrendGranularity {
  if (
    preset === "today" ||
    preset === "yesterday" ||
    preset === "thisWeek" ||
    preset === "lastWeek" ||
    preset === "thisMonth" ||
    preset === "lastMonth" ||
    preset === "month"
  ) {
    return "day";
  }
  if (preset === "thisQuarter") return "week";
  if (preset === "thisYear") return "month";
  if (days <= 31) return "day";
  if (days <= 180) return "week";
  return "month";
}

// ============ 订单聚合（营业额 / 成本 / 收入构成） ============

/** 订单明细种类（与 Prisma ItemKind 对齐） */
export type AggItemKind = "SERVICE" | "PRODUCT" | "BOARDING_FEE" | "PACKAGE_REDEMPTION" | "PACKAGE";

/** 参与聚合的订单（数据层已过滤 status=PAID） */
export type AggOrder = {
  createdAt: Date;
  /** 折后应收实付（退款前） */
  actualAmount: number;
  /** 累计已退金额 */
  refundedAmount: number;
  /** 折前总额（全额退款判定用） */
  totalAmount: number;
  /** 其中储值卡支付部分 */
  balanceAmount: number;
  /** 是否含服务条目 */
  hasService: boolean;
};

/** 参与聚合的订单明细 */
export type AggItem = {
  orderCreatedAt: Date;
  kind: AggItemKind;
  quantity: number;
  /** 已退数量（成本按净数量计算，与净额营业额口径一致） */
  refundedQuantity: number;
  /** 折前小计 */
  subtotal: number;
  /** 行级实付（已分摊整单折扣/券/抹零；合计恒等于订单实付） */
  paidAmount: number;
  /** 行级累计已退金额 */
  refundedAmount: number;
  /** 结算时快照的商品进价（null = 历史订单未记录） */
  costPrice: number | null;
  /** 商品当前进价（快照缺失时用于估算） */
  currentCostPrice: number | null;
};

// ============ 数据行形状（由数据层从 prisma 映射而来，纯 number） ============

/** 周期内的订单明细行（Decimal 已转 number） */
export type PeriodItemRow = {
  id: string;
  kind: AggItemKind;
  name: string | null;
  quantity: number;
  refundedQuantity: number;
  /** 折前小计 */
  subtotal: number;
  /** 行级实付（已分摊整单折扣/券/抹零；合计恒等于订单实付） */
  paidAmount: number;
  /** 行级累计已退金额 */
  refundedAmount: number;
  /** 结算时快照的商品进价（null = 历史订单未记录） */
  costPrice: number | null;
  /** 商品当前进价（快照缺失时用于估算） */
  currentCostPrice: number | null;
  /** 服务项销售员 */
  staffId: string | null;
  staffName: string | null;
  /** 所属服务分类名（分项均价按服务分类拆分时用） */
  serviceCategory: string | null;
  /** 提成规则快照（结算时冻结） */
  commissionType: string | null;
  commissionRate: number | null;
  commissionFixed: number | null;
  /** 服务当前提成规则（快照缺失时回退） */
  serviceCommissionType: "FIXED" | "PERCENT" | null;
  serviceCommissionRate: number | null;
  serviceCommissionFixed: number | null;
};

/** 周期内的订单行（Decimal 已转 number） */
export type PeriodOrderRow = {
  id: string;
  actualAmount: number;
  refundedAmount: number;
  totalAmount: number;
  balanceAmount: number;
  createdAt: Date;
  staffId: string | null;
  staffName: string | null;
  items: PeriodItemRow[];
};

/** 订单行 → 聚合入参（营业额 / 有效单数） */
export function toAggOrders(rows: PeriodOrderRow[]): AggOrder[] {
  return rows.map((o) => ({
    createdAt: o.createdAt,
    actualAmount: o.actualAmount,
    refundedAmount: o.refundedAmount,
    totalAmount: o.totalAmount,
    balanceAmount: o.balanceAmount,
    hasService: o.items.some((i) => i.kind === "SERVICE"),
  }));
}

/** 订单明细行 → 聚合入参（成本 / 收入构成） */
export function toAggItems(rows: PeriodOrderRow[]): AggItem[] {
  const out: AggItem[] = [];
  for (const o of rows) {
    for (const i of o.items) {
      out.push({
        orderCreatedAt: o.createdAt,
        kind: i.kind,
        quantity: i.quantity,
        refundedQuantity: i.refundedQuantity,
        subtotal: i.subtotal,
        paidAmount: i.paidAmount,
        refundedAmount: i.refundedAmount,
        costPrice: i.costPrice,
        currentCostPrice: i.currentCostPrice,
      });
    }
  }
  return out;
}

export type RevenueAggregate = {  /** 营业额（净额）：实付 − 已退 */
  revenue: number;
  /** 交易额（退款前）：Σ actualAmount */
  revenueGross: number;
  /** 本期退款合计 */
  refunded: number;
  /** 有效订单数 */
  orderCount: number;
  /** 含服务条目的有效订单数 */
  serviceOrderCount: number;
  /** 商品成本 */
  productCost: number;
  /** 成本是否含按当前进价估算的部分 */
  costEstimated: boolean;
  /** 收入构成（按行级实付净额归因，四项之和 ≡ 营业额） */
  mix: RevenueMixPoint[];
  /** 全口径客单价 = 营业额 ÷ 有效订单数 */
  avgOrderValue: number;
  /** 服务单均实收 = 营业额 ÷ 含服务条目的有效订单数 */
  serviceAvgValue: number;
};

const MIX_LABEL: Record<AggItemKind, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "套餐",
  PACKAGE: "套餐",
};

/**
 * 聚合营业额 / 成本 / 收入构成。
 *
 * 口径要点：
 * 1. **营业额是净额** —— 退款只改 `order.refundedAmount`、不改 `actualAmount`，
 *    所以必须自己减掉已退金额，否则部分退款单会虚增营业额。
 * 2. **收入构成用行级 `paidAmount` 归因** —— 它已分摊整单折扣/券/抹零，
 *    合计恒等于订单实付；用折前 `subtotal` 会与营业额对不上。
 * 3. **套餐按购买时计收** —— `PACKAGE_REDEMPTION` 行金额为 0，计入也不会重复。
 * 4. **成本按快照进价** —— 快照缺失时用商品当前进价估算并置 `costEstimated`。
 */
export function aggregateRevenue(orders: AggOrder[], items: AggItem[]): RevenueAggregate {
  // 有效订单：未全额退款（部分退款仍有效，但营业额按净额扣减）
  const valid = orders.filter((o) => o.refundedAmount < o.totalAmount);

  let revenueGross = 0;
  let refunded = 0;
  let serviceOrderCount = 0;
  for (const o of valid) {
    revenueGross += o.actualAmount;
    refunded += o.refundedAmount;
    if (o.hasService) serviceOrderCount += 1;
  }
  const revenue = revenueGross - refunded;

  // 收入构成：按行级实付净额归因
  const mixTotals = new Map<string, number>();
  for (const it of items) {
    const net = it.paidAmount - it.refundedAmount;
    if (net === 0) continue;
    const label = MIX_LABEL[it.kind];
    mixTotals.set(label, (mixTotals.get(label) ?? 0) + net);
  }
  const mix: RevenueMixPoint[] = [...mixTotals.entries()]
    .map(([label, value]) => ({ label, value: round2(value) }))
    .filter((x) => x.value > 0);

  // 商品成本：仅直售商品行（kind=PRODUCT），按**净数量**（已退数量不计入）
  // 与净额营业额口径保持一致：退款掉的部分既不确认收入，也不确认成本。
  let productCost = 0;
  let costEstimated = false;
  for (const it of items) {
    if (it.kind !== "PRODUCT") continue;
    const netQty = Math.max(0, it.quantity - it.refundedQuantity);
    if (netQty === 0) continue;
    let unit = it.costPrice;
    if (unit === null || unit === undefined) {
      unit = it.currentCostPrice;
      if (unit !== null && unit !== undefined) costEstimated = true;
    }
    if (unit !== null && unit !== undefined) productCost += unit * netQty;
  }

  const orderCount = valid.length;
  return {
    revenue: round2(revenue),
    revenueGross: round2(revenueGross),
    refunded: round2(refunded),
    orderCount,
    serviceOrderCount,
    productCost: round2(productCost),
    costEstimated,
    mix,
    avgOrderValue: round2(safeDiv(revenue, orderCount)),
    serviceAvgValue: round2(safeDiv(revenue, serviceOrderCount)),
  };
}

// ============ 费用聚合 ============

/** 费用类别「采购」不计入利润表（采购走库存口径，避免与商品成本重复扣减） */
export const PURCHASE_CATEGORY = "采购";

export type AggExpense = {
  category: string;
  amount: number;
  occurredAt: Date;
};

export type ExpenseAggregate = {
  /** 计入利润表的期间费用（已排除采购类） */
  total: number;
  /** 被排除的采购类金额（仅提示用） */
  excludedPurchase: number;
  /** 全部费用合计（含采购类） */
  grossTotal: number;
  /** 按类别结构 */
  byCategory: { category: string; amount: number }[];
};

/**
 * 聚合期间费用。
 *
 * 口径：利润口径**排除「采购」类** —— 商品成本已按 `costPrice` 快照扣过一次，
 * 再把采购计入费用会双重扣减利润。被排除的金额单独返回，供界面提示。
 */
export function aggregateExpenses(expenses: AggExpense[]): ExpenseAggregate {
  let total = 0;
  let excludedPurchase = 0;
  let grossTotal = 0;
  const byCategory = new Map<string, number>();
  for (const e of expenses) {
    grossTotal += e.amount;
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount);
    if (e.category === PURCHASE_CATEGORY) excludedPurchase += e.amount;
    else total += e.amount;
  }
  return {
    total: round2(total),
    excludedPurchase: round2(excludedPurchase),
    grossTotal: round2(grossTotal),
    byCategory: [...byCategory.entries()]
      .map(([category, amount]) => ({ category, amount: round2(amount) }))
      .sort((a, b) => b.amount - a.amount),
  };
}

// ============ 利润派生 ============

export type ProfitAggregate = {
  revenue: number;
  /** 交易额（退款前） */
  revenueGross: number;
  /** 本期退款合计 */
  refunded: number;
  productCost: number;
  costEstimated: boolean;
  expense: number;
  /** 期间费用率 = 费用 ÷ 营业额 */
  expenseRate: number;
  profit: number;
  grossMargin: number; // 0-1
  netMargin: number; // 0-1
  avgOrderValue: number;
  serviceAvgValue: number;
  orderCount: number;
  serviceOrderCount: number;
};

/**
 * 由营业额 / 成本 / 费用派生利润指标。
 * 口径：利润 = 营业额 − 商品成本 − 期间费用；毛利率 = 毛利 ÷ 营业额；净利率 = 利润 ÷ 营业额。
 */
export function aggregateProfit(
  revenue: RevenueAggregate,
  expense: ExpenseAggregate
): ProfitAggregate {
  const gross = revenue.revenue - revenue.productCost;
  const profit = gross - expense.total;
  return {
    revenue: revenue.revenue,
    revenueGross: revenue.revenueGross,
    refunded: revenue.refunded,
    productCost: revenue.productCost,
    costEstimated: revenue.costEstimated,
    expense: expense.total,
    expenseRate: round4(safeDiv(expense.total, revenue.revenue)),
    profit: round2(profit),
    grossMargin: round4(safeDiv(gross, revenue.revenue)),
    netMargin: round4(safeDiv(profit, revenue.revenue)),
    avgOrderValue: revenue.avgOrderValue,
    serviceAvgValue: revenue.serviceAvgValue,
    orderCount: revenue.orderCount,
    serviceOrderCount: revenue.serviceOrderCount,
  };
}

/**
 * 周期聚合便捷入口：营业额 + 费用 + 利润一次算完。
 * 看板与支出管理都调它，保证两边数值逐项相等。
 */
export function aggregatePeriod(
  rows: PeriodOrderRow[],
  expenses: AggExpense[]
): {
  revenue: RevenueAggregate;
  expense: ExpenseAggregate;
  profit: ProfitAggregate;
} {
  const revenue = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  const expense = aggregateExpenses(expenses);
  return { revenue, expense, profit: aggregateProfit(revenue, expense) };
}

// ============ 现金口径（收付实现） ============

export type PaymentMethodLike = "WECHAT" | "ALIPAY" | "CASH" | "BALANCE" | "DEPOSIT" | string;

export type AggPayment = {
  method: PaymentMethodLike;
  amount: number;
};

export type CashInput = {
  /** 周期内订单的支付流水（按订单创建时间归属，见下方说明） */
  payments: AggPayment[];
  /** 储值充值（本期） */
  recharge: number;
  /** 储值消耗（本期） */
  balanceConsume: number;
  /** 本期收取的寄养押金（按 checkInAt 归属） */
  depositCollected: number;
  /** 本期现金退款（外部退款部分） */
  cashRefund: number;
  /** 本期退卡退还的现金 */
  cardRefund: number;
};

/**
 * 计算现金口径（收付实现）。
 *
 * 口径（对应设计文档 §2.6）：
 * - **排除 BALANCE**：储值卡扣减不是本期新钱（钱在充值时已收）。
 * - **排除 DEPOSIT**：押金抵充的是已收的钱（入住时已收），本期只做抵扣。
 * - **计入储值充值**：充值只写 BalanceLog、不写 PaymentRecord，必须并入。
 * - **计入本期收取的押金**：押金在入住时收、离店才生成 DEPOSIT 支付行，
 *   所以按 `Boarding.deposit` + `checkInAt` 归集，避免押金被算两次。
 *
 * 注：PaymentRecord 没有自己的时间戳，只能按订单创建时间归属；
 * 结算与下单同时发生，作为收现时点的代理是可接受的近似。
 */
export function computeCashPosition(input: CashInput): CashPosition {
  let externalGross = 0;
  for (const p of input.payments) {
    if (p.method === "BALANCE" || p.method === "DEPOSIT") continue;
    externalGross += p.amount;
  }
  const externalCash = externalGross - input.cashRefund;
  const cashIn = externalCash + input.recharge + input.depositCollected - input.cardRefund;
  return {
    cashIn: round2(cashIn),
    externalCash: round2(externalCash),
    depositCollected: round2(input.depositCollected),
    recharge: round2(input.recharge),
    balanceConsume: round2(input.balanceConsume),
    cashRefund: round2(input.cashRefund),
    cardRefund: round2(input.cardRefund),
  };
}

// ============ 储值台账 ============

export type StorageInput = {
  /** 期初余额（元）—— 由 BalanceLog.balanceAfter 回溯 */
  openingBalance: number;
  /** 期末余额（元）—— 由 BalanceLog.balanceAfter 回溯 */
  closingBalance: number;
  /** 期末本金余额（元） */
  principalBalance: number;
  /** 期末赠送金余额（元） */
  giftBalance: number;
  /** 本期充值（本金部分，= 现金流入口径） */
  recharge: number;
  /** 本期充值赠送金（不是现金流入，是负债的一部分） */
  rechargeGift: number;
  /** 本期消耗（储值余额减少总额，含赠送金核销） */
  consume: number;
  /** 本期退款回补余额 */
  refundBack: number;
  /** 本期退卡清户总额（本金 + 赠送金，从余额侧扣减） */
  cardRefund: number;
  /** 在住寄养已收未结押金 */
  depositInHouse: number;
};

/**
 * 计算储值台账与负债敞口。
 *
 * 口径要点：
 * 1. **余额是时点值**：展示所选周期的**期末**余额（不是恒显示今天的余额），
 *    否则切到「上月」时会误导。
 * 2. **历史余额可回溯**：`BalanceLog.balanceAfter` = 每次变动后的总余额，
 *    故某会员在时点 T 的余额 = T 之前最后一条 BalanceLog 的 balanceAfter。
 * 3. **本金 / 赠送金必须拆开**：「充 1000 送 200」只收到 1000 现金却欠 1200 服务，
 *    混在一起看会高估负债质量。
 */
export function computeStoragePosition(input: StorageInput): StoragePosition {
  const balance = round2(input.closingBalance);
  const opening = round2(input.openingBalance);
  const delta = opening > 0 ? round4((balance - opening) / opening) : null;
  const expectedClosing = round2(
    opening + input.recharge + input.rechargeGift - input.consume + input.refundBack - input.cardRefund
  );
  return {
    balance,
    principalBalance: round2(input.principalBalance),
    giftBalance: round2(input.giftBalance),
    giftRatio: round4(safeDiv(input.giftBalance, balance)),
    openingBalance: opening,
    balanceDeltaPct: delta,
    consumeRate: round4(safeDiv(input.consume, opening)),
    depositInHouse: round2(input.depositInHouse),
    unpaidLiability: round2(balance + input.depositInHouse),
    scissors: round2(input.recharge - input.consume),
    rechargeGift: round2(input.rechargeGift),
    ledgerResidual: round2(balance - expectedClosing),
  };
}

// ============ 趋势桶 ============

export type TrendBucket = {
  label: string;
  start: number;
  end: number;
  revenue: number;
  productCost: number;
  expense: number;
  /** 有效订单数 */
  orders: number;
};

/**
 * 按自然日 / 自然周 / 自然月切分区间桶（首尾按所选区间裁剪）。
 * 桶的归属一律按「订单创建时间」—— 收入确认时点。
 */
export function buildBuckets(
  start: Date,
  end: Date,
  granularity: TrendGranularity
): TrendBucket[] {
  const buckets: TrendBucket[] = [];
  const push = (label: string, s: Date, e: Date) => {
    buckets.push({
      label,
      start: s.getTime(),
      end: Math.min(e.getTime(), end.getTime()),
      revenue: 0,
      productCost: 0,
      expense: 0,
      orders: 0,
    });
  };

  if (granularity === "day") {
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const next = new Date(d);
      next.setDate(next.getDate() + 1);
      push(`${d.getMonth() + 1}/${d.getDate()}`, d, next);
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
      push(`${cursor.getMonth() + 1}/${cursor.getDate()}`, cursor, bucketEnd);
      cursor = new Date(bucketEnd);
    }
    return buckets;
  }

  // 按月（自然月），跨年时标签带两位年份避免重复
  const monthKeys: { key: string; y: number; m: number }[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const lastDay = new Date(end.getTime() - 1);
  while (cursor.getTime() <= lastDay.getTime()) {
    monthKeys.push({
      key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
      y: cursor.getFullYear(),
      m: cursor.getMonth() + 1,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const crossYear = monthKeys.length > 1 && monthKeys[0].y !== monthKeys[monthKeys.length - 1].y;
  for (const mk of monthKeys) {
    const y = mk.y;
    const m0 = mk.m - 1;
    const bucketStart = new Date(y, m0, 1);
    const bucketEnd = new Date(y, m0 + 1, 1);
    const s = bucketStart.getTime() < start.getTime() ? start : bucketStart;
    const e = bucketEnd.getTime() < end.getTime() ? bucketEnd : end;
    push(crossYear ? `${String(y).slice(2)}/${mk.m}` : `${mk.m}月`, s, e);
  }
  return buckets;
}

/** 找到时间点所属的桶 */
export function bucketAt(buckets: TrendBucket[], time: number): TrendBucket | undefined {
  return buckets.find((b) => time >= b.start && time < b.end);
}

/**
 * 汇总趋势桶：营业额（净额）/ 商品成本 / 期间费用 → 逐桶利润。
 */
export function buildProfitTrend(
  buckets: TrendBucket[],
  orders: AggOrder[],
  items: AggItem[],
  expenses: AggExpense[]
): { label: string; revenue: number; productCost: number; expense: number; profit: number }[] {
  for (const o of orders) {
    if (o.refundedAmount >= o.totalAmount) continue;
    const b = bucketAt(buckets, o.createdAt.getTime());
    if (b) b.revenue += o.actualAmount - o.refundedAmount;
  }
  for (const it of items) {
    if (it.kind !== "PRODUCT") continue;
    const netQty = Math.max(0, it.quantity - it.refundedQuantity);
    if (netQty === 0) continue;
    const b = bucketAt(buckets, it.orderCreatedAt.getTime());
    if (!b) continue;
    const unit = it.costPrice ?? it.currentCostPrice;
    if (unit !== null && unit !== undefined) b.productCost += unit * netQty;
  }
  for (const e of expenses) {
    if (e.category === PURCHASE_CATEGORY) continue;
    const b = bucketAt(buckets, e.occurredAt.getTime());
    if (b) b.expense += e.amount;
  }
  return buckets.map((b) => {
    const revenue = round2(b.revenue);
    const productCost = round2(b.productCost);
    const expense = round2(b.expense);
    return {
      label: b.label,
      revenue,
      productCost,
      expense,
      profit: round2(revenue - productCost - expense),
    };
  });
}

/**
 * 构建营收趋势点（看板用）。
 * 口径：与利润趋势同一批订单，营业额按净额。
 */
export function buildRevenueTrend(
  orders: AggOrder[],
  start: Date,
  end: Date,
  granularity: TrendGranularity
): TrendPoint[] {
  if (end.getTime() <= start.getTime()) return [];
  const buckets = buildBuckets(start, end, granularity);
  for (const o of orders) {
    if (o.refundedAmount >= o.totalAmount) continue;
    const b = bucketAt(buckets, o.createdAt.getTime());
    if (b) b.revenue += o.actualAmount - o.refundedAmount;
  }
  return buckets.map((b) => ({ label: b.label, value: round2(b.revenue) }));
}


// ============ 趋势序列（五指标同源派生） ============

/** 现金口径的趋势输入（桶内归集用） */
export type AggCashInput = {
  /** 支付流水（按订单创建时间归属） */
  payments: { method: string; amount: number; at: number }[];
  /** 储值充值本金（按流水时间归属） */
  recharges: { amount: number; at: number }[];
  /** 寄养押金收取（按入住时间归属） */
  deposits: { amount: number; at: number }[];
  /** 现金退款（按退款时间归属） */
  refunds: { amount: number; at: number }[];
  /** 退卡清户（按流水时间归属） */
  cardRefunds: { amount: number; at: number }[];
};

/**
 * 现金收款的桶内序列。
 *
 * 口径与 `computeCashPosition` **完全一致**（同一份公式，只是按桶拆开）：
 * 桶内现金 = 桶内外部现金（排除 BALANCE / DEPOSIT）− 桶内现金退款
 *           + 桶内储值充值 + 桶内收取押金 − 桶内退卡。
 *
 * ⚠️ 为什么不复用现成序列：`sparks.cashIn` 之前错用了营业额序列 ——
 * 现金收款卡画的是营业额曲线，与卡上的数字对不上（说谎）。
 * 图表必须与卡片数值同源，所以这里单独按现金口径分桶。
 */
export function buildCashTrend(
  buckets: TrendBucket[],
  input: AggCashInput
): TrendPoint[] {
  const external = new Map<number, number>();
  const recharge = new Map<number, number>();
  const deposit = new Map<number, number>();
  const refund = new Map<number, number>();
  const cardRefund = new Map<number, number>();

  const add = (map: Map<number, number>, at: number, amount: number) => {
    const b = bucketAt(buckets, at);
    if (!b) return;
    map.set(b.start, (map.get(b.start) ?? 0) + amount);
  };

  for (const p of input.payments) {
    // BALANCE 是储值扣减（不是新钱），DEPOSIT 是押金抵充（钱在入住时已收）
    if (p.method === "BALANCE" || p.method === "DEPOSIT") continue;
    add(external, p.at, p.amount);
  }
  for (const r of input.recharges) add(recharge, r.at, r.amount);
  for (const d of input.deposits) add(deposit, d.at, d.amount);
  for (const r of input.refunds) add(refund, r.at, r.amount);
  for (const r of input.cardRefunds) add(cardRefund, r.at, r.amount);

  return buckets.map((b) => {
    const externalCash = (external.get(b.start) ?? 0) - (refund.get(b.start) ?? 0);
    const value =
      externalCash +
      (recharge.get(b.start) ?? 0) +
      (deposit.get(b.start) ?? 0) -
      (cardRefund.get(b.start) ?? 0);
    return { label: b.label, value: round2(value) };
  });
}

/**
 * 由同一批聚合点派生趋势序列（营业额 / 毛利 / 毛利率 / 单量 / 客单价 / 净利 / 现金）。
 * 切换趋势指标是纯前端重绘，**不重新查询**。
 */
export function buildTrendSeries(
  rows: PeriodOrderRow[],
  expenses: AggExpense[],
  start: Date,
  end: Date,
  granularity: TrendGranularity,
  cash?: AggCashInput
): TrendSeries {
  const buckets = buildBuckets(start, end, granularity);

  for (const o of rows) {
    if (o.refundedAmount >= o.totalAmount) continue;
    const b = bucketAt(buckets, o.createdAt.getTime());
    if (!b) continue;
    b.revenue += o.actualAmount - o.refundedAmount;
    b.orders += 1;
  }
  for (const it of toAggItems(rows)) {
    if (it.kind !== "PRODUCT") continue;
    const netQty = Math.max(0, it.quantity - it.refundedQuantity);
    if (netQty === 0) continue;
    const b = bucketAt(buckets, it.orderCreatedAt.getTime());
    if (!b) continue;
    const unit = it.costPrice ?? it.currentCostPrice;
    if (unit !== null && unit !== undefined) b.productCost += unit * netQty;
  }
  for (const e of expenses) {
    if (e.category === PURCHASE_CATEGORY) continue;
    const b = bucketAt(buckets, e.occurredAt.getTime());
    if (b) b.expense += e.amount;
  }

  const revenue: TrendPoint[] = [];
  const gross: TrendPoint[] = [];
  const grossMargin: TrendPoint[] = [];
  const orders: TrendPoint[] = [];
  const aov: TrendPoint[] = [];
  const profit: TrendPoint[] = [];
  const expenseRate: TrendPoint[] = [];
  for (const b of buckets) {
    const rev = round2(b.revenue);
    const cost = round2(b.productCost);
    const exp = round2(b.expense);
    revenue.push({ label: b.label, value: rev });
    gross.push({ label: b.label, value: round2(rev - cost) });
    // 毛利率序列：比率型，与 KPI 卡上的「毛利率」数值同源
    grossMargin.push({ label: b.label, value: round4(safeDiv(rev - cost, rev)) });
    orders.push({ label: b.label, value: b.orders });
    aov.push({ label: b.label, value: b.orders > 0 ? round2(rev / b.orders) : 0 });
    profit.push({ label: b.label, value: round2(rev - cost - exp) });
    expenseRate.push({ label: b.label, value: round4(safeDiv(exp, rev)) });
  }
  const cashSeries = cash ? buildCashTrend(buckets, cash) : [];
  return { revenue, gross, grossMargin, orders, aov, profit, expenseRate, cash: cashSeries };
}

// ============ 周期度量与 KPI 组装 ============

/** 一个统计周期的核心度量（用于 KPI 与对比计算） */
export type PeriodMetrics = {
  /**
   * 该周期是否**有任何数据**。
   * 全空的周期（去年同期还没开店）对比值必须显示「—」而不是 0，
   * 否则会把"没有可比数据"误读成"同期为零、暴涨无穷倍"。
   */
  hasData: boolean;
  revenue: number;
  productCost: number;
  expense: number;
  expenseExcludedPurchase: number;
  costEstimated: boolean;
  profit: number;
  grossMargin: number; // 0-1
  netMargin: number; // 0-1
  expenseRate: number; // 0-1
  avgOrderValue: number;
  serviceAvgValue: number;
  orderCount: number;
  serviceOrderCount: number;
  cashIn: number;
  externalCash: number;
  recharge: number;
  depositCollected: number;
  cashRefund: number;
  balanceConsume: number;
  mix: RevenueMixPoint[];
};

/** 环比 / 同比的文案（按当前周期推导） */
export const MOM_LABEL: Record<DashboardRangePreset, string> = {
  today: "昨日",
  yesterday: "前一日",
  thisWeek: "上周",
  lastWeek: "上上周",
  thisMonth: "上月",
  lastMonth: "上上月",
  thisQuarter: "上一季度",
  thisYear: "去年",
  month: "上一月",
  custom: "上一周期",
};

export const YOY_LABEL = "去年同期";

/**
 * 计算一个对比结果。
 *
 * ⚠️ 无可比数据时 `previous` / `deltaAbs` / `deltaPct` / `deltaPp` 全为 null，
 * 界面必须显示「—」而不是 0% —— 0% 是有意义的值，不能用来表示"没有数据"。
 * 比率型指标（毛利率 / 净利率）用**百分点差**（pp）表达，不用百分比变化率。
 */
export function comparePeriod(
  current: number,
  previous: number | null,
  previousLabel: string,
  isRatio = false
): KpiComparison {
  if (previous === null) {
    return { previous: null, deltaAbs: null, deltaPct: null, deltaPp: null, previousLabel };
  }
  const deltaAbs = round2(current - previous);
  return {
    previous: round2(previous),
    deltaAbs,
    // 比率型指标只给百分点差（pp），不给百分比变化率 —— "毛利率涨 1.6pp" 比 "涨 2.4%" 更准确
    deltaPct: isRatio || previous === 0 ? null : round4((current - previous) / previous),
    deltaPp: isRatio ? round2((current - previous) * 100) : null,
    previousLabel,
  };
}

/**
 * 组装首屏 6 张 KPI 卡。
 *
 * 关键约束：
 * - **营业额与现金收款必须成对出现** —— 前者算利润、后者看进账，缺一不可。
 * - **现金收款 `higherIsBetter = false`** —— 现金下降不一定变坏（可能只是本期没充值），
 *   它的涨跌 chip 不着色，只给箭头与文字（颜色不能是唯一信号）。
 * - 比率型指标走百分点差（pp），其余走百分比变化率。
 */
export function buildKpis(input: {
  current: PeriodMetrics;
  mom: PeriodMetrics | null;
  yoy: PeriodMetrics | null;
  momLabel: string;
  yoyLabel: string;
  sparks: Record<string, number[]>;
  drills: Record<string, { label: string; value: string }[]>;
}): DashboardKpi[] {
  const { current, mom, yoy, momLabel, yoyLabel, sparks, drills } = input;

  const defs: {
    key: string;
    label: string;
    value: number;
    format: DashboardKpi["format"];
    sub?: string;
    hint: string;
    higherIsBetter: boolean;
    isRatio?: boolean;
    pick: (m: PeriodMetrics) => number;
  }[] = [
    {
      key: "revenue",
      label: "营业额",
      value: current.revenue,
      format: "currency",
      sub: "实付 − 已退 · 含储值消耗",
      hint: "周期内已支付且未全额退款订单的净实付合计（实付 − 已退），含储值卡消耗部分。用于计算利润。",
      higherIsBetter: true,
      pick: (m) => m.revenue,
    },
    {
      key: "cashIn",
      label: "现金收款",
      value: current.cashIn,
      format: "currency",
      sub: "本期进账",
      hint: "本期真正进账的钱：外部现金（微信/支付宝/现金）+ 储值充值 + 本期收取押金 − 现金退款 − 退卡。不含储值卡扣减。",
      higherIsBetter: false,
      pick: (m) => m.cashIn,
    },
    {
      key: "orders",
      label: "客流",
      value: current.orderCount,
      format: "integer",
      sub: "有效订单",
      hint: "有效订单数：已支付且未全额退款的订单条数（不含未支付与全额退款）。",
      higherIsBetter: true,
      pick: (m) => m.orderCount,
    },
    {
      key: "aov",
      label: "客单价",
      value: current.avgOrderValue,
      format: "currency",
      sub: "营业额 ÷ 订单数",
      hint: "全口径客单价 = 营业额 ÷ 有效订单数。服务单均实收（只算含服务条目的订单）在下钻里看。",
      higherIsBetter: true,
      pick: (m) => m.avgOrderValue,
    },
    {
      key: "grossMargin",
      label: "毛利率",
      value: current.grossMargin,
      format: "percent",
      sub: "已扣商品成本",
      hint: "（营业额 − 商品成本）÷ 营业额。历史订单缺成本快照时按当前进价估算并标注。",
      higherIsBetter: true,
      isRatio: true,
      pick: (m) => m.grossMargin,
    },
    {
      key: "profit",
      label: "净利",
      value: current.profit,
      format: "currency",
      sub: "扣成本与费用后",
      hint: "营业额 − 商品成本 − 期间费用（费用口径已排除「采购」类，避免与商品成本重复扣减）。",
      higherIsBetter: true,
      pick: (m) => m.profit,
    },
  ];

  return defs.map((d) => ({
    key: d.key,
    label: d.label,
    value: d.value,
    format: d.format,
    sub: d.sub,
    hint: d.hint,
    higherIsBetter: d.higherIsBetter,
    // 对比周期全空时（去年同期还没开店）必须给 null —— 显示「—」而不是 0%
    mom: comparePeriod(
      d.value,
      mom && mom.hasData ? d.pick(mom) : null,
      momLabel,
      d.isRatio === true
    ),
    yoy: comparePeriod(
      d.value,
      yoy && yoy.hasData ? d.pick(yoy) : null,
      yoyLabel,
      d.isRatio === true
    ),
    spark: sparks[d.key] ?? [],
    drill: drills[d.key] ?? [],
  }));
}


// ============ 收入结构与成本归因（S3 / S4） ============

/** 服务化率 =（服务 + 寄养 + 套餐）÷ 营业额 */
export function serviceRatio(mix: RevenueMixPoint[], revenue: number): number {
  const service = mix
    .filter((m) => m.label === "服务" || m.label === "寄养" || m.label === "套餐")
    .reduce((s, m) => s + m.value, 0);
  return round4(safeDiv(service, revenue));
}

/** 数量单位（按明细类型） */
export const QUANTITY_UNIT: Record<string, string> = {
  SERVICE: "项",
  PRODUCT: "件",
  BOARDING_FEE: "晚",
  PACKAGE: "次",
  PACKAGE_REDEMPTION: "次",
};

/** 分项均价的输入行（已带分组名，由数据层 join 服务分类得到） */
export type UnitPriceSource = {
  /** 分组名（服务分类名 / 商品 / 寄养 / 套餐） */
  group: string;
  groupKind: AggItemKind;
  /** 该行净额实付 */
  amount: number;
  /** 该行数量 */
  quantity: number;
};

/**
 * 计算分项均价。
 *
 * 行业口径：客单价必须**分项目**看 —— 洗护 / 美容 / 用品 / 寄养混在一起看不出问题。
 * 金额取行级净额实付（已扣退款），数量取明细数量。
 */
export function computeUnitPrices(sources: UnitPriceSource[]): UnitPriceItem[] {
  const buckets = new Map<
    string,
    { name: string; kind: string; amount: number; quantity: number }
  >();
  for (const s of sources) {
    const key = `${s.groupKind}:${s.group}`;
    const b = buckets.get(key) ?? {
      name: s.group,
      kind: s.groupKind,
      amount: 0,
      quantity: 0,
    };
    b.amount += s.amount;
    b.quantity += s.quantity;
    buckets.set(key, b);
  }
  return [...buckets.entries()]
    .map(([key, b]) => ({
      key,
      name: b.name,
      amount: round2(b.amount),
      quantity: b.quantity,
      unit: QUANTITY_UNIT[b.kind] ?? "件",
      avg: b.quantity > 0 ? round2(b.amount / b.quantity) : 0,
    }))
    .filter((x) => x.quantity > 0)
    .sort((a, b) => b.amount - a.amount);
}

/** 固定费用类别（保守口径：这三项在周期内基本刚性） */
export const FIXED_EXPENSE_CATEGORIES = ["房租", "工资", "水电"];

/** 固定费用合计 */
export function fixedExpense(expenses: ExpenseAggregate): number {
  return round2(
    expenses.byCategory
      .filter((c) => FIXED_EXPENSE_CATEGORIES.includes(c.category))
      .reduce((s, c) => s + c.amount, 0)
  );
}

/**
 * 保本线与安全垫。
 *
 * 口径：保本线营业额 = 固定费用 ÷ 毛利率；安全垫 = 营业额 ÷ 保本线营业额。
 * 行业参考：宠物店缓冲垫极薄（80㎡ 社区店月销 7.2 万、扣完成本只剩 6 千），
 * 安全垫 < 1 意味着这个月的流水还盖不住固定支出。
 *
 * ⚠️ 毛利率 ≤ 0 时保本线无意义（越做越亏），返回 null 而不是 Infinity。
 */
export function computeBreakEven(input: {
  revenue: number;
  grossMargin: number;
  fixedCost: number;
}): { breakEvenRevenue: number | null; safetyRatio: number | null } {
  if (input.grossMargin <= 0) return { breakEvenRevenue: null, safetyRatio: null };
  const breakEvenRevenue = round2(input.fixedCost / input.grossMargin);
  const safetyRatio =
    breakEvenRevenue > 0 ? round2(input.revenue / breakEvenRevenue) : null;
  return { breakEvenRevenue, safetyRatio };
}

/** 利润瀑布：营业额 → 商品成本 → 毛利 → 期间费用 → 净利 */
export function buildProfitWaterfall(input: {
  revenue: number;
  productCost: number;
  expense: number;
}): WaterfallStep[] {
  const gross = round2(input.revenue - input.productCost);
  const profit = round2(gross - input.expense);
  return [
    { key: "revenue", label: "营业额", value: round2(input.revenue), type: "in" },
    { key: "cost", label: "商品成本", value: round2(input.productCost), type: "out" },
    { key: "gross", label: "毛利", value: gross, type: "total" },
    { key: "expense", label: "期间费用", value: round2(input.expense), type: "out" },
    { key: "profit", label: "净利", value: profit, type: "total" },
  ];
}

// ============ 客户健康（S5） ============

/** 会员成交行（用于复购率与贡献榜） */
export type CustomerOrderRow = {
  memberId: string | null;
  createdAt: Date;
  /** 净额实付（实付 − 已退） */
  netAmount: number;
};

/**
 * 客户健康：复购率 / 老客占比 / 新客 / 会员贡献榜。
 *
 * 口径定义（行业标准，勿改）：
 * - **本期成交会员** = 周期内有实付的订单的 memberId 去重集合。
 * - **新客** = 本期成交、且其**历史首单**落在本期区间内（第一次来就是本期）。
 * - **老客** = 本期成交 − 新客。
 * - **复购** = 本期成交、且在**回溯窗口内、但在本期开始之前**也成交过。
 *   ⚠️ 复购 ≠ 老客：老客是"历史上买过"，复购是"最近还在买" ——
 *   一个会员三个月前买过一次、今天又买，是老客但不是复购。
 */
export function computeCustomerHealth(input: {
  /** 周期内成交订单 */
  current: CustomerOrderRow[];
  /** 全历史成交订单（含本期；用于判定首单时间与回溯窗口） */
  history: CustomerOrderRow[];
  /** 本期起点（含） */
  periodStart: Date;
  /** 回溯窗口（天） */
  repeatWindowDays: number;
  /** 会员 id → 展示信息 */
  memberInfo: Map<string, { name: string; phone: string }>;
  /** 贡献榜条数 */
  topLimit?: number;
}): {
  customerCount: number;
  returningCount: number;
  returningRate: number | null;
  newCustomerCount: number;
  repeatCount: number;
  repeatRate: number | null;
  repeatWindowDays: number;
  topContributors: {
    memberId: string;
    name: string;
    phone: string;
    revenue: number;
    orderCount: number;
  }[];
} {
  const { current, history, periodStart, repeatWindowDays, memberInfo } = input;
  const topLimit = input.topLimit ?? 10;

  // 本期成交会员（按人聚合）
  const currentByMember = new Map<string, { revenue: number; orderCount: number }>();
  for (const o of current) {
    if (!o.memberId) continue;
    const b = currentByMember.get(o.memberId) ?? { revenue: 0, orderCount: 0 };
    b.revenue += o.netAmount;
    b.orderCount += 1;
    currentByMember.set(o.memberId, b);
  }

  // 全历史：每个会员的首单时间 + 回溯窗口内（本期开始前）是否有成交
  const periodStartAt = periodStart.getTime();
  const windowStartAt = periodStartAt - repeatWindowDays * 86400000;
  const firstOrderAt = new Map<string, number>();
  const priorInWindow = new Set<string>();
  for (const o of history) {
    if (!o.memberId) continue;
    const t = o.createdAt.getTime();
    const first = firstOrderAt.get(o.memberId);
    if (first === undefined || t < first) firstOrderAt.set(o.memberId, t);
    // 回溯窗口内、且发生在本期开始之前 → 复购线索
    if (t >= windowStartAt && t < periodStartAt) priorInWindow.add(o.memberId);
  }

  let newCustomerCount = 0;
  for (const memberId of currentByMember.keys()) {
    const first = firstOrderAt.get(memberId);
    // 首单落在本期区间 → 新客（无历史也算新客）
    if (first === undefined || first >= periodStartAt) newCustomerCount += 1;
  }
  const repeatCount = [...currentByMember.keys()].filter((id) =>
    priorInWindow.has(id)
  ).length;

  const customerCount = currentByMember.size;
  const returningCount = customerCount - newCustomerCount;

  const topContributors = [...currentByMember.entries()]
    .map(([memberId, b]) => {
      const info = memberInfo.get(memberId);
      return {
        memberId,
        name: info?.name ?? "未知会员",
        phone: info?.phone ?? "",
        revenue: round2(b.revenue),
        orderCount: b.orderCount,
      };
    })
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, topLimit);

  return {
    customerCount,
    returningCount,
    returningRate: round4(safeDiv(returningCount, customerCount)),
    newCustomerCount,
    repeatCount,
    repeatRate: round4(safeDiv(repeatCount, customerCount)),
    repeatWindowDays,
    topContributors,
  };
}

// ============ 次卡余量（S5） ============

/** 已售套餐行（用于次卡余量） */
export type SoldPackageRow = {
  id: string;
  /** ACTIVE / EXPIRED / USED_UP / CANCELLED */
  status: string;
  /** 套餐总次数（PackageType.items 的 quantity 之和） */
  totalTimes: number;
  /** 已核销次数 */
  redeemedTimes: number;
  /**
   * 剩余次数（按项目类型分列后汇总）。
   * 缺省时回退 `totalTimes − redeemedTimes`（旧口径，仅单类型次卡等价）。
   */
  remainingTimes?: number;
  /** 套餐售价（元） */
  price: number;
};

/**
 * 次卡余量：已售但还没用完的服务。
 *
 * 这是**负债**（已经收钱、服务待兑现），与储值余额同性质。
 * 剩余价值按各套餐售价折算（售价 ÷ 总次数 × 剩余次数）。
 */
export function computePackageBalance(rows: SoldPackageRow[]): {
  soldCount: number;
  activeCount: number;
  totalTimes: number;
  redeemedTimes: number;
  remainingTimes: number;
  redeemRate: number | null;
  remainingValue: number;
} {
  let totalTimes = 0;
  let redeemedTimes = 0;
  let remainingTimes = 0;
  let remainingValue = 0;
  let activeCount = 0;
  for (const r of rows) {
    totalTimes += r.totalTimes;
    redeemedTimes += r.redeemedTimes;
    // 剩余次数优先用「按项目类型分列」的汇总值（COMBO 套餐下与汇总口径不等）
    const remaining = Math.max(0, r.remainingTimes ?? (r.totalTimes - r.redeemedTimes));
    remainingTimes += remaining;
    if (r.status === "ACTIVE" && remaining > 0) {
      activeCount += 1;
      // 售价按次数折算剩余价值
      if (r.totalTimes > 0) remainingValue += (r.price / r.totalTimes) * remaining;
    }
  }
  return {
    soldCount: rows.length,
    activeCount,
    totalTimes,
    redeemedTimes,
    remainingTimes,
    redeemRate: totalTimes > 0 ? round4(redeemedTimes / totalTimes) : null,
    remainingValue: round2(remainingValue),
  };
}

// ============ 销量排行（净额口径） ============

/** 排行明细行（服务 / 商品） */
export type SalesRankSourceRow = {
  /** 服务 id / 商品 id */
  refId: string | null;
  quantity: number;
  refundedQuantity: number;
};

/**
 * 销量排行聚合（净额口径）。
 *
 * 有效销量 = 数量 − 已退数量。
 *
 * 历史实现用 SQL 的 `SUM(quantity)`，把退款掉的商品 / 服务仍算进销量：
 * 卖 10 件全退的商品，排行榜仍显示销量 10 并排第一 —— 与同页「营业额 / 收入构成」
 * 已按净额扣减的口径打架，也会让「滞销（本期没卖）」的判定失真。
 *
 * 有效销量为 0 的条目不进榜（与「本期零销量」不冲突）。
 */
export function aggregateSalesRank(rows: SalesRankSourceRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (!r.refId) continue;
    const net = Math.max(0, r.quantity - r.refundedQuantity);
    if (net === 0) continue;
    out.set(r.refId, (out.get(r.refId) ?? 0) + net);
  }
  return out;
}

// ============ 商品销售汇总（导出用） ============

export type GoodsExportSourceRow = {
  productId: string | null;
  name: string;
  barcode: string | null;
  quantity: number;
  refundedQuantity: number;
  /** 行级实付（已分摊整单优惠 / 券 / 抹零） */
  paidAmount: number;
  /** 行级已退金额 */
  refundedAmount: number;
  /** 进价快照（结算时冻结）；历史订单可能为 null */
  costPrice: number | null;
  /** 商品当前进价（快照缺失时兜底，与看板一致） */
  currentCostPrice: number | null;
};

export type GoodsExportRow = {
  name: string;
  barcode: string | null;
  /** 净销量（已扣退款数量） */
  quantity: number;
  /** 净销售额（元） */
  sales: number;
  /** 净成本（元） */
  cost: number;
  grossProfit: number;
};

/**
 * 商品销售汇总（导出用）—— 与看板「收入构成」「商品成本」**同口径**。
 *
 * 历史实现用折前 `subtotal` 且不扣退款，导出的数字与页面上看到的收入构成对不上，
 * 财务对账时两个数字打架。现在统一为：
 *   · 销售额 = 行级实付净额（`paidAmount` − `refundedAmount`），与收入构成同源
 *   · 净销量 = `quantity` − `refundedQuantity`
 *   · 成本   = 进价快照 × 净销量（快照缺失用当前进价，与看板一致）
 */
export function computeGoodsExport(rows: GoodsExportSourceRow[]): GoodsExportRow[] {
  const buckets = new Map<string, GoodsExportRow>();
  for (const r of rows) {
    if (!r.productId) continue;
    const netQty = Math.max(0, r.quantity - r.refundedQuantity);
    const netAmount = r.paidAmount - r.refundedAmount;
    const unit = r.costPrice ?? r.currentCostPrice;
    const b = buckets.get(r.productId) ?? {
      name: r.name,
      barcode: r.barcode,
      quantity: 0,
      sales: 0,
      cost: 0,
      grossProfit: 0,
    };
    b.quantity += netQty;
    b.sales += netAmount;
    if (netQty > 0 && unit !== null && unit !== undefined) b.cost += unit * netQty;
    buckets.set(r.productId, b);
  }
  return [...buckets.values()]
    .map((b) => ({
      ...b,
      sales: round2(b.sales),
      cost: round2(b.cost),
      grossProfit: round2(b.sales - b.cost),
    }))
    // 完全退净（净销量 0）的商品不进汇总，避免导出一堆 0 行
    .filter((b) => b.quantity > 0)
    .sort((a, b) => b.sales - a.sales);
}

// ============ 套餐次数（按项目类型分列） ============

export type PackageItemKind = "SERVICE" | "PRODUCT";

/**
 * 套餐核销的项目类型判定：只认 SERVICE / PRODUCT。
 * 其余值（含 null —— 旧数据的 orderItem 被删）视为「类型未知」，
 * 与结算校验（`usedForKind` 只匹配同 kind）的行为保持一致。
 */
export function redemptionKindOf(
  kind: string | null | undefined
): PackageItemKind | null {
  return kind === "SERVICE" || kind === "PRODUCT" ? kind : null;
}

/** 套餐构成 → 次数配额（只保留 SERVICE / PRODUCT，其余类型不参与核销计数） */
export function packageQuotas(
  items: { kind: string; quantity: number }[]
): PackageQuota[] {
  return items.flatMap((i) => {
    const kind = redemptionKindOf(i.kind);
    return kind ? [{ kind, quantity: i.quantity }] : [];
  });
}

/** 套餐内一个项目类型的次数配额（每张卡相同） */
export type PackageQuota = {
  kind: PackageItemKind;
  /** 该类型的总次数 */
  quantity: number;
};

/** 一次核销（带被核销的项目类型） */
export type PackageUsageRow = {
  /** 被核销的项目类型；null = 旧数据无法判定 */
  kind: PackageItemKind | null;
  quantity: number;
};

/** 一张已售套餐卡的输入 */
export type PackageUsageInput = {
  packageId: string;
  /** ACTIVE / EXPIRED / USED_UP / CANCELLED */
  status: string;
  /** 套餐售价（元） */
  price: number;
  /** 每张卡各项目类型的次数配额 */
  quotas: PackageQuota[];
  /** 该卡的核销记录 */
  usages: PackageUsageRow[];
};

/** 分类型的次数账 */
export type PackageKindUsage = {
  kind: PackageItemKind;
  /** 该类型的总次数 */
  totalQuantity: number;
  /** 已核销次数（仅统计同类型） */
  usedQuantity: number;
  /** 剩余次数 */
  remainingQuantity: number;
};

export type PackageUsage = {
  packageId: string;
  status: string;
  price: number;
  /** 汇总：各类型次数之和 */
  totalQuantity: number;
  /** 汇总：各类型已用之和 */
  usedQuantity: number;
  /** 汇总：各类型剩余之和 */
  remainingQuantity: number;
  /** 分类型明细（权威口径） */
  byKind: PackageKindUsage[];
  /** 是否还有可用次数（任一类型剩余 > 0） */
  hasRemaining: boolean;
};

/**
 * 按项目类型分列计算每张套餐卡的已用 / 剩余次数。
 *
 * 口径必须与结算时的核销限制一致（见 `src/lib/ledger.ts` 的 `usedForKind`）：
 * 已用次数**只统计同一项目类型**的核销记录。
 *
 * 历史实现用「总次数 − 总核销」的汇总口径，在 COMBO 套餐上会失真：
 * 服务 3 次已用满、洗护 2 次没用，汇总说「剩 2 次」，实际服务已 0 次 ——
 * 收银台核销服务会报「套餐次数不足」，而页面看着还有次数。
 *
 * `kind = null` 的核销记录（旧数据：orderItem 被删）不计入任何类型 ——
 * 这与结算校验的行为一致（`usedForKind` 只匹配同 kind），避免统计比校验更严。
 */
export function computePackageUsages(rows: PackageUsageInput[]): PackageUsage[] {
  return rows.map((r) => {
    const byKind: PackageKindUsage[] = r.quotas.map((q) => {
      const used = r.usages
        .filter((u) => u.kind === q.kind)
        .reduce((s, u) => s + u.quantity, 0);
      const total = Math.max(0, q.quantity);
      return {
        kind: q.kind,
        totalQuantity: total,
        usedQuantity: used,
        remainingQuantity: Math.max(0, total - used),
      };
    });
    const totalQuantity = byKind.reduce((s, x) => s + x.totalQuantity, 0);
    const usedQuantity = byKind.reduce((s, x) => s + x.usedQuantity, 0);
    const remainingQuantity = byKind.reduce((s, x) => s + x.remainingQuantity, 0);
    return {
      packageId: r.packageId,
      status: r.status,
      price: r.price,
      totalQuantity,
      usedQuantity,
      remainingQuantity,
      byKind,
      hasRemaining: remainingQuantity > 0,
    };
  });
}

export type PackageRedemptionRate = {
  /** 总可核销次数（各卡各项目类型次数之和） */
  totalTimes: number;
  /** 已核销次数 */
  redeemedTimes: number;
  /** 核销率（0-100，恒 ≤ 100） */
  rate: number;
};

/**
 * 套餐核销率。
 *
 * 分母是**总可核销次数**（每张卡各项目类型次数之和），不是套餐张数。
 * 历史实现用「张数」当分母、「核销次数」当分子 —— 次卡（1 张含 10 次）核销满
 * 会算出 1000% 的核销率，是明显的错误指标。
 */
export function computePackageRedemptionRate(usages: PackageUsage[]): PackageRedemptionRate {
  let totalTimes = 0;
  let redeemedTimes = 0;
  for (const u of usages) {
    totalTimes += u.totalQuantity;
    redeemedTimes += u.usedQuantity;
  }
  return {
    totalTimes,
    redeemedTimes,
    rate:
      totalTimes > 0
        ? Math.min(100, Math.round((redeemedTimes / totalTimes) * 100))
        : 0,
  };
}

// ============ 人效（S6） ============

/**
 * 人效指标。
 *
 * 口径：
 * - **人均营业额** = 营业额 ÷ 有成交员工数（只算有成交的，不算在岗未开单的）
 * - **人均订单数** = 有效订单数 ÷ 有成交员工数
 * - **提成占服务实收比** = 提成合计 ÷ **服务实收**（不是 ÷ 营业额）——
 *   提成只按服务条目计提，分母必须是服务实收，否则这个比率没有业务含义。
 */
export function computeStaffEfficiency(input: {
  staffCount: number;
  revenue: number;
  orderCount: number;
  serviceOrderCount: number;
  /** 服务实收（提成计提基数） */
  serviceRevenue: number;
  commission: number;
}): {
  staffCount: number;
  revenuePerStaff: number | null;
  ordersPerStaff: number | null;
  serviceOrdersPerStaff: number | null;
  commissionRatio: number | null;
} {
  const n = input.staffCount;
  return {
    staffCount: n,
    revenuePerStaff: n > 0 ? round2(input.revenue / n) : null,
    ordersPerStaff: n > 0 ? round2(input.orderCount / n) : null,
    serviceOrdersPerStaff: n > 0 ? round2(input.serviceOrderCount / n) : null,
    commissionRatio: round4(safeDiv(input.commission, input.serviceRevenue)),
  };
}

// ============ 运营健康（S7） ============

/** 商品库存行（用于滞销分析） */
export type ProductStockRow = {
  id: string;
  name: string;
  stock: number;
  /** 进价（元） */
  costPrice: number;
  /** 周期内销量（件） */
  soldQuantity: number;
};

/**
 * 运营健康：库存占压与滞销。
 *
 * 口径：
 * - **库存占压金额** = Σ 库存 × 进价（不是零售价 —— 占压的是进货成本）
 * - **滞销** = 有库存（stock > 0）但周期内**一件没卖**的商品
 *   （只算有销量的会漏掉"完全卖不动"的那批，而那才是真正占钱的）
 */
export function computeOpsHealth(
  rows: ProductStockRow[],
  topLimit = 8
): {
  stockValue: number;
  stockSkuCount: number;
  slowMovingCount: number;
  slowMovingValue: number;
  slowMoving: { id: string; name: string; stock: number; value: number }[];
} {
  let stockValue = 0;
  let stockSkuCount = 0;
  const slow: { id: string; name: string; stock: number; value: number }[] = [];
  for (const r of rows) {
    if (r.stock <= 0) continue;
    stockSkuCount += 1;
    const value = round2(r.stock * r.costPrice);
    stockValue += value;
    if (r.soldQuantity <= 0) {
      slow.push({ id: r.id, name: r.name, stock: r.stock, value });
    }
  }
  slow.sort((a, b) => b.value - a.value);
  const slowMovingValue = round2(slow.reduce((s, r) => s + r.value, 0));
  return {
    stockValue: round2(stockValue),
    stockSkuCount,
    slowMovingCount: slow.length,
    slowMovingValue,
    slowMoving: slow.slice(0, topLimit),
  };
}

// ============ 储值余额历史序列 ============

/** 一条储值流水（回溯余额用） */
export type StorageLogRow = {
  memberId: string;
  createdAt: Date;
  /** 变动后该会员的总余额（元） */
  balanceAfter: number;
  /** 本次赠送金变动（元，消耗为负） */
  giftDelta: number;
};

/**
 * 储值余额历史序列（回溯）。
 *
 * 原理：`BalanceLog.balanceAfter` 记录**变动后该会员的总余额**，
 * 因此「全店在某时点的储值总额」= 各会员在该时点前**最后一条**流水的 balanceAfter 之和。
 *
 * ⚠️ 赠送金**不能**用「各会员最后一条的 giftAfter」回溯 —— 数据库里没有这个字段，
 * 只有 `giftAmount`（本次变动量）。赠送金余额必须**按会员累加变动量**到该时点：
 * `Σ giftDelta (createdAt < at)`。余额用「最后一条」、赠送金用「累加」，两者口径不同。
 */
export function computeStorageBalanceSeries(
  logs: StorageLogRow[],
  points: { label: string; at: Date }[]
): { label: string; balance: number; gift: number }[] {
  // 按会员分组，组内按时间升序（便于二分查找时点之前的最后一条）
  const byMember = new Map<string, StorageLogRow[]>();
  for (const l of logs) {
    const arr = byMember.get(l.memberId);
    if (arr) arr.push(l);
    else byMember.set(l.memberId, [l]);
  }
  for (const arr of byMember.values()) {
    arr.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  return points.map((p) => {
    const at = p.at.getTime();
    let balance = 0;
    let gift = 0;
    for (const arr of byMember.values()) {
      // 余额：找该会员在时点之前的最后一条
      let lo = 0;
      let hi = arr.length - 1;
      let found: StorageLogRow | null = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const t = arr[mid].createdAt.getTime();
        if (t < at) {
          found = arr[mid];
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (found) balance += found.balanceAfter;
      // 赠送金：累加该会员在时点之前的所有变动量
      for (const l of arr) {
        if (l.createdAt.getTime() >= at) break;
        gift += l.giftDelta;
      }
    }
    return { label: p.label, balance: round2(balance), gift: round2(gift) };
  });
}
