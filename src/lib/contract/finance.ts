// 财务模块契约（P1-C）：费用管理 + 利润报表口径（渲染进程与主进程 handler 共享）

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

export type ListExpensesInput = {
  // 时间范围：today / week / month / all
  range?: "today" | "week" | "month" | "all";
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
  days: number;
  revenue: number;
  productCost: number;
  costEstimated: boolean; // 是否含按当前进价估算的历史成本
  expense: number;
  profit: number;
  avgOrderValue: number;
  grossMargin: number; // 比率 0-1，如 0.35
  orderCount: number; // 含服务条目的订单数
};

// 利润明细（按日聚合，用于财务页图表）
export type ProfitDailyPoint = {
  label: string; // MM-DD
  revenue: number;
  productCost: number;
  expense: number;
  profit: number;
};