// 经营看板模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）
// 渲染进程与主进程共用，避免类型漂移。
//
// 口径唯一事实源：`src/lib/dashboard-core.ts`（纯函数内核）。
// 看板（读）与支出管理（写侧导出）都调用它，禁止在别处重写任何一条口径。
// 指标口径全文见 `docs/plans/经营看板重构设计方案.md` §4.3。

// 时间范围预设：
// - 日 / 周：today / yesterday / thisWeek / lastWeek（老板高频查看）
// - 自然周期：thisMonth / lastMonth / thisQuarter / thisYear
// - month 为任意指定自然月；custom 为自定义起止日期
export type DashboardRangePreset =
  | "today"
  | "yesterday"
  | "thisWeek"
  | "lastWeek"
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
  todayRevenue: number; // 今日营业额（元）
  /** 今日有效订单数（已支付且未全额退款）—— 与首屏 KPI「客流」同口径 */
  todayOrders: number;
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
  /** 已售张数 */
  sold: number;
  /** 已核销次数 */
  redeemed: number;
  /** 总可核销次数（各卡各项目类型次数之和）—— 核销率的分母 */
  totalTimes: number;
  rate: number; // 0-100（恒 ≤ 100：分母是可核销次数，不是套餐张数）
};

export type CommissionSummary = {
  staffId: string;
  staffName: string;
  serviceCount: number; // 服务单数
  revenue: number; // 服务实收合计（元）
  commission: number; // 提成合计（元）
};

// 对比基准：环比（上一等长周期）/ 同比（去年同期）/ 不对比
export type CompareMode = "none" | "mom" | "yoy";

/**
 * 单个对比结果。
 * `previous` / `deltaAbs` / `deltaPct` / `deltaPp` 为 null 表示**无可比数据**（如去年同期无数据），
 * 界面应显示「—」而不是 0% —— 0% 是有意义的值，不能用来表示"没有数据"。
 */
export type KpiComparison = {
  /** 上一可比周期的取值（无数据时 null） */
  previous: number | null;
  /** 绝对差额 */
  deltaAbs: number | null;
  /** 相对变化率（0-1；比率型指标用 deltaPp） */
  deltaPct: number | null;
  /** 百分点差（比率型指标专用，如毛利率 +1.6pp） */
  deltaPp: number | null;
  /** 对比周期的文案（"上月" / "去年同期"） */
  previousLabel: string;
};

/** 首屏 KPI 卡的数据契约 */
export type DashboardKpi = {
  key: string;
  label: string;
  value: number;
  /** 数值格式化方式 */
  format: "currency" | "integer" | "percent";
  /** 数值下方的一行副说明（统一六卡基线） */
  sub?: string;
  /** 口径说明（ⓘ hover 展示） */
  hint: string;
  /**
   * 数值越大是否越好。
   * 现金收款为 false —— 现金收款下降不一定变坏（可能只是本期没充值），
   * 这类卡片的涨跌 chip 不着色，只给箭头与文字（颜色不能是唯一信号）。
   */
  higherIsBetter: boolean;
  /** 环比（上一等长周期） */
  mom: KpiComparison;
  /** 同比（去年同期） */
  yoy: KpiComparison;
  /** 迷你趋势序列 */
  spark: number[];
  /** 下钻明细行 */
  drill: { label: string; value: string }[];
};

/** 分项均价（行业口径：客单价必须分项目看，混一起看不出问题） */
export type UnitPriceItem = {
  key: string;
  name: string;
  /** 该项净额实付合计 */
  amount: number;
  /** 数量（项 / 件 / 晚 / 次） */
  quantity: number;
  /** 数量单位 */
  unit: string;
  /** 均价 = amount ÷ quantity */
  avg: number;
};

/** 利润瀑布的一步 */
export type WaterfallStep = {
  key: string;
  label: string;
  value: number;
  /** in = 流入项；out = 流出项；total = 小计 */
  type: "in" | "out" | "total";
};

