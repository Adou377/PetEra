// 经营指标内核单元测试（零依赖，tsx 直跑）。
//
// 跑法：npx tsx scripts/dashboard-core.test.ts
//
// 覆盖范围：`docs/plans/经营看板重构设计方案.md` §4.3 指标字典的每一条口径，
// 重点验证 D1~D9 九处历史缺陷的修复效果，以及三条恒等式。
//
// 本文件只测纯函数（`@/lib/dashboard-core`），不碰数据库；
// 与真实 DB 的一致性由 scripts/dashboard-parity.e2e.ts 守护。

import {
  aggregateExpenses,
  aggregatePeriod,
  aggregateProfit,
  aggregateRevenue,
  aggregateSalesRank,
  buildBuckets,
  buildKpis,
  buildProfitTrend,
  buildRevenueTrend,
  buildTrendSeries,
  comparePeriod,
  buildProfitWaterfall,
  computeBreakEven,
  computeCashPosition,
  computeCustomerHealth,
  computeGoodsExport,
  computeOpsHealth,
  computePackageBalance,
  computePackageRedemptionRate,
  computePackageUsages,
  computeStaffEfficiency,
  computeStorageBalanceSeries,
  computeStoragePosition,
  computeUnitPrices,
  fixedExpense,
  packageQuotas,
  redemptionKindOf,
  serviceRatio,
  MOM_LABEL,
  previousRange,
  resolveRange,
  toAggItems,
  toAggOrders,
  trendGranularityFor,
  YOY_LABEL,
  yoyRange,
  type AggExpense,
  type AggItem,
  type AggOrder,
  type PeriodMetrics,
  type PeriodOrderRow,
} from "@/lib/dashboard-core";
import { expensesToCsv, profitReportToCsv } from "@/lib/export-csv";

// ============ 迷你断言框架 ============

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
  }
}

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}

function close(actual: number | null, expected: number | null, label = ""): void {
  if (actual === null || expected === null) {
    if (actual !== expected) {
      throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
    }
    return;
  }
  if (Math.abs(actual - expected) > 1e-6) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}

// ============ 测试夹具 ============

const D = (s: string): Date => new Date(`${s}T00:00:00`);

function order(over: Partial<PeriodOrderRow> = {}): PeriodOrderRow {
  return {
    id: over.id ?? "o1",
    actualAmount: 100,
    refundedAmount: 0,
    totalAmount: 100,
    balanceAmount: 0,
    createdAt: D("2026-12-10"),
    staffId: null,
    staffName: null,
    items: [],
    ...over,
  };
}

function item(over: Partial<PeriodOrderRow["items"][number]> = {}): PeriodOrderRow["items"][number] {
  return {
    id: over.id ?? "i1",
    kind: "SERVICE",
    name: "洗护",
    quantity: 1,
    refundedQuantity: 0,
    subtotal: 100,
    paidAmount: 100,
    refundedAmount: 0,
    costPrice: null,
    currentCostPrice: null,
    staffId: null,
    staffName: null,
    serviceCategory: null,
    commissionType: null,
    commissionRate: null,
    commissionFixed: null,
    serviceCommissionType: null,
    serviceCommissionRate: null,
    serviceCommissionFixed: null,
    ...over,
  };
}

function expense(category: string, amount: number, day = "2026-12-10"): AggExpense {
  return { category, amount, occurredAt: D(day) };
}

// ============ 1. 时间范围 ============

check("时间范围：本月 = 自然月（1 日 ~ 月末）", () => {
  const r = resolveRange({ preset: "thisMonth" });
  eq(r.range.label, "本月");
  eq(r.range.days, new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate());
  eq(r.start.getDate(), 1);
});

check("时间范围：上月 = 上一个自然月", () => {
  const r = resolveRange({ preset: "lastMonth" });
  eq(r.range.label, "上月");
  const now = new Date();
  eq(r.start.getMonth(), (now.getMonth() + 11) % 12);
});

check("时间范围：指定月份", () => {
  const r = resolveRange({ preset: "month", month: "2026-11" });
  eq(r.range.periodLabel, "2026年11月");
  eq(r.range.days, 30);
  eq(r.start.getMonth(), 10);
});

check("时间范围：自定义区间两端含", () => {
  const r = resolveRange({ preset: "custom", start: "2026-12-01", end: "2026-12-10" });
  eq(r.range.days, 10);
  eq(r.range.startLabel, "2026-12-01");
  eq(r.range.endLabel, "2026-12-10");
});

check("时间范围：自定义区间起止颠倒时报错", () => {
  let threw = false;
  try {
    resolveRange({ preset: "custom", start: "2026-12-10", end: "2026-12-01" });
  } catch {
    threw = true;
  }
  eq(threw, true, "应抛出错误");
});

check("环比区间：与紧邻的上一等长周期，长度一致", () => {
  const cur = resolveRange({ preset: "custom", start: "2026-12-01", end: "2026-12-10" });
  const prev = previousRange(cur);
  const curLen = cur.end.getTime() - cur.start.getTime();
  eq(prev.end.getTime(), cur.start.getTime(), "上一区间的终点 = 当前区间起点");
  eq(prev.end.getTime() - prev.start.getTime(), curLen, "长度一致");
  eq(prev.start.getMonth(), 10, "落在上个月");
});

check("同比区间：去年同期", () => {
  const cur = resolveRange({ preset: "custom", start: "2026-12-01", end: "2026-12-10" });
  const yoy = yoyRange(cur);
  eq(yoy.start.getFullYear(), 2025);
  eq(yoy.start.getMonth(), 11);
});

check("趋势粒度：月→按日 / 季→按周 / 年→按月", () => {
  eq(trendGranularityFor("thisMonth", 31), "day");
  eq(trendGranularityFor("thisQuarter", 92), "week");
  eq(trendGranularityFor("thisYear", 365), "month");
  eq(trendGranularityFor("custom", 10), "day");
  eq(trendGranularityFor("custom", 100), "week");
});

// ============ 2. 营业额口径（D7：部分退款必须扣减） ============

