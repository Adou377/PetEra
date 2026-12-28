// 员工提成模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）。
//
// 口径说明见 `docs/plans/员工提成计算页设计方案.md` §5.1；
// 计算实现见 `src/lib/commission.ts`（纯函数内核，主进程与看板共用同一份）。
//
// 本文件只放类型，不含任何运行时逻辑，渲染进程与主进程共用，避免类型漂移。

import type {
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
} from "@/lib/contract/dashboard";

// ============ 提成方式与归属 ============

/** 提成方式：固定金额 / 按百分比 */
export type CommissionType = "FIXED" | "PERCENT";

/** 提成归属来源 */
export type CommissionAttribution = "ITEM" | "ORDER" | "UNASSIGNED";

/** 结算单状态 */
export type CommissionPeriodStatus = "DRAFT" | "CONFIRMED" | "PAID" | "VOID";

// ============ 查询入参 ============

/** 提成统计范围：与经营看板 / 财务共用同一套自然周期语义 */
export type CommissionRangeInput = DashboardRangeInput;
export type CommissionRange = DashboardRange;
/** 时间范围预设枚举（本月/上月/本季/本年/指定月份/自定义） */
export type CommissionRangePreset = DashboardRangePreset;

/** 明细分页 / 筛选入参 */
export type CommissionDetailQuery = {
  /** 归属员工 id；"unassigned" 表示看未归属行；空 = 不限 */
  staffId?: string;
  /** 服务项目关键词（模糊匹配服务名快照） */
  serviceKeyword?: string;
  /** 仅看按当前规则估算的行 */
  estimatedOnly?: boolean;
  skip?: number;
  take?: number;
};

/** 提成概览查询入参：时间范围 + 明细筛选（一次请求拿全，避免多次往返） */
export type CommissionOverviewInput = CommissionRangeInput & CommissionDetailQuery;

// ============ 查询出参 ============

/** 计提明细行（与内核 CommissionDetailRow 对齐） */
export type CommissionDetailView = {
  orderItemId: string;
  orderId: string;
  orderNo: string;
  /** 订单创建时间（ISO 字符串） */
  occurredAt: string;
  memberName: string | null;
  serviceName: string | null;
  /** 条目类型（恒为 SERVICE） */
  kind: string;
  staffId: string | null;
  staffName: string | null;
  attribution: CommissionAttribution;
  /** 原始数量 */
  quantity: number;
  /** 有效数量（已扣已退数量） */
  effectiveQuantity: number;
  /** 单价（元） */
  unitPrice: number;
  /** 行级实付（元） */
  paidAmount: number;
  /** 实收净额（元）＝ 行级实付 - 已退金额 */
  revenue: number;
  /** 该条目已退金额（元） */
  refundedAmount: number;
  commissionType: CommissionType | null;
  commissionRate: number | null;
  commissionFixed: number | null;
  /** 本行提成（元） */
  commission: number;
  /** 规则来源为「服务当前值」回退（缺快照） */
  estimated: boolean;
  /** 无有效规则（rate / fixed 缺失） */
  noRule: boolean;
};

/** 员工维度汇总行（未归属单列一行） */
export type CommissionStaffView = {
  staffId: string | null;
  staffName: string;
  position: string | null;
  /** 员工是否已停用（停用员工仍统计历史提成） */
  active: boolean;
  /** 离职日期（ISO 日期，可空）；非空 = 已离职 */
  leaveDate: string | null;
  unassigned: boolean;
  /** 有效服务条目数（Σ 有效数量） */
  serviceCount: number;
  /** 涉及订单数（去重） */
  orderCount: number;
  /** 服务实收合计（元） */
  revenue: number;
  /** 提成合计（元） */
  commission: number;
  /** 综合提成率 = 提成 / 实收；实收为 0 时为 null */
  avgRate: number | null;
};

/** 区间汇总 */
export type CommissionTotalsView = {
  /** 提成合计（元）：含未归属，口径闭合 */
  commission: number;
  /** 服务实收合计（元） */
  revenue: number;
  /** 有效服务条目数合计 */
  serviceCount: number;
  /** 涉及订单数（去重） */
  orderCount: number;
  /** 参与员工数（不含未归属） */
  staffCount: number;
  /** 按服务当前规则估算的明细条数 */
  estimatedCount: number;
  /** 无有效规则的明细条数 */
  noRuleCount: number;
};

/** 提成概览（周期选择器 + 汇总 + 员工汇总 + 明细） */
export type CommissionOverview = {
  range: CommissionRange;
  totals: CommissionTotalsView;
  byStaff: CommissionStaffView[];
  details: CommissionDetailView[];
  /** 明细总数（分页用；details 为当前页数据） */
  detailCount: number;
};

// ============ 结算单 ============

/** 结算单视图 */
export type CommissionPeriodView = {
  id: string;
  staffId: string;
  staffName: string;
  /** 结算月 yyyy-MM */
  period: string;
  status: CommissionPeriodStatus;
  /** 锁定时的汇总快照 */
  serviceCount: number;
  revenue: number;
  commission: number;
  confirmedAt: string | null;
  paidAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  note: string | null;
  createdAt: string;
  /**
   * 已锁定单与当前重算结果的差异。
   * `count` = 当前重算的**有效服务数量**（数量 − 已退数量）之和，
   *   与结算单的 `serviceCount` 同源同义 —— 不是明细条数。
   * `amount` = 提成金额差异（元）。
   * 为 null 表示未锁定（不校验）。
   */
  drift: { count: number; amount: number } | null;
};

/** 结算单操作结果 */
export type CommissionPeriodResult = {
  ok: boolean;
  error?: string;
  id?: string;
  /** 生成时命中已有记录（幂等复用） */
  reused?: boolean;
};
