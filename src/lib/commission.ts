// 员工提成计算内核（纯函数，零 IO 依赖）。
//
// 为什么独立成文件：提成口径同时被「经营看板」「经营报告」「员工提成页」
// 三处消费，三处必须算出同一个数。历史实现内嵌在 `src/lib/dashboard.ts`
// 的 `getDashboardData()` 里，只有看板一处在用，其余页面想用只能复制粘贴 ——
// 口径极易漂移（现存 6 处口径缺陷即由此而来）。
//
// 本模块必须保持零依赖（不得引入 server-only / prisma / node:*），
// 以便被渲染进程（客户端组件）与 Electron 主进程共同引用，
// 与 `src/lib/boarding-days.ts` 同构。
//
// 口径（与 `docs/plans/员工提成计算页设计方案.md` §5.1 一致）：
//   1) 有效订单：status = PAID 且整单已退金额 < 整单总额
//   2) 有效条目：kind = SERVICE 且有效数量（数量 - 已退数量）> 0
//   3) 实收净额 = 行级实付 - 行级已退（各自取整到分后相减）
//   4) 归属三级优先：条目销售员 → 整单销售员 → 未归属（老板自单）
//   5) 计价：PERCENT 按实收净额比例；FIXED 按有效数量逐条计
//   6) 规则来源：结算时快照优先；缺快照则回退服务当前值并标记「估算」
//   7) 金额全程以「分」为整数运算，行级先取整再求和
//
// 注：PERCENT 的百分数单位为「百分数数值」——30 表示 30%，与
// 服务编辑弹窗「% 按实收比例」及服务列表「按 N%」展示保持一致。

import { toCents, toYuan } from "@/lib/format";

// ============ 类型 ============

/** 提成方式：固定金额 / 按百分比 */
export type CommissionType = "FIXED" | "PERCENT";

/** 提成规则（快照与当前值同构） */
export type CommissionRule = {
  type: CommissionType;
  /** 百分数数值：30 表示 30%。仅 PERCENT 使用。 */
  rate: number | null;
  /** 固定金额（元）：每条服务明细一次。仅 FIXED 使用。 */
  fixed: number | null;
};

/** 提成归属来源 */
export type CommissionAttribution = "ITEM" | "ORDER" | "UNASSIGNED";

/** 员工档案元信息（用于补岗位 / 启用状态） */
export type CommissionStaffMeta = {
  name: string;
  position: string | null;
  active: boolean;
  /** 离职日期（ISO 日期，可空）；非空 = 已离职 */
  leaveDate?: string | null;
};

/**
 * 计提来源行：一条订单明细 + 其订单/服务/员工的必要字段。
 * 由数据层从 DB 查出后映射而来，内核不依赖 prisma 类型。
 */
export type CommissionSourceItem = {
  orderItemId: string;
  orderId: string;
  orderNo: string;
  /** 订单创建时间（ISO 字符串） */
  occurredAt: string;
  memberName: string | null;
  /** 条目类型：仅 SERVICE 计提 */
  kind: string;
  /** 原始数量 */
  quantity: number;
  /** 累计已退数量 */
  refundedQuantity: number;
  /** 单价（元） */
  unitPrice: number;
  /** 行级实付（元，已分摊整单优惠/券/抹零） */
  paidAmount: number;  /** 该条目累计已退金额（元） */
  refundedAmount: number;
  /** 条目级销售员 */
  itemStaffId: string | null;
  itemStaffName: string | null;
  /** 整单级销售员 */
  orderStaffId: string | null;
  orderStaffName: string | null;
  /** 服务项名称快照 */
  serviceName: string | null;
  /** 结算时冻结的规则快照（历史订单为 null） */
  snapshot: CommissionRule | null;
  /** 服务当前规则（快照缺失时回退用） */
  current: CommissionRule | null;
};

/** 计提明细行 */
export type CommissionDetailRow = {
  orderItemId: string;
  orderId: string;
  orderNo: string;
  occurredAt: string;
  memberName: string | null;
  serviceName: string | null;
  /** 条目类型（恒为 SERVICE，保留字段便于扩展与排查） */
  kind: string;
  /** 归属员工 id；未归属为 null */
  staffId: string | null;
  staffName: string | null;
  attribution: CommissionAttribution;
  /** 原始数量 */
  quantity: number;
  /** 有效数量（已扣已退数量） */
  effectiveQuantity: number;
  /** 单价（元） */
  unitPrice: number;
  /** 行级实付（元，已分摊整单优惠/券/抹零） */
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
  /** 规则来源是否为「服务当前值」回退（缺快照） */
  estimated: boolean;
  /** 无有效规则（rate/fixed 缺失） */
  noRule: boolean;
};

/** 员工维度汇总行（未归属单列一行） */
export type CommissionStaffRow = {
  staffId: string | null;
  staffName: string;
  position: string | null;
  active: boolean;
  /** 离职日期（ISO 日期，可空）；非空 = 已离职 */
  leaveDate: string | null;
  /** 未归属行标记 */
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
export type CommissionTotals = {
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

export type CommissionResult = {
  details: CommissionDetailRow[];
  byStaff: CommissionStaffRow[];
  totals: CommissionTotals;
};

/** 未归属行的展示名 */
export const UNASSIGNED_STAFF_NAME = "未归属（老板自单）";

/** 唯一计提的条目类型：仅服务条目计提提成 */
export const SERVICE_ITEM_KIND = "SERVICE";

// ============ 内部常量 ============

/** 百分数保留 3 位小数精度（0.001%），用于整数化以避免浮点误差 */
const RATE_SCALE = 1000;
/** 比率除数：rateScaled / RATE_DIVISOR === rate / 100 */
const RATE_DIVISOR = RATE_SCALE * 100;

// ============ 规则解析 ============

/**
 * 解析一条明细实际使用的提成规则。
 * 快照优先；快照缺失或无效时回退服务当前值并标记 estimated。
 * 返回 rule = null 表示无有效规则（rate/fixed 缺失或为负）。
 *
 * estimated 仅在「确实用当前值算出了规则」时为 true ——
 * 这样 estimatedCount（按当前规则估算的行数）与 noRuleCount（无规则行数）
 * 互不重叠，两者相加即为「非快照行数」。
 */
export function resolveCommissionRule(
  snapshot: CommissionRule | null,
  current: CommissionRule | null
): { rule: CommissionRule | null; estimated: boolean } {
  if (snapshot) {
    const normalized = normalizeRule(snapshot);
    if (normalized) return { rule: normalized, estimated: false };
  }
  if (current) {
    const normalized = normalizeRule(current);
    if (normalized) return { rule: normalized, estimated: true };
  }
  return { rule: null, estimated: false };
}

/** 规则有效性校验：PERCENT 需 rate 非负；FIXED 需 fixed 非负。无效返回 null。 */
function normalizeRule(rule: CommissionRule): CommissionRule | null {
  if (rule.type === "PERCENT") {
    if (rule.rate === null || rule.rate < 0) return null;
    return rule;
  }
  if (rule.fixed === null || rule.fixed < 0) return null;
  return rule;
}

// ============ 计价 ============

/**
 * 百分比率提成（分）。
 * rate 为百分数数值（30 = 30%）。rateScaled 整数化避免浮点误差。
 */
function percentCommissionCents(revenueCents: number, rate: number): number {
  const rateScaled = Math.round(rate * RATE_SCALE);
  return Math.round((revenueCents * rateScaled) / RATE_DIVISOR);
}

/** 固定金额提成（分）：按有效数量逐条计 */
function fixedCommissionCents(fixedYuan: number, effectiveQuantity: number): number {
  return toCents(fixedYuan) * effectiveQuantity;
}

// ============ 归属 ============

/**
 * 三级归属：条目销售员 → 整单销售员 → 未归属。
 * 注意：按「每条明细自身」判定，不受同单其它明细是否选了销售员影响。
 */
function resolveAttribution(item: CommissionSourceItem): {
  staffId: string | null;
  staffName: string | null;
  attribution: CommissionAttribution;
} {
  if (item.itemStaffId) {
    return {
      staffId: item.itemStaffId,
      staffName: item.itemStaffName,
      attribution: "ITEM",
    };
  }
  if (item.orderStaffId) {
    return {
      staffId: item.orderStaffId,
      staffName: item.orderStaffName,
      attribution: "ORDER",
    };
  }
  return { staffId: null, staffName: null, attribution: "UNASSIGNED" };
}

// ============ 主计算 ============

/**
 * 计算一个区间的员工提成。
 *
 * @param items 计提来源行（数据层已按区间与有效订单过滤）
 * @param staffMeta 员工档案元信息，缺省时岗位/启用状态留空
 */
export function computeCommission(
  items: readonly CommissionSourceItem[],
  staffMeta?: Readonly<Record<string, CommissionStaffMeta>>
): CommissionResult {
  const details: CommissionDetailRow[] = [];

  // 汇总桶：以 staffId 为键，未归属用独立键
  const UNASSIGNED_KEY = "\u0000unassigned";
  const buckets = new Map<
    string,
    {
      staffId: string | null;
      staffName: string | null;
      unassigned: boolean;
      serviceCount: number;
      orderIds: Set<string>;
      revenueCents: number;
      commissionCents: number;
    }
  >();

  let totalServiceCount = 0;
  let estimatedCount = 0;
  let noRuleCount = 0;
  const allOrderIds = new Set<string>();

  for (const item of items) {
    // 1) 有效条目：仅服务条目计提（商品 / 套餐 / 寄养费不计）
    // 过滤收口在内核而非调用方：口径一旦外置就可能被漏写（同 C-04 的成因）
    if (item.kind !== SERVICE_ITEM_KIND) continue;

    // 2) 有效数量：扣已退数量；无剩余即不计提成
    const effectiveQuantity = Math.max(0, item.quantity - item.refundedQuantity);
    if (effectiveQuantity <= 0) continue;

    // 3) 实收净额：行级实付 - 行级已退（各自取整到分后相减）
    const paidCents = toCents(item.paidAmount);
    const refundedCents = toCents(item.refundedAmount);
    const revenueCents = Math.max(0, paidCents - refundedCents);

    // 6) 规则来源：快照优先，缺快照回退当前值并标记估算
    const { rule, estimated } = resolveCommissionRule(item.snapshot, item.current);

    // 5) 计价（PERCENT 基数＝实收净额；FIXED 基数＝有效数量）
    let commissionCents = 0;
    if (rule) {
      commissionCents =
        rule.type === "PERCENT"
          ? percentCommissionCents(revenueCents, rule.rate as number)
          : fixedCommissionCents(rule.fixed as number, effectiveQuantity);
    } else {
      noRuleCount += 1;
    }
    if (estimated) estimatedCount += 1;

    // 4) 归属
    const { staffId, staffName, attribution } = resolveAttribution(item);

    details.push({
      orderItemId: item.orderItemId,
      orderId: item.orderId,
      orderNo: item.orderNo,
      occurredAt: item.occurredAt,
      memberName: item.memberName,
      serviceName: item.serviceName,
      kind: item.kind,
      staffId,
      staffName,
      attribution,
      quantity: item.quantity,
      effectiveQuantity,
      unitPrice: item.unitPrice,
      paidAmount: toYuan(paidCents),
      revenue: toYuan(revenueCents),
      refundedAmount: toYuan(refundedCents),
      commissionType: rule?.type ?? null,
      commissionRate: rule?.type === "PERCENT" ? rule.rate : null,
      commissionFixed: rule?.type === "FIXED" ? rule.fixed : null,
      commission: toYuan(commissionCents),
      estimated,
      noRule: rule === null,
    });

    // 汇总
    const key = staffId ?? UNASSIGNED_KEY;
    const bucket = buckets.get(key) ?? {
      staffId,
      staffName,
      unassigned: staffId === null,
      serviceCount: 0,
      orderIds: new Set<string>(),
      revenueCents: 0,
      commissionCents: 0,
    };
    if (bucket.staffName === null && staffName !== null) bucket.staffName = staffName;
    bucket.serviceCount += effectiveQuantity;
    bucket.orderIds.add(item.orderId);
    bucket.revenueCents += revenueCents;
    bucket.commissionCents += commissionCents;
    buckets.set(key, bucket);

    totalServiceCount += effectiveQuantity;
    allOrderIds.add(item.orderId);
  }

  // 员工维度汇总：正常员工按提成降序，未归属固定排在最后
  const byStaff: CommissionStaffRow[] = [];
  for (const bucket of buckets.values()) {
    const meta = bucket.staffId ? staffMeta?.[bucket.staffId] : undefined;
    const revenue = toYuan(bucket.revenueCents);
    byStaff.push({
      staffId: bucket.staffId,
      staffName:
        bucket.staffId === null
          ? UNASSIGNED_STAFF_NAME
          : (bucket.staffName ?? meta?.name ?? "未知员工"),
      position: meta?.position ?? null,
      active: meta?.active ?? true,
      leaveDate: meta?.leaveDate ?? null,
      unassigned: bucket.unassigned,
      serviceCount: bucket.serviceCount,
      orderCount: bucket.orderIds.size,
      revenue,
      commission: toYuan(bucket.commissionCents),
      avgRate: revenue > 0 ? toYuan(bucket.commissionCents) / revenue : null,
    });
  }
  byStaff.sort((a, b) => {
    if (a.unassigned !== b.unassigned) return a.unassigned ? 1 : -1;
    return b.commission - a.commission;
  });

  // 区间汇总：提成合计含未归属，与明细求和严格一致
  let totalCommissionCents = 0;
  let totalRevenueCents = 0;
  for (const bucket of buckets.values()) {
    totalCommissionCents += bucket.commissionCents;
    totalRevenueCents += bucket.revenueCents;
  }

  const totals: CommissionTotals = {
    commission: toYuan(totalCommissionCents),
    revenue: toYuan(totalRevenueCents),
    serviceCount: totalServiceCount,
    orderCount: allOrderIds.size,
    staffCount: byStaff.filter((r) => !r.unassigned).length,
    estimatedCount,
    noRuleCount,
  };

  return { details, byStaff, totals };
}