/** 费用结构的一类 */
export type ExpenseCategoryItem = {
  category: string;
  amount: number;
  /** 占营业额比（0-1） */
  ratio: number;
  /** 是否属于固定费用（房租 / 工资 / 水电） */
  fixed: boolean;
  /**
   * 是否计入利润。
   * 「采购」为 false —— 商品进货走库存入库，此处只是现金流出记录，
   * 商品成本已按进价快照扣过一次，再计入费用会重复扣减利润。
   */
  countsInProfit: boolean;
};

/**
 * 收入与成本的归因视图（S3 收入结构 + S4 成本与利润）。
 * 与利润报表同源 —— 全部由 dashboard-core 从同一批数据算出。
 */
export type DashboardFinance = {
  /** 收入构成（四类） */
  mix: RevenueMixPoint[];
  /** 服务化率 =（服务 + 寄养 + 套餐）÷ 营业额（0-1） */
  serviceRatio: number;
  /** 分项均价 */
  unitPrices: UnitPriceItem[];
  /** 利润瀑布 */
  waterfall: WaterfallStep[];
  /** 费用结构（按类别降序） */
  expenseByCategory: ExpenseCategoryItem[];
  /** 计入利润的期间费用合计（已排除采购类） */
  expenseTotal: number;
  /** 全部费用合计（含采购类，现金流视角） */
  expenseGrossTotal: number;
  /** 固定费用合计（房租 + 工资 + 水电） */
  fixedCost: number;
  /** 费用率趋势（每桶的 费用 ÷ 营业额，0-1） */
  expenseRateTrend: TrendPoint[];
  /** 保本线营业额（固定费用 ÷ 毛利率）；毛利率 ≤ 0 时为 null */
  breakEvenRevenue: number | null;
  /** 安全垫 = 营业额 ÷ 保本线营业额；不可算时为 null */
  safetyRatio: number | null;
};

/** 趋势序列的指标键（其中 expenseRate 仅用于 S4 的费用率趋势，不进切换器） */
export type TrendSeriesKey =
  | "revenue"
  | "gross"
  | "grossMargin"
  | "orders"
  | "aov"
  | "profit"
  | "expenseRate"
  | "cash";

/**
 * 趋势序列（同一批聚合点派生，切换指标不重新查询）。
 *
 * `grossMargin` 与 `cash` 是**比率型 / 现金口径**序列 ——
 * 首屏 KPI 卡的迷你趋势必须与卡上的数值同源，
 * 所以这两条要单独算，不能拿毛利额 / 营业额冒充。
 */
export type TrendSeries = Record<TrendSeriesKey, TrendPoint[]>;

/**
 * 趋势指标的区间汇总：当前 / 环比 / 同比。
 * 环比、同比没有可比数据时为 null（显示「—」而不是 0）。
 */
export type TrendTotals = Record<
  TrendSeriesKey,
  { current: number; mom: number | null; yoy: number | null }
>;
/** 储值余额时点序列（回溯得到，可回看历史各期余额） */
export type StorageBalancePoint = {
  label: string;
  /** 总余额（元） */
  balance: number;
  /** 其中赠送金余额（元） */
  gift: number;
};

/** 客户健康（S5） */
export type CustomerHealth = {
  /** 本期成交会员数 */
  customerCount: number;
  /** 老客数：本期成交且此前也有成交 */
  returningCount: number;
  /** 老客占比（0-1） */
  returningRate: number | null;
  /** 新客数：本期首次成交 */
  newCustomerCount: number;
  /** 复购数：本期成交且回溯窗口内也成交过 */
  repeatCount: number;
  /** 复购率（0-1） */
  repeatRate: number | null;
  /** 复购回溯窗口（天） */
  repeatWindowDays: number;
  /** 会员贡献 Top（按本期净实收） */
  topContributors: {
    memberId: string;
    name: string;
    phone: string;
    revenue: number;
    orderCount: number;
  }[];
};

