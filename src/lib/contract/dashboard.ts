// 经营看板模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）
// 渲染进程与主进程共用，避免类型漂移。

// 时间范围预设：自然周期（整月/整季/整年）；month 为任意指定自然月；custom 为自定义起止日期
export type DashboardRangePreset =
  | "thisMonth"
  | "lastMonth"
  | "thisQuarter"
  | "thisYear"
  | "month"
  | "custom";

// 看板查询时间范围（渲染进程传入主进程）
export type DashboardRangeInput = {
  preset: DashboardRangePreset;
  /** 指定月份 yyyy-MM（preset=month 时必填） */
  month?: string;
  /** 自定义开始日期 yyyy-MM-dd（preset=custom 时必填） */
  start?: string;
  /** 自定义结束日期 yyyy-MM-dd（preset=custom 时必填，含当天） */
  end?: string;
};

// 趋势图统计粒度：按日 / 按周（自然周）/ 按月（自然月）
export type TrendGranularity = "day" | "week" | "month";

// 主进程解析后的时间范围（供前端展示）
export type DashboardRange = {
  preset: DashboardRangePreset;
  label: string; // 本月 / 上月 / 本季度 / 本年 / 2026年11月 / 自定义区间
  periodLabel: string; // 2026年12月 / 2026年第4季度 / 2026年 / 自定义区间
  startLabel: string; // yyyy-MM-dd
  endLabel: string; // yyyy-MM-dd
  days: number; // 覆盖自然日数
};

export type TodayOverview = {
  todayRevenue: number; // 今日营收（元）
  todayOrders: number; // 今日客流量（含服务条目的订单数）
  boardingOccupancy: number; // 寄养占用率 0-100
  stockWarning: number; // 库存预警商品数
  expiryWarning: number; // P1-B：临期/过期商品数
};

export type TrendPoint = { label: string; value: number };

export type RevenueMixPoint = { label: string; value: number };

export type LevelStat = { label: string; count: number };

export type TopStorageMember = {
  name: string;
  phone: string;
  total: number; // 累计储值（元）
};

export type SalesRankItem = {
  id: string;
  name: string;
  quantity: number;
};

export type StockWarningItem = {
  id: string;
  name: string;
  stock: number;
  threshold: number;
};

export type PackageRedemptionStat = {
  name: string;
  sold: number;
  redeemed: number;
  rate: number; // 0-100
};

export type CommissionSummary = {
  staffId: string;
  staffName: string;
  serviceCount: number; // 服务单数
  revenue: number; // 服务实收合计（元）
  commission: number; // 提成合计（元）
};

// 利润指标（口径与财务报表一致）
export type DashboardProfit = {
  revenue: number;
  productCost: number;
  costEstimated: boolean;
  expense: number;
  profit: number;
  avgOrderValue: number;
  grossMargin: number; // 0-1
  orderCount: number; // 含服务条目的订单数（客单价分母）
};

// P1-F：导出商品销售汇总行
export type ExportGoodsRow = {
  name: string;
  barcode: string | null;
  quantity: number;
  sales: number;
  cost: number;
  grossProfit: number;
};

export type DashboardData = {
  range: DashboardRange;
  overview: TodayOverview;
  profit: DashboardProfit;
  revenueTrend: TrendPoint[];
  trendGranularity: TrendGranularity;
  revenueMix: RevenueMixPoint[];
  memberLevels: LevelStat[];
  newMembers: number; // 所选区间新增会员数
  storageTotal: number; // 所选区间储值总额（元）
  orderCount: number; // 所选区间有效订单数（未全额退款）
  topStored: TopStorageMember[];
  serviceRanking: SalesRankItem[];
  productRanking: SalesRankItem[];
  stockWarnings: StockWarningItem[];
  packageRates: PackageRedemptionStat[];
  commission: CommissionSummary[];
  commissionTotal: number; // 所选区间提成合计（元）
};
