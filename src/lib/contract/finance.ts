// 财务模块契约（P1-C）：费用管理 + 利润报表口径（渲染进程与主进程 handler 共享）
import type {
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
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
};

export type AddExpenseInput = {
  category: string;
  amount: number; // 元，两位小数
  occurredAt?: string; // ISO 日期，默认今天
  remark?: string;
};

export type AddExpenseResult = { error?: string; id?: string };

// 费用列表筛选：今日 / 本周（自然周）/ 本月（自然月）/ 全部
export type ExpenseRange = "today" | "thisWeek" | "thisMonth" | "all";

export type ListExpensesInput = {
  range?: ExpenseRange;
  skip?: number;
  take?: number;
};

export type ExpenseListResult = {
  expenses: ExpenseView[];
  /** 当前筛选范围下的费用合计（元） */
  total: number;
  /** 当前筛选范围下的记录数（分页用） */
  count: number;
};

// 利润报表（口径写死，见 P1_ITERATION_PLAN §迭代C）：
// 实收（周期内 status=PAID 且 refundedAmount<totalAmount 的订单 actualAmount 合计）
// 商品成本 Σ(costPrice×quantity) 仅 kind=PRODUCT；历史 null 用当前进价估算
// 费用 Σ(Expense.amount) 按 occurredAt；利润 = 实收−成本−费用
// 客单价 = 实收 / 含服务条目的订单数；毛利率 = (实收−成本)/实收
export type ProfitReport = {
  range: FinanceRange; // 解析后的自然周期范围（标签 / 起止日期 / 天数）
  revenue: number;
  productCost: number;
  costEstimated: boolean; // 是否含按当前进价估算的历史成本
  expense: number;
  profit: number;
  avgOrderValue: number;
  grossMargin: number; // 比率 0-1，如 0.35
  orderCount: number; // 含服务条目的订单数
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