/** 次卡余量（已售但还没用完的服务） */
export type PackageBalance = {
  /** 已售套餐数 */
  soldCount: number;
  /** 有效套餐数（未用完、未过期、未作废） */
  activeCount: number;
  /** 已售总次数 */
  totalTimes: number;
  /** 已核销次数 */
  redeemedTimes: number;
  /** 剩余次数 */
  remainingTimes: number;
  /** 核销率（0-1） */
  redeemRate: number | null;
  /** 剩余服务价值估算（元）：按各套餐单价折算 */
  remainingValue: number;
};

/** 人效（S6） */
export type StaffEfficiency = {
  /** 有成交员工数 */
  staffCount: number;
  /** 人均营业额（元） */
  revenuePerStaff: number | null;
  /** 人均订单数 */
  ordersPerStaff: number | null;
  /** 人均服务订单数 */
  serviceOrdersPerStaff: number | null;
  /** 提成占营业额比（0-1） */
  commissionRatio: number | null;
};

/** 运营健康（S7） */
export type OpsHealth = {
  /** 库存总成本金额（元）：占压资金 */
  stockValue: number;
  /** 有库存的商品数 */
  stockSkuCount: number;
  /** 滞销商品数：有库存但本期零销量 */
  slowMovingCount: number;
  /** 滞销占压金额（元） */
  slowMovingValue: number;
  /** 滞销 Top（按占压金额降序） */
  slowMoving: { id: string; name: string; stock: number; value: number }[];
};

/** 储值健康度（S5-0） */
export type StorageHealth = {
  /** 会员储值总余额（期末时点值） */
  balance: number;
  /** 其中本金余额 */
  principalBalance: number;
  /** 其中赠送金余额 */
  giftBalance: number;
  /** 赠送金占余额比（0-1） */
  giftRatio: number;
  /** 余额环比（0-1）；期初为 0 时为 null */
  balanceDeltaPct: number | null;
  /** 储值消耗率 = 本期消耗 ÷ 期初余额（0-1） */
  consumeRate: number | null;
  /** 期末余额历史序列（近 6 个月末） */
  balanceSeries: StorageBalancePoint[];
  /** 剪刀差 = 预收 − 消耗 */
  scissors: number;
  /** 本期充值本金 */
  recharge: number;
  /** 本期充值赠送金 */
  rechargeGift: number;
  /** 本期消耗 */
  consume: number;
  /** 在住寄养已收未结押金 */
  depositInHouse: number;
  /** 在收未结负债合计 */
  unpaidLiability: number;
  /** 负债覆盖月数 = 未结负债 ÷ 上期固定费用；不可算时为 null */
  coverageMonths: number | null;
};

// 利润指标（口径与财务报表一致，全部由 dashboard-core 计算）
export type DashboardProfit = {
  /** 营业额（净额）= 订单实付 − 已退金额；含储值卡消耗部分 */
  revenue: number;
  /** 交易额（退款前）= Σ actualAmount，仅作对照 */
  revenueGross: number;
  /** 本期退款合计（部分退款的扣减额） */
  refunded: number;
  /** 商品成本（直售商品行，快照进价优先，缺失时按当前进价估算） */
  productCost: number;
  /** 成本是否含按当前进价估算的部分 */
  costEstimated: boolean;
  /** 期间费用（已排除「采购」类，避免与商品成本重复扣减） */
  expense: number;
  /** 被排除的「采购」类费用金额（仅提示用，不计入利润） */
  expenseExcludedPurchase: number;
  /** 费用率 = 期间费用 ÷ 营业额（0-1） */
  expenseRate: number;
  /** 利润 = 营业额 − 商品成本 − 期间费用 */
  profit: number;
  /** 全口径客单价 = 营业额 ÷ 有效订单数 */
  avgOrderValue: number;
  /** 服务单均实收 = 营业额 ÷ 含服务条目的有效订单数 */
  serviceAvgValue: number;
  /** 毛利率 = (营业额 − 商品成本) ÷ 营业额（0-1） */
  grossMargin: number;
  /** 净利率 = 利润 ÷ 营业额（0-1） */
  netMargin: number;
  /** 有效订单数 */
  orderCount: number;
  /** 含服务条目的有效订单数 */
  serviceOrderCount: number;
};

