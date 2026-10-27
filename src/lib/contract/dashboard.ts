// 经营看板模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）
// 形状与 src/lib/dashboard.ts 中的各返回类型保持一致（字段手动展开，无 zod / runtime 依赖）。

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

export type PointsReport = {
  totalRedemptions: number; // 兑换单数
  totalPointsSpent: number; // 总消耗积分
  expiringSoon: number; // 全店 30 天内即将过期积分
};

export type CommissionSummary = {
  staffId: string;
  staffName: string;
  serviceCount: number; // 服务单数
  revenue: number; // 服务实收合计（元）
  commission: number; // 提成合计（元）
};

// P1-F：经营周报（近 7 天）
export type WeeklyReport = {
  startLabel: string;
  endLabel: string;
  revenue: number;
  orderCount: number;
  orderTotal: number;
  serviceOrderCount: number;
  avgOrderValue: number;
  mix: RevenueMixPoint[];
  topServices: SalesRankItem[];
  topProducts: SalesRankItem[];
  newMembers: number;
  storageTotal: number;
  pointsRedemptions: number;
  stockWarningCount: number;
  expiryWarningCount: number;
  commissionTotal: number;
  productCost: number;
  expense: number;
  profit: number;
  costEstimated: boolean;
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
  overview: TodayOverview;
  revenueTrend7: TrendPoint[];
  revenueTrend30: TrendPoint[];
  revenueMix: RevenueMixPoint[];
  memberLevels: LevelStat[];
  monthlyNewMembers: number;
  topStored: TopStorageMember[];
  serviceRanking: SalesRankItem[];
  productRanking: SalesRankItem[];
  stockWarnings: StockWarningItem[];
  packageRates: PackageRedemptionStat[];
  pointsReport: PointsReport;
  commission: CommissionSummary[];
};