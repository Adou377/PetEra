// 财务模块契约（P1-C）：**支出管理** —— 费用录入 + 费用台账 + 导出
//
// 口径唯一事实源：`src/lib/dashboard-core.ts`。本页与经营看板共用同一套计算，
// 两者同区间的数值必须**逐项相等**（由 scripts/dashboard-parity.e2e.ts 守护）。
//
// ⚠️ **职责边界（2026-12-22 整改）**：本页是「写」侧 —— 录入支出、维护台账、导出。
// 经营结果（营业额 / 成本 / 利润 / 毛利率 / 客单价）**只在经营看板呈现**，
// 本页不再重复展示利润报表，只在用户主动导出时按需取数。
import type {
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
  DashboardProfit,
  TrendGranularity,
} from "@/lib/contract/dashboard";

// 财务页统计范围与经营看板共用同一套自然周期语义（本月/上月/本季度/本年/指定月份/自定义）
export type FinanceRangeInput = DashboardRangeInput;
export type FinanceRange = DashboardRange;
export type FinanceRangePreset = DashboardRangePreset;

// 费用记录视图
export type ExpenseView = {
  id: string;
  category: string;
  amount: number; // 元
  occurredAt: string;
  remark: string | null;
  staffName: string | null;
  createdAt: string;
  /**
   * 是否计入利润。
   * 「采购」为 false —— 商品进货走库存入库，此处只是现金流出记录，
   * 商品成本已按进价快照扣过一次，再计入费用会重复扣减利润。
   */
  countsInProfit: boolean;
};

export type AddExpenseInput = {
  category: string;
  amount: number; // 元，两位小数
  occurredAt?: string; // ISO 日期，默认今天
  remark?: string;
};

export type AddExpenseResult = { error?: string; id?: string };

/**
 * 费用列表筛选。
 *
 * 2026-12-22 起统一用**自然周期**（与经营看板同一套语义），
 * 不再另起一套「今日 / 本周 / 本月 / 全部」——两套口径并存会导致
 * 「看板显示本月费用 X，支出管理页显示 Y」这种对不上的情况。
 */
export type ExpenseRange = FinanceRangePreset;

export type ListExpensesInput = {
  /** 自然周期（与看板一致）；不传时默认本月 */
  range?: FinanceRangeInput;
  skip?: number;
  take?: number;
};

export type ExpenseListResult = {
  /** 解析后的自然周期范围（标签 / 起止日期 / 天数）—— 页面周期摘要用 */
  range: FinanceRange;
  expenses: ExpenseView[];
  /** 当前筛选范围下的费用合计（元，含采购类） */
  total: number;
  /** 当前筛选范围下的记录数（分页用） */
  count: number;
  /** 按类别汇总（降序，含采购类） */
  byCategory: { category: string; amount: number; count: number }[];
  /** 计入利润的费用合计（元，已排除采购类） */
  profitCountingTotal: number;
  /** 固定费用合计（元：房租 + 工资 + 水电） */
  fixedTotal: number;
};

/** 支出流水导出行 */
export type ExpenseExportRow = {
  occurredAt: string;
  category: string;
  amount: number;
  remark: string | null;
  staffName: string | null;
  countsInProfit: boolean;
};

/**
 * 利润报表 —— 与经营看板的利润卡**完全同源**（直接复用 DashboardProfit 字段集）。
 *
 * 口径（由 dashboard-core 统一计算）：
 * - 营业额 = 有效订单实付 − 已退金额（含储值卡消耗部分）
 * - 商品成本 = Σ(进价快照 × 净数量)，仅 kind=PRODUCT；历史缺快照时按当前进价估算
 * - 期间费用 = Σ Expense.amount，**排除「采购」类**（避免与商品成本重复扣减）
 * - 利润 = 营业额 − 商品成本 − 期间费用
 * - 全口径客单价 = 营业额 ÷ 有效订单数；服务单均实收 = 营业额 ÷ 含服务条目的有效订单数
 *
 * ⚠️ 本类型在页面上**不再直接展示**（已在经营看板呈现），
 * 仅供「导出利润表」按需取数使用。
 */
export type ProfitReport = DashboardProfit & {
  range: FinanceRange; // 解析后的自然周期范围（标签 / 起止日期 / 天数）
};

// 利润明细聚合点（按日 / 自然周 / 自然月，取决于所选周期跨度）
export type ProfitDailyPoint = {
  label: string; // M/D 或 M月
  revenue: number;
  productCost: number;
  expense: number;
  profit: number;
};

// 利润明细趋势：粒度 + 聚合点
export type ProfitTrend = {
  granularity: TrendGranularity;
  points: ProfitDailyPoint[];
};