// 现金口径（收付实现）：本期真正进账的钱
// 口径全文见设计文档 §2.6
export type CashPosition = {
  /** 现金收款净额 = 外部现金 + 储值预收 + 本期收取押金 − 退卡退款 */
  cashIn: number;
  /** 外部现金收款（微信/支付宝/现金，已扣本期现金退款） */
  externalCash: number;
  /** 本期收取的寄养押金（按 checkInAt 归属） */
  depositCollected: number;
  /** 储值预收（本期充值） */
  recharge: number;
  /** 储值消耗（本期） */
  balanceConsume: number;
  /** 本期现金退款 */
  cashRefund: number;
  /** 本期退卡退款 */
  cardRefund: number;
};

// 储值台账与负债敞口
export type StoragePosition = {
  /** 会员储值总余额（所选周期的期末时点值） */
  balance: number;
  /** 其中本金余额 */
  principalBalance: number;
  /** 其中赠送金余额 */
  giftBalance: number;
  /** 赠送金占余额比（0-1） */
  giftRatio: number;
  /** 期初余额（由 BalanceLog.balanceAfter 回溯） */
  openingBalance: number;
  /** 余额环比（0-1）；期初为 0 时为 null（不显示 0%） */
  balanceDeltaPct: number | null;
  /** 储值消耗率 = 本期消耗 ÷ 期初余额（0-1） */
  consumeRate: number;
  /** 在住寄养已收未结押金 */
  depositInHouse: number;
  /** 在收未结负债合计 = 储值余额 + 在收押金 */
  unpaidLiability: number;
  /** 剪刀差 = 储值预收 − 储值消耗 */
  scissors: number;
  /** 本期充值赠送金（不是现金流入，是负债的一部分） */
  rechargeGift: number;
  /** 储值台账恒等式残差（应恒为 0；非 0 说明流水与余额对不上） */
  ledgerResidual: number;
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
  /** 现金口径（收付实现） */
  cash: CashPosition;
  /** 储值台账与负债敞口 */
  storage: StoragePosition;
  /** 首屏 6 张 KPI 卡（含环比 / 同比对比与迷你趋势） */
  kpis: DashboardKpi[];
  /** 趋势序列（营业额 / 毛利 / 毛利率 / 单量 / 客单价 / 净利 / 现金） */
  trend: TrendSeries;
  /**
   * 对比周期的趋势序列（环比 / 同比）。
   *
   * 主图叠加对比线用 —— 两条线按「第 N 天」**位置**对齐
   * （本月第 1 天 ↔ 上月第 1 天），不是按日历日期对齐
   * （本月的 12/1 和上月的 11/1 才是同一位置）。
   */
  trendCompare: {
    mom: TrendSeries;
    yoy: TrendSeries;
  };
  /** 趋势指标的区间汇总（当前 / 环比 / 同比） */
  trendTotals: TrendTotals;
  /** 收入与成本的归因视图（S3 / S4） */
  finance: DashboardFinance;
  /** 储值健康度（S5-0） */
  storageHealth: StorageHealth;
  /** 客户健康（S5） */
  customerHealth: CustomerHealth;
  /** 次卡余量（S5） */
  packageBalance: PackageBalance;
  /** 人效（S6） */
  staffEfficiency: StaffEfficiency;
  /** 运营健康（S7） */
  opsHealth: OpsHealth;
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