check("D7：部分退款的订单，营业额 = 实付 − 已退", () => {
  const rows = [
    order({ id: "a", actualAmount: 100, refundedAmount: 30, totalAmount: 100 }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  close(agg.revenue, 70, "净额营业额");
  close(agg.revenueGross, 100, "交易额（退款前）");
  close(agg.refunded, 30, "退款额");
});

check("D7：全额退款的订单整单排除（不计收入也不计单数）", () => {
  const rows = [
    order({ id: "a", actualAmount: 100, refundedAmount: 100, totalAmount: 100 }),
    order({ id: "b", actualAmount: 50, refundedAmount: 0, totalAmount: 50 }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  close(agg.revenue, 50, "营业额");
  eq(agg.orderCount, 1, "有效订单数");
});

check("成本按净数量：已退数量不计入商品成本（D9）", () => {
  const rows = [
    order({
      id: "a",
      actualAmount: 100,
      refundedAmount: 30,
      totalAmount: 100,
      items: [
        item({
          kind: "PRODUCT",
          quantity: 3,
          refundedQuantity: 1,
          paidAmount: 100,
          refundedAmount: 30,
          subtotal: 100,
          costPrice: 10,
        }),
      ],
    }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  close(agg.productCost, 20, "净数量 2 × 进价 10");
});

// ============ 3. 收入构成（D2：用行级实付归因） ============

check("D2：收入构成按行级实付净额归因，四项之和 ≡ 营业额", () => {
  const rows = [
    order({
      id: "a",
      actualAmount: 100,
      items: [
        item({ id: "i1", kind: "SERVICE", paidAmount: 60, subtotal: 80 }),
        item({ id: "i2", kind: "PRODUCT", paidAmount: 30, subtotal: 50 }),
        item({ id: "i3", kind: "BOARDING_FEE", paidAmount: 10, subtotal: 10 }),
      ],
    }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  const sum = agg.mix.reduce((s, m) => s + m.value, 0);
  close(sum, agg.revenue, "构成之和 = 营业额");
  close(agg.revenue, 100, "营业额");
  // 折前 subtotal 合计 140 ≠ 营业额 100 —— 证明构成没有用折前口径
  const gross = rows[0].items.reduce((s, i) => s + i.subtotal, 0);
  close(gross, 140, "折前小计合计");
  if (gross === sum) throw new Error("构成误用了折前 subtotal");
});

check("D2：套餐按购买时计收，核销行金额为 0 不重复计收", () => {
  const rows = [
    order({
      id: "a",
      actualAmount: 100,
      items: [
        item({ id: "i1", kind: "PACKAGE", paidAmount: 100 }),
        item({ id: "i2", kind: "PACKAGE_REDEMPTION", paidAmount: 0 }),
      ],
    }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  close(agg.revenue, 100, "营业额");
  const sum = agg.mix.reduce((s, m) => s + m.value, 0);
  close(sum, 100, "构成之和 = 营业额");
});

// ============ 4. 费用（D3：采购类不进利润表） ============

check("D3：采购类费用不计入利润表，单列排除额", () => {
  const agg = aggregateExpenses([
    expense("房租", 1000),
    expense("工资", 2000),
    expense("采购", 5000),
  ]);
  close(agg.total, 3000, "计入利润的费用");
  close(agg.excludedPurchase, 5000, "被排除的采购");
  close(agg.grossTotal, 8000, "全部费用");
  eq(agg.byCategory.length, 3, "分类数");
});

check("利润 = 营业额 − 商品成本 − 期间费用", () => {
  const rows = [
    order({
      id: "a",
      actualAmount: 100,
      items: [item({ kind: "PRODUCT", paidAmount: 100, subtotal: 100, costPrice: 40 })],
    }),
  ];
  const { revenue, expense: expenseAgg, profit } = aggregatePeriod(rows, [expense("房租", 20)]);
  close(revenue.revenue, 100, "营业额");
  close(revenue.productCost, 40, "商品成本");
  close(expenseAgg.total, 20, "费用");
  close(profit.profit, 40, "利润");
  close(profit.grossMargin, 0.6, "毛利率");
  close(profit.netMargin, 0.4, "净利率");
  close(profit.expenseRate, 0.2, "费用率");
});

// ============ 5. 客单价（D4：一名两义 → 拆两个） ============

check("D4：全口径客单价 = 营业额 ÷ 有效订单数", () => {
  const rows = [
    order({ id: "a", actualAmount: 100, items: [item({ id: "i1" })] }),
    order({ id: "b", actualAmount: 300, items: [] }),
  ];
  const agg = aggregateRevenue(toAggOrders(rows), toAggItems(rows));
  eq(agg.orderCount, 2, "有效订单数（含无服务订单）");
  eq(agg.serviceOrderCount, 1, "含服务条目的订单数");
  close(agg.avgOrderValue, 200, "全口径客单价 = 400 ÷ 2 单");
  close(agg.serviceAvgValue, 400, "服务单均实收 = 400 ÷ 1 服务单");
});

// ============ 6. 现金口径（§2.6） ============

check("现金口径：排除 BALANCE 与 DEPOSIT，计入充值与本期押金", () => {
  const cash = computeCashPosition({
    payments: [
      { method: "WECHAT", amount: 500 },
      { method: "CASH", amount: 100 },
      { method: "BALANCE", amount: 300 }, // 储值扣减：不是本期新钱
      { method: "DEPOSIT", amount: 200 }, // 押金抵充：现金在入住时已收
    ],
    recharge: 1000,
    balanceConsume: 300,
    depositCollected: 200,
    cashRefund: 0,
    cardRefund: 0,
  });
  close(cash.externalCash, 600, "外部现金 = 微信 500 + 现金 100");
  close(cash.cashIn, 600 + 1000 + 200, "现金收款净额");
});

check("现金口径：扣本期现金退款与退卡退款", () => {
  const cash = computeCashPosition({
    payments: [{ method: "WECHAT", amount: 500 }],
    recharge: 0,
    balanceConsume: 0,
    depositCollected: 0,
    cashRefund: 80,
    cardRefund: 20,
  });
  close(cash.externalCash, 420, "外部现金净额");
  close(cash.cashIn, 400, "现金收款净额");
});

check("现金恒等式：现金收款净额 = 外部现金 + 充值 + 押金 − 退卡", () => {
  const cash = computeCashPosition({
    payments: [{ method: "ALIPAY", amount: 1000 }],
    recharge: 500,
    balanceConsume: 200,
    depositCollected: 300,
    cashRefund: 0,
    cardRefund: 0,
  });
  close(cash.cashIn, cash.externalCash + cash.recharge + cash.depositCollected - cash.cardRefund);
});

// ============ 7. 储值台账 ============

check("储值台账：本金 / 赠送金拆分与余额环比", () => {
  const st = computeStoragePosition({
    openingBalance: 100000,
    closingBalance: 120000,
    principalBalance: 110000,
    giftBalance: 10000,
    recharge: 30000,
    rechargeGift: 2000,
    consume: 10000,
    refundBack: 0,
    cardRefund: 0,
    depositInHouse: 5000,
  });
  close(st.balance, 120000, "期末余额");
  close(st.principalBalance, 110000, "本金");
  close(st.giftBalance, 10000, "赠送金");
  close(st.giftRatio, 0.0833, "赠送金占比（保留 4 位小数）");
  close(st.balanceDeltaPct, 0.2, "余额环比");
  close(st.consumeRate, 0.1, "消耗率");
  close(st.unpaidLiability, 125000, "在收未结负债");
  close(st.scissors, 20000, "剪刀差");
});

check("储值台账：恒等式残差为 0（期末 = 期初 + 充值本金 + 充值赠送 − 消耗）", () => {
  const st = computeStoragePosition({
    openingBalance: 50000,
    closingBalance: 72000,
    principalBalance: 70000,
    giftBalance: 2000,
    recharge: 30000,
    rechargeGift: 2000,
    consume: 10000,
    refundBack: 0,
    cardRefund: 0,
    depositInHouse: 0,
  });
  close(st.ledgerResidual, 0, "台账残差");
  close(st.rechargeGift, 2000, "充值赠送金");
});

check("储值台账：期初为 0 时环比为 null（显示「—」而不是 0%）", () => {
  const st = computeStoragePosition({
    openingBalance: 0,
    closingBalance: 500,
    principalBalance: 500,
    giftBalance: 0,
    recharge: 500,
    rechargeGift: 0,
    consume: 0,
    refundBack: 0,
    cardRefund: 0,
    depositInHouse: 0,
  });
  if (st.balanceDeltaPct !== null) throw new Error("环比应为空");
});

// ============ 8. 趋势桶 ============

check("趋势桶：按日切分，标签 M/D（end 为不含的次日）", () => {
  const buckets = buildBuckets(D("2026-12-01"), D("2026-12-04"), "day");
  eq(buckets.length, 3);
  eq(buckets[0].label, "12/1");
  eq(buckets[2].label, "12/3");
});

check("趋势桶：按月切分，跨年标签带两位年份", () => {
  const buckets = buildBuckets(D("2025-11-15"), D("2026-02-10"), "month");
  eq(buckets.length, 4);
  eq(buckets[0].label, "25/11");
  eq(buckets[3].label, "26/2");
});

check("趋势桶：未跨年时标签为 M月", () => {
  const buckets = buildBuckets(D("2026-01-05"), D("2026-03-10"), "month");
  eq(buckets.length, 3);
  eq(buckets[0].label, "1月");
  eq(buckets[2].label, "3月");
});

check("趋势：营业额按净额入桶（部分退款扣减）", () => {
  const orders: AggOrder[] = [
    {
      createdAt: D("2026-12-02"),
      actualAmount: 100,
      refundedAmount: 40,
      totalAmount: 100,
      balanceAmount: 0,
      hasService: true,
    },
  ];
  const points = buildRevenueTrend(orders, D("2026-12-01"), D("2026-12-03"), "day");
  close(points[1].value, 60, "12/2 净额");
});

check("趋势：利润明细的营业额同样是净额", () => {
  const buckets = buildBuckets(D("2026-12-01"), D("2026-12-03"), "day");
  const orders: AggOrder[] = [
    {
      createdAt: D("2026-12-02"),
      actualAmount: 100,
      refundedAmount: 40,
      totalAmount: 100,
      balanceAmount: 0,
      hasService: true,
    },
  ];
  const items: AggItem[] = [
    {
      orderCreatedAt: D("2026-12-02"),
      kind: "PRODUCT",
      quantity: 2,
      refundedQuantity: 0,
      subtotal: 100,
      paidAmount: 100,
      refundedAmount: 0,
      costPrice: 10,
      currentCostPrice: null,
    },
  ];
  const points = buildProfitTrend(buckets, orders, items, [expense("房租", 5, "2026-12-02")]);
  close(points[1].revenue, 60, "营业额");
  close(points[1].productCost, 20, "商品成本");
  close(points[1].expense, 5, "费用");
  close(points[1].profit, 35, "利润");
});

// ============ 9. 口径一致性（看板与支出管理共用的唯一入口） ============

check("同源：同一批数据经 aggregatePeriod 与分步调用结果一致", () => {
  const rows = [
    order({
      id: "a",
      actualAmount: 100,
      items: [item({ kind: "PRODUCT", paidAmount: 100, subtotal: 100, costPrice: 25 })],
    }),
  ];
  const exps = [expense("房租", 10)];
  const oneShot = aggregatePeriod(rows, exps);
  const step = aggregateProfit(
    aggregateRevenue(toAggOrders(rows), toAggItems(rows)),
    aggregateExpenses(exps)
  );
  close(oneShot.profit.profit, step.profit, "利润一致");
  close(oneShot.profit.revenue, step.revenue, "营业额一致");
  close(oneShot.profit.grossMargin, step.grossMargin, "毛利率一致");
});

// ============ 10. M2：新周期预设 ============

check("周期预设：今日 = 当天 00:00 ~ 次日 00:00", () => {
  const r = resolveRange({ preset: "today" });
  eq(r.range.label, "今日");
  eq(r.range.days, 1);
  eq(r.range.startLabel, r.range.endLabel, "今日起止同一天");
  eq(r.end.getTime() - r.start.getTime(), 86400000, "跨度 1 天");
});

check("周期预设：昨日 = 前一天", () => {
  const today = resolveRange({ preset: "today" });
  const y = resolveRange({ preset: "yesterday" });
  eq(y.range.label, "昨日");
  eq(y.end.getTime(), today.start.getTime(), "昨日终点 = 今日起点");
});

check("周期预设：本周 = 自然周（周一 ~ 周日）", () => {
  const r = resolveRange({ preset: "thisWeek" });
  eq(r.range.label, "本周");
  eq(r.range.days, 7);
  eq(r.start.getDay(), 1, "周一开始");
});

check("周期预设：上周紧邻本周", () => {
  const w = resolveRange({ preset: "thisWeek" });
  const l = resolveRange({ preset: "lastWeek" });
  eq(l.end.getTime(), w.start.getTime(), "上周终点 = 本周起点");
});

check("周期预设：日 / 周的环比与同比可解析", () => {
  const cur = resolveRange({ preset: "thisWeek" });
  const prev = previousRange(cur);
  eq(prev.end.getTime(), cur.start.getTime());
  const yoy = yoyRange(cur);
  eq(yoy.start.getFullYear(), cur.start.getFullYear() - 1);
});

check("趋势粒度：今日 / 本周均按日", () => {
  eq(trendGranularityFor("today", 1), "day");
  eq(trendGranularityFor("thisWeek", 7), "day");
});

check("环比文案：按周期推导", () => {
  eq(MOM_LABEL.thisMonth, "上月");
  eq(MOM_LABEL.thisWeek, "上周");
  eq(MOM_LABEL.today, "昨日");
  eq(MOM_LABEL.custom, "上一周期");
  eq(YOY_LABEL, "去年同期");
});

// ============ 11. M2：对比与 KPI 组装 ============

check("对比：无可比数据时全为 null（界面显示「—」而不是 0%）", () => {
  const c = comparePeriod(100, null, "去年同期");
  eq(c.previous, null);
  eq(c.deltaAbs, null);
  eq(c.deltaPct, null);
  eq(c.deltaPp, null);
});

check("对比：比率型指标用百分点差（pp）", () => {
  const c = comparePeriod(0.682, 0.666, "上月", true);
  close(c.deltaPp!, 1.6, "毛利率 +1.6pp");
  eq(c.deltaPct, null, "比率型不给百分比变化率");
});

check("对比：上一期为 0 时百分比变化率不可算（但绝对差可算）", () => {
  const c = comparePeriod(50, 0, "上月");
  eq(c.deltaPct, null);
  close(c.deltaAbs!, 50, "绝对差");
});

function metrics(over: Partial<PeriodMetrics> = {}): PeriodMetrics {
  return {
    hasData: true,
    revenue: 128430,
    productCost: 40900,
    expense: 59680,
    expenseExcludedPurchase: 0,
    costEstimated: false,
    profit: 27850,
    grossMargin: 0.6815,
    netMargin: 0.2168,
    expenseRate: 0.4648,
    avgOrderValue: 311.7,
    serviceAvgValue: 248.8,
    orderCount: 412,
    serviceOrderCount: 320,
    cashIn: 122030,
    externalCash: 90430,
    recharge: 26800,
    depositCollected: 4800,
    cashRefund: 900,
    balanceConsume: 32300,
    mix: [{ label: "服务", value: 79627 }],
    ...over,
  };
}

check("KPI 组装：六张卡，营业额与现金收款成对出现", () => {
  const kpis = buildKpis({
    current: metrics(),
    mom: metrics({ revenue: 114270, cashIn: 113200, orderCount: 381 }),
    yoy: metrics({ revenue: 100000 }),
    momLabel: MOM_LABEL.thisMonth,
    yoyLabel: YOY_LABEL,
    sparks: {},
    drills: {},
  });
  eq(kpis.length, 6, "KPI 数量");
  const keys = kpis.map((k) => k.key);
  for (const k of ["revenue", "cashIn", "orders", "aov", "grossMargin", "profit"]) {
    if (!keys.includes(k)) throw new Error(`缺少 KPI：${k}`);
  }
});

check("KPI 组装：现金收款标记为「非越大越好」（涨跌不着色）", () => {
  const kpis = buildKpis({
    current: metrics(),
    mom: metrics(),
    yoy: null,
    momLabel: "上月",
    yoyLabel: YOY_LABEL,
    sparks: {},
    drills: {},
  });
  const cash = kpis.find((k) => k.key === "cashIn")!;
  const revenue = kpis.find((k) => k.key === "revenue")!;
  eq(cash.higherIsBetter, false, "现金收款不高优");
  eq(revenue.higherIsBetter, true, "营业额高优");
});

check("KPI 组装：同比无可比数据时 mom / yoy 语义正确", () => {
  const kpis = buildKpis({
    current: metrics(),
    mom: metrics(),
    yoy: metrics(),
    momLabel: "上月",
    yoyLabel: YOY_LABEL,
    sparks: {},
    drills: {},
  });
  const rev = kpis.find((k) => k.key === "revenue")!;
  close(rev.mom.previous!, 128430, "环比上一期值");
  eq(rev.yoy.previousLabel, YOY_LABEL, "同比文案");
});

// ============ 12. M2：趋势序列 ============

check("趋势序列：五条同源派生，口径一致", () => {
  const rows = [
    order({
      id: "a",
      createdAt: D("2026-12-01"),
      actualAmount: 100,
      items: [item({ kind: "PRODUCT", paidAmount: 100, subtotal: 100, costPrice: 40 })],
    }),
    order({
      id: "b",
      actualAmount: 200,
      createdAt: D("2026-12-02"),
      items: [item({ id: "i2", kind: "SERVICE", paidAmount: 200, subtotal: 200 })],
    }),
  ];
  const exps = [expense("房租", 10, "2026-12-01"), expense("采购", 999, "2026-12-01")];
  const t = buildTrendSeries(rows, exps, D("2026-12-01"), D("2026-12-03"), "day");
  eq(t.revenue.length, 2, "两个桶");
  close(t.revenue[0].value, 100, "12/1 营业额");
  close(t.gross[0].value, 60, "12/1 毛利（100 − 40）");
  close(t.grossMargin[0].value, 0.6, "12/1 毛利率（60 ÷ 100）");
  eq(t.orders[0].value, 1, "12/1 单量");
  close(t.aov[0].value, 100, "12/1 客单价");
  close(t.profit[0].value, 50, "12/1 净利（100 − 40 − 10）");
  close(t.revenue[1].value, 200, "12/2 营业额");
  close(t.profit[1].value, 200, "12/2 净利（该日无成本、费用落在 12/1）");
  eq(t.cash.length, 0, "未传现金输入时不产出现金序列");
});

check("趋势序列：毛利率是比率不是毛利额", () => {
  // 毛利率序列若错用毛利额，KPI 卡上的迷你趋势就会与卡面数值对不上
  const rows = [order({ id: "a", createdAt: D("2026-12-01"), actualAmount: 100 })];
  const t = buildTrendSeries(rows, [], D("2026-12-01"), D("2026-12-02"), "day");
  close(t.grossMargin[0].value, 1, "无成本时毛利率 = 1");
  const t2 = buildTrendSeries(rows, [], D("2026-12-01"), D("2026-12-02"), "day", {
    payments: [{ method: "WECHAT", amount: 80, at: D("2026-12-01").getTime() }],
    recharges: [],
    deposits: [],
    refunds: [],
    cardRefunds: [],
  });
  close(t2.cash[0].value, 80, "现金序列 = 外部现金");
});

check("趋势序列：现金口径与现金收款卡片同源（排除 BALANCE / DEPOSIT）", () => {
  const t = buildTrendSeries([], [], D("2026-12-01"), D("2026-12-02"), "day", {
    payments: [
      { method: "WECHAT", amount: 100, at: D("2026-12-01").getTime() },
      { method: "BALANCE", amount: 50, at: D("2026-12-01").getTime() },
      { method: "DEPOSIT", amount: 30, at: D("2026-12-01").getTime() },
    ],
    recharges: [{ amount: 20, at: D("2026-12-01").getTime() }],
    deposits: [{ amount: 10, at: D("2026-12-01").getTime() }],
    refunds: [],
    cardRefunds: [],
  });
  // 100（外部现金）+ 20（充值）+ 10（押金）= 130；BALANCE 与 DEPOSIT 不计
  close(t.cash[0].value, 130, "桶内现金收款");
});

check("趋势序列：采购类费用不进桶", () => {
  const rows = [order({ id: "a", createdAt: D("2026-12-01"), actualAmount: 100 })];
  const t = buildTrendSeries(rows, [expense("采购", 500)], D("2026-12-01"), D("2026-12-02"), "day");
  close(t.profit[0].value, 100, "净利不受采购类影响");
});

// ============ 13. M3：收入结构与成本归因 ============

check("服务化率 =（服务 + 寄养 + 套餐）÷ 营业额", () => {
  const mix = [
    { label: "服务", value: 79627 },
    { label: "商品", value: 35960 },
    { label: "寄养", value: 8990 },
    { label: "套餐", value: 3853 },
  ];
  close(serviceRatio(mix, 128430), 0.72, "服务化率");
});

check("服务化率：营业额为 0 时返回 0（不返回 NaN）", () => {
  close(serviceRatio([], 0), 0, "空营业额");
});

check("分项均价：按分组聚合金额与数量，均价 = 金额 ÷ 数量", () => {
  const r = computeUnitPrices([
    { group: "洗护", groupKind: "SERVICE", amount: 500, quantity: 2 },
    { group: "洗护", groupKind: "SERVICE", amount: 300, quantity: 1 },
    { group: "用品零售", groupKind: "PRODUCT", amount: 800, quantity: 4 },
  ]);
  eq(r.length, 2, "两个分组");
  const wash = r.find((x) => x.name === "洗护")!;
  close(wash.amount, 800, "洗护金额合计");
  eq(wash.quantity, 3, "洗护数量合计");
  close(wash.avg, 266.67, "洗护均价（金额 ÷ 数量，保留两位）");
  eq(wash.unit, "项", "数量单位");
  const retail = r.find((x) => x.name === "用品零售")!;
  eq(retail.unit, "件", "商品单位");
});

check("分项均价：按金额降序返回，数量为 0 的分组不出现", () => {
  const r = computeUnitPrices([
    { group: "甲", groupKind: "SERVICE", amount: 100, quantity: 1 },
    { group: "乙", groupKind: "SERVICE", amount: 900, quantity: 3 },
    { group: "丙", groupKind: "SERVICE", amount: 0, quantity: 0 },
  ]);
  eq(r.length, 2, "跳过零数量分组");
  eq(r[0].name, "乙", "金额高的在前");
});

check("固定费用：房租 + 工资 + 水电（保守刚性口径）", () => {
  const agg = aggregateExpenses([
    expense("房租", 22000),
    expense("工资", 24000),
    expense("水电", 4800),
    expense("其他", 8880),
  ]);
  close(fixedExpense(agg), 50800, "固定费用");
});

check("保本线 = 固定费用 ÷ 毛利率；安全垫 = 营业额 ÷ 保本线", () => {
  const r = computeBreakEven({ revenue: 128430, grossMargin: 0.6815, fixedCost: 50800 });
  close(r.breakEvenRevenue!, 74541.45, "保本线（保留两位）");
  close(r.safetyRatio!, 1.72, "安全垫（保留两位）");
});

check("保本线：毛利率 ≤ 0 时返回 null（不返回 Infinity）", () => {
  const r = computeBreakEven({ revenue: 128430, grossMargin: 0, fixedCost: 50800 });
  eq(r.breakEvenRevenue, null);
  eq(r.safetyRatio, null);
});

check("利润瀑布：五步且类型正确（流入 / 流出 / 小计）", () => {
  const steps = buildProfitWaterfall({ revenue: 128430, productCost: 40900, expense: 59680 });
  eq(steps.length, 5);
  eq(steps[0].key, "revenue");
  eq(steps[0].type, "in");
  eq(steps[1].type, "out");
  close(steps[2].value, 87530, "毛利");
  eq(steps[2].type, "total");
  eq(steps[3].type, "out");
  close(steps[4].value, 27850, "净利");
});

check("利润瀑布：亏损时净利为负", () => {
  const steps = buildProfitWaterfall({ revenue: 1000, productCost: 800, expense: 5000 });
  close(steps[4].value, -4800, "净利");
});

// ============ 14. M4：客户健康 / 次卡余量 / 人效 / 运营 / 储值序列 ============

/** 客户成交行夹具 */
function cust(
  memberId: string | null,
  day: string,
  netAmount = 100
): {
  memberId: string | null;
  createdAt: Date;
  netAmount: number;
} {
  return { memberId, createdAt: D(day), netAmount };
}

const MEMBER_INFO = new Map([
  ["m1", { name: "张三", phone: "13800000001" }],
  ["m2", { name: "李四", phone: "13800000002" }],
  ["m3", { name: "王五", phone: "13800000003" }],
]);

check("客户健康：新客 / 老客 / 复购三者口径互不混淆", () => {
  // 本期（12 月）：m1（历史买过 → 老客）、m2（本期首次 → 新客）、m3（90 天内买过 → 复购）
  // 窗口边界：periodStart 2026-12-01 往前 90 天 = 2026-09-02
  const current = [cust("m1", "2026-12-05"), cust("m2", "2026-12-06"), cust("m3", "2026-12-07")];
  const history = [
    ...current,
    cust("m1", "2026-08-01"), // 老客但早于回溯窗口 → 只算老客，不算复购
    cust("m3", "2026-11-20"), // 90 天内 → 算复购
  ];
  const r = computeCustomerHealth({
    current,
    history,
    periodStart: D("2026-12-01"),
    repeatWindowDays: 90,
    memberInfo: MEMBER_INFO,
  });
  eq(r.customerCount, 3, "本期成交会员数");
  eq(r.newCustomerCount, 1, "新客数（m2 首单在本期）");
  eq(r.returningCount, 2, "老客数（m1 + m3）");
  close(r.returningRate, 0.6667, "老客占比（保留 4 位）");
  eq(r.repeatCount, 1, "复购数（m3 在 90 天窗口内买过）");
  close(r.repeatRate, 0.3333, "复购率（保留 4 位）");
});

check("客户健康：散客（memberId 为 null）不计入会员数", () => {
  const current = [cust(null, "2026-12-05", 50), cust("m1", "2026-12-06")];
  const r = computeCustomerHealth({
    current,
    history: current,
    periodStart: D("2026-12-01"),
    repeatWindowDays: 90,
    memberInfo: MEMBER_INFO,
  });
  eq(r.customerCount, 1, "只算会员");
});

check("客户健康：贡献榜按净实收降序，且带姓名", () => {
  const current = [
    cust("m1", "2026-12-05", 100),
    cust("m2", "2026-12-06", 800),
    cust("m3", "2026-12-07", 300),
  ];
  const r = computeCustomerHealth({
    current,
    history: current,
    periodStart: D("2026-12-01"),
    repeatWindowDays: 90,
    memberInfo: MEMBER_INFO,
  });
  eq(r.topContributors.length, 3, "贡献榜条数");
  eq(r.topContributors[0].memberId, "m2", "金额最高的排第一");
  close(r.topContributors[0].revenue, 800, "贡献额");
  eq(r.topContributors[0].name, "李四", "带会员姓名");
});

check("次卡余量：剩余次数 = 总次数 − 已核销，剩余价值按售价折算", () => {
  const r = computePackageBalance([
    { id: "p1", status: "ACTIVE", totalTimes: 10, redeemedTimes: 4, price: 1000 },
    { id: "p2", status: "ACTIVE", totalTimes: 5, redeemedTimes: 1, price: 500 },
    { id: "p3", status: "USED_UP", totalTimes: 8, redeemedTimes: 8, price: 800 },
  ]);
  eq(r.soldCount, 3, "已售套餐数");
  eq(r.activeCount, 2, "有效套餐数（未用完的）");
  eq(r.totalTimes, 23, "总次数");
  eq(r.redeemedTimes, 13, "已核销次数");
  eq(r.remainingTimes, 10, "剩余次数");
  close(r.redeemRate, 0.5652, "核销率（保留 4 位）");
  // p1: 1000/10 × 6 = 600；p2: 500/5 × 4 = 400；p3 已用完不计
  close(r.remainingValue, 1000, "剩余服务价值");
});

check("次卡余量：无已售套餐时不报错，核销率为 null", () => {
  const r = computePackageBalance([]);
  eq(r.soldCount, 0);
  eq(r.remainingTimes, 0);
  eq(r.redeemRate, null, "无套餐时核销率为 null");
});

check("人效：人均营业额 / 人均订单 / 提成占服务实收", () => {
  const r = computeStaffEfficiency({
    staffCount: 4,
    revenue: 128430,
    orderCount: 412,
    serviceOrderCount: 320,
    serviceRevenue: 79627,
    commission: 6700,
  });
  close(r.revenuePerStaff!, 32107.5, "人均营业额");
  close(r.ordersPerStaff!, 103, "人均订单");
  close(r.serviceOrdersPerStaff!, 80, "人均服务单");
  // 分母是服务实收（不是营业额）
  close(r.commissionRatio!, 0.0841, "提成占服务实收比（保留 4 位）");
});

check("人效：无成交员工时人均值为 null（不返回 0）", () => {
  const r = computeStaffEfficiency({
    staffCount: 0,
    revenue: 1000,
    orderCount: 10,
    serviceOrderCount: 8,
    serviceRevenue: 800,
    commission: 80,
  });
  eq(r.revenuePerStaff, null, "人均营业额");
  eq(r.ordersPerStaff, null, "人均订单");
});

check("运营健康：滞销 = 有库存但本期零销量，占压金额按进价算", () => {
  const r = computeOpsHealth([
    { id: "a", name: "狗粮", stock: 10, costPrice: 60, soldQuantity: 0 },
    { id: "b", name: "猫砂", stock: 5, costPrice: 30, soldQuantity: 4 },
    { id: "c", name: "零食", stock: 0, costPrice: 20, soldQuantity: 0 },
  ]);
  eq(r.stockSkuCount, 2, "有库存的 SKU 数");
  close(r.stockValue, 600 + 150, "库存占压金额");
  eq(r.slowMovingCount, 1, "滞销商品数");
  close(r.slowMovingValue, 600, "滞销占压金额");
  eq(r.slowMoving[0].name, "狗粮", "滞销明细");
});

check("运营健康：滞销按占压金额降序", () => {
  const r = computeOpsHealth([
    { id: "a", name: "便宜滞销", stock: 1, costPrice: 10, soldQuantity: 0 },
    { id: "b", name: "贵滞销", stock: 20, costPrice: 100, soldQuantity: 0 },
  ]);
  eq(r.slowMoving[0].name, "贵滞销", "占压最多的排第一");
});

check("储值余额序列：按会员逐时点回溯余额，赠送金按变动量累加", () => {
  const logs = [
    // m1: 11 月充 1000 送 200 → 余额 1200，赠送 200
    { memberId: "m1", createdAt: D("2026-11-05"), balanceAfter: 1200, giftDelta: 200 },
    // m2: 12 月充 500 → 余额 500
    { memberId: "m2", createdAt: D("2026-12-05"), balanceAfter: 500, giftDelta: 0 },
    // m1: 12 月消耗 300（扣赠送 200 + 本金 100）→ 余额 900，赠送变动 −200
    { memberId: "m1", createdAt: D("2026-12-10"), balanceAfter: 900, giftDelta: -200 },
  ];
  const s = computeStorageBalanceSeries(logs, [
    { label: "2026/11", at: D("2026-12-01") },
    { label: "2026/12", at: D("2027-01-01") },
  ]);
  // 11 月末：m1 = 1200，m2 无流水 = 0 → 1200
  close(s[0].balance, 1200, "11 月末总余额");
  close(s[0].gift, 200, "11 月末赠送金");
  // 12 月末：m1 = 900，m2 = 500 → 1400
  close(s[1].balance, 1400, "12 月末总余额");
  // 赠送金按变动量累加：200（充）+ 0 − 200（消耗）= 0
  close(s[1].gift, 0, "12 月末赠送金");
});

check("储值余额序列：无流水的会员在该时点余额为 0", () => {
  const s = computeStorageBalanceSeries(
    [{ memberId: "m1", createdAt: D("2026-12-10"), balanceAfter: 500, giftDelta: 0 }],
    [
      { label: "早", at: D("2026-12-01") },
      { label: "晚", at: D("2026-12-31") },
    ]
  );
  close(s[0].balance, 0, "时点之前的流水不计入");
  close(s[1].balance, 500, "时点之后的流水计入");
});

// ============ 15. M5：导出（CSV 与页面同源同数） ============

check("M5 支出流水导出：末尾合计行 ≡ 明细之和，且带 BOM", () => {
  const csv = expensesToCsv([
    {
      occurredAt: "2026-12-01T00:00:00.000Z",
      category: "房租",
      amount: 22000,
      remark: "12月房租",
      staffName: null,
      countsInProfit: true,
    },
    {
      occurredAt: "2026-12-05T00:00:00.000Z",
      category: "采购",
      amount: 8600,
      remark: null,
      staffName: null,
      countsInProfit: false,
    },
  ]);
  if (!csv.startsWith("\ufeff")) throw new Error("缺少 BOM（Excel 中文会乱码）");
  const lines = csv.replace("\ufeff", "").split("\r\n");
  eq(lines.length, 4, "表头 + 2 条明细 + 合计行");
  eq(lines[0], "日期,类别,金额(元),备注,经办人,计入利润", "表头");
  if (!lines[1].includes("22000.00")) throw new Error("明细金额格式错误");
  if (!lines[2].includes("否")) throw new Error("采购应标记为不计入利润");
  // 合计行 = 明细之和
  if (!lines[3].includes("30600.00")) throw new Error("合计行金额错误");
});

check("M5 支出流水导出：含逗号 / 引号 / 换行的备注被正确转义", () => {
  const csv = expensesToCsv([
    {
      occurredAt: "2026-12-01T00:00:00.000Z",
      category: "其他",
      amount: 100,
      remark: '含"引号",逗号\n和换行',
      staffName: null,
      countsInProfit: true,
    },
  ]);
  const body = csv.replace("\ufeff", "");
  if (!body.includes('""引号""')) throw new Error("双引号未转义");
  if (!body.includes('"含""引号"",逗号\n和换行"')) throw new Error("分隔符未转义");
});

check("M5 利润表导出：比率列按百分比输出，null 输出空", () => {
  const csv = profitReportToCsv([
    { label: "营业额", amount: 128430, ratio: 1 },
    { label: "商品成本", amount: 40900, ratio: 40900 / 128430 },
    { label: "有效订单数", amount: 412, ratio: null },
  ]);
  const lines = csv.replace("\ufeff", "").split("\r\n");
  eq(lines[0], "项目,金额(元),占营业额", "表头");
  if (!lines[1].includes("100.0%")) throw new Error("营业额占比错误");
  if (!lines[2].includes("31.8%")) throw new Error("成本占比错误");
  if (!lines[3].endsWith(",")) throw new Error("null 比率应输出空");
});

// ============ 口径收敛：销量排行 / 商品导出 / 套餐次数（P1-1 / P1-2 / P1-3 / P1-4） ============

check("P1-1 销量排行：有效销量 = 数量 − 已退数量", () => {
  const net = aggregateSalesRank([
    { refId: "s1", quantity: 10, refundedQuantity: 0 },
    { refId: "s1", quantity: 5, refundedQuantity: 2 },
  ]);
  eq(net.get("s1"), 13, "s1 有效销量");
});

check("P1-1 销量排行：全退的条目不进榜", () => {
  const net = aggregateSalesRank([
    { refId: "s1", quantity: 10, refundedQuantity: 10 },
    { refId: "s2", quantity: 3, refundedQuantity: 0 },
  ]);
  eq(net.has("s1"), false, "s1 应被剔除");
  eq(net.get("s2"), 3, "s2 有效销量");
});

check("P1-1 销量排行：缺失 refId 的行被忽略", () => {
  const net = aggregateSalesRank([
    { refId: null, quantity: 5, refundedQuantity: 0 },
  ]);
  eq(net.size, 0, "条目数");
});

check("P1-2 商品导出：销售额 = 行级实付净额（非折前小计）", () => {
  const rows = computeGoodsExport([
    {
      productId: "p1",
      name: "狗粮",
      barcode: "6901",
      quantity: 2,
      refundedQuantity: 0,
      paidAmount: 60, // 行级实付（已分摊折扣 / 券 / 抹零）
      refundedAmount: 0,
      costPrice: 20,
      currentCostPrice: 20,
    },
  ]);
  eq(rows.length, 1, "行数");
  eq(rows[0]!.sales, 60, "销售额");
  eq(rows[0]!.quantity, 2, "净销量");
  eq(rows[0]!.cost, 40, "净成本");
  eq(rows[0]!.grossProfit, 20, "毛利");
});

check("P1-2 商品导出：退款同时扣销售额与销量", () => {
  const rows = computeGoodsExport([
    {
      productId: "p1",
      name: "狗粮",
      barcode: null,
      quantity: 4,
      refundedQuantity: 1,
      paidAmount: 120,
      refundedAmount: 30,
      costPrice: 20,
      currentCostPrice: 20,
    },
  ]);
  eq(rows[0]!.sales, 90, "净额销售额");
  eq(rows[0]!.quantity, 3, "净销量");
  eq(rows[0]!.cost, 60, "净成本按净数量");
  eq(rows[0]!.grossProfit, 30, "毛利");
});

check("P1-2 商品导出：进价快照缺失时回退当前进价", () => {
  const rows = computeGoodsExport([
    {
      productId: "p1",
      name: "狗粮",
      barcode: null,
      quantity: 2,
      refundedQuantity: 0,
      paidAmount: 50,
      refundedAmount: 0,
      costPrice: null,
      currentCostPrice: 18,
    },
  ]);
  eq(rows[0]!.cost, 36, "回退成本");
});

check("P1-2 商品导出：全退净的商品不进汇总", () => {
  const rows = computeGoodsExport([
    {
      productId: "p1",
      name: "狗粮",
      barcode: null,
      quantity: 4,
      refundedQuantity: 4,
      paidAmount: 100,
      refundedAmount: 100,
      costPrice: 20,
      currentCostPrice: 20,
    },
  ]);
  eq(rows.length, 0, "行数");
});

check("P1-4 套餐次数：按项目类型分列，汇总不掩盖某类型已用满", () => {
  const usages = computePackageUsages([
    {
      packageId: "pk1",
      status: "ACTIVE",
      price: 500,
      quotas: [
        { kind: "SERVICE", quantity: 3 },
        { kind: "PRODUCT", quantity: 2 },
      ],
      usages: [
        { kind: "SERVICE", quantity: 3 },
        { kind: "PRODUCT", quantity: 1 },
      ],
    },
  ]);
  const u = usages[0]!;
  eq(u.byKind.length, 2, "类型数");
  eq(u.byKind[0]!.usedQuantity, 3, "服务已用");
  eq(u.byKind[0]!.remainingQuantity, 0, "服务剩余");
  eq(u.byKind[1]!.usedQuantity, 1, "商品已用");
  eq(u.byKind[1]!.remainingQuantity, 1, "商品剩余");
  eq(u.totalQuantity, 5, "汇总总数");
  eq(u.usedQuantity, 4, "汇总已用");
  eq(u.remainingQuantity, 1, "汇总剩余（服务 0 + 商品 1）");
});

check("P1-4 套餐次数：已用满的类型不被其它类型的核销抵扣", () => {
  const usages = computePackageUsages([
    {
      packageId: "pk1",
      status: "ACTIVE",
      price: 500,
      quotas: [
        { kind: "SERVICE", quantity: 3 },
        { kind: "PRODUCT", quantity: 2 },
      ],
      // 只核销了商品 2 次，服务一次没用
      usages: [
        { kind: "PRODUCT", quantity: 2 },
      ],
    },
  ]);
  const u = usages[0]!;
  eq(u.byKind[0]!.usedQuantity, 0, "服务已用（不被商品核销抵扣）");
  eq(u.byKind[0]!.remainingQuantity, 3, "服务剩余");
  eq(u.byKind[1]!.remainingQuantity, 0, "商品剩余");
});

check("P1-4 套餐次数：类型未知的旧核销记录不占用任何类型额度", () => {
  const usages = computePackageUsages([
    {
      packageId: "pk1",
      status: "ACTIVE",
      price: 500,
      quotas: [{ kind: "SERVICE", quantity: 10 }],
      usages: [{ kind: null, quantity: 1 }],
    },
  ]);
  eq(usages[0]!.byKind[0]!.usedQuantity, 0, "服务已用");
  eq(usages[0]!.byKind[0]!.remainingQuantity, 10, "服务剩余");
});

check("P1-3 套餐核销率：分母是可核销次数，恒 ≤ 100%", () => {
  // 次卡：1 张含 10 次，核销满 10 次 → 旧口径会算出 1000%
  const usages = computePackageUsages([
    {
      packageId: "pk1",
      status: "USED_UP",
      price: 500,
      quotas: [{ kind: "SERVICE", quantity: 10 }],
      usages: [{ kind: "SERVICE", quantity: 10 }],
    },
  ]);
  const rate = computePackageRedemptionRate(usages);
  eq(rate.totalTimes, 10, "总可核销次数");
  eq(rate.redeemedTimes, 10, "已核销次数");
  eq(rate.rate, 100, "核销率");
});

check("P1-3 套餐核销率：多张卡按次数总量算分母", () => {
  const usages = computePackageUsages([
    {
      packageId: "pk1",
      status: "ACTIVE",
      price: 500,
      quotas: [{ kind: "SERVICE", quantity: 10 }],
      usages: [{ kind: "SERVICE", quantity: 3 }],
    },
    {
      packageId: "pk2",
      status: "ACTIVE",
      price: 500,
      quotas: [{ kind: "SERVICE", quantity: 10 }],
      usages: [],
    },
  ]);
  const rate = computePackageRedemptionRate(usages);
  eq(rate.totalTimes, 20, "总可核销次数");
  eq(rate.redeemedTimes, 3, "已核销次数");
  eq(rate.rate, 15, "核销率");
});

check("P1-3 套餐核销率：零次数不产生 NaN", () => {
  const rate = computePackageRedemptionRate([]);
  eq(rate.totalTimes, 0, "总次数");
  eq(rate.rate, 0, "核销率");
});

check("套餐类型判定：只认 SERVICE / PRODUCT", () => {
  eq(redemptionKindOf("SERVICE"), "SERVICE", "SERVICE");
  eq(redemptionKindOf("PRODUCT"), "PRODUCT", "PRODUCT");
  eq(redemptionKindOf("PACKAGE"), null, "PACKAGE 不参与");
  eq(redemptionKindOf(null), null, "null");
  eq(redemptionKindOf(undefined), null, "undefined");
});

check("套餐次数配额：非服务 / 商品的构成项不参与计数", () => {
  const quotas = packageQuotas([
    { kind: "SERVICE", quantity: 3 },
    { kind: "PACKAGE", quantity: 1 },
  ]);
  eq(quotas.length, 1, "配额数");
  eq(quotas[0]!.kind, "SERVICE", "类型");
});

check("次卡余量：剩余次数优先用按类型分列的汇总值", () => {
  const out = computePackageBalance([
    {
      id: "pk1",
      status: "ACTIVE",
      totalTimes: 5,
      redeemedTimes: 4,
      remainingTimes: 1, // 服务 0 + 商品 1
      price: 500,
    },
  ]);
  eq(out.remainingTimes, 1, "剩余次数");
  eq(out.activeCount, 1, "有剩余的张数");
});

check("次卡余量：缺省 remainingTimes 时回退旧口径", () => {
  const out = computePackageBalance([
    { id: "pk1", status: "ACTIVE", totalTimes: 10, redeemedTimes: 3, price: 500 },
  ]);
  eq(out.remainingTimes, 7, "剩余次数");
});

// ============ 输出 ============

console.log(`\n经营指标内核单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
