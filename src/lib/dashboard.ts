import "server-only";

import { prisma } from "@/lib/prisma";
import { getLevelByKey, resolveLevels } from "@/lib/member-level";
import { computeCommission, type CommissionSourceItem } from "@/lib/commission";
import { dayStart } from "@/lib/date";
import {
  aggregatePeriod,
  aggregateSalesRank,
  buildKpis,
  buildProfitWaterfall,
  buildTrendSeries,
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
  FIXED_EXPENSE_CATEGORIES,
  PURCHASE_CATEGORY,
  MOM_LABEL,
  packageQuotas,
  redemptionKindOf,
  serviceRatio,
  previousRange,
  resolveRange,
  round2,
  round4,
  trendGranularityFor,
  YOY_LABEL,
  yoyRange,
  type AggCashInput,
  type AggExpense,
  type CustomerOrderRow,
  type PeriodMetrics,
  type PeriodOrderRow,
  type ProductStockRow,
  type SoldPackageRow,
  type StorageLogRow,
  type UnitPriceSource,
} from "@/lib/dashboard-core";
import type {
  DashboardFinance,
  StorageHealth,
  TrendTotals,
} from "@/lib/contract/dashboard";
import type {
  CommissionSummary,
  DashboardData,
  DashboardRange,
  DashboardRangeInput,
  ExportGoodsRow,
  LevelStat,
  PackageRedemptionStat,
  SalesRankItem,
  StockWarningItem,
  TodayOverview,
  TopStorageMember,
  TrendGranularity,
} from "@/lib/contract/dashboard";

// 经营数据看板聚合（薄编排层）。
//
// ★ 口径唯一事实源是 `src/lib/dashboard-core.ts`（纯函数内核）。
//   本文件只负责「取数 → 调内核 → 组装返回值」，**不得在这里重写任何口径**；
//   `electron/backend/finance.ts`（支出管理）同样只调内核，两边数值必须逐项相等。
//   指标口径全文见 `docs/plans/经营看板重构设计方案.md` §4.3。

// ============ 实时概览 ============

export async function getTodayOverview(): Promise<TodayOverview> {
  const start = dayStart(new Date());
  const end = new Date(start.getTime() + 86400000);

  const [paidOrders, cages, products] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: { actualAmount: true, refundedAmount: true, totalAmount: true },
    }),
    prisma.cage.findMany({ select: { status: true } }),
    prisma.product.findMany({
      select: {
        stock: true,
        warningThreshold: true,
        batches: { select: { expiryDate: true } },
      },
    }),
  ]);

  // 今日营业额（净额：实付 − 已退）
  let todayRevenue = 0;
  // 今日有效订单数：已支付且未全额退款。口径与首屏 KPI「客流」（orderCount）完全一致 ——
  // 历史实现只统计「含服务条目」的订单，与首屏「客流」同名不同口径：
  // 选中周期 = 今天时，同一天的两个「客流」数字却对不上。
  let todayOrders = 0;
  for (const o of paidOrders) {
    if (Number(o.refundedAmount) >= Number(o.totalAmount)) continue;
    todayRevenue += Number(o.actualAmount) - Number(o.refundedAmount);
    todayOrders += 1;
  }

  const totalCages = cages.length;
  const occupied = cages.filter((c) => c.status === "OCCUPIED").length;
  const boardingOccupancy = totalCages ? Math.round((occupied / totalCages) * 100) : 0;

  const stockWarning = products.filter(
    (p) => p.stock <= p.warningThreshold && p.warningThreshold > 0
  ).length;

  // P1-B：临期/过期（任一批次效期 ≤90 天或已过期）
  const now = Date.now();
  const expiryWarning = products.filter((p) =>
    p.batches.some((b) => {
      if (!b.expiryDate) return false;
      return b.expiryDate.getTime() - now <= 90 * 86400000;
    })
  ).length;

  return { todayRevenue: round2(todayRevenue), todayOrders, boardingOccupancy, stockWarning, expiryWarning };
}

// ============ 会员分析 ============

export async function getMemberLevelStats(): Promise<LevelStat[]> {
  const [members, settings] = await Promise.all([
    prisma.member.findMany({ select: { memberLevel: true } }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);
  const levels = resolveLevels(settings?.memberLevelConfig);
  const buckets = new Map<string, number>();
  for (const m of members) {
    const label = getLevelByKey(m.memberLevel, levels).label;
    buckets.set(label, (buckets.get(label) ?? 0) + 1);
  }
  const order = levels.map((level) => level.label);
  return order
    .filter((label) => buckets.has(label))
    .map((label) => ({ label, count: buckets.get(label)! }));
}

// 储值金额 Top10 会员（按储值充值流水聚合，金额为分）
export async function getTopStoredMembers(limit = 10): Promise<TopStorageMember[]> {
  const logs = await prisma.balanceLog.findMany({
    where: { type: "RECHARGE" },
    select: { memberId: true, amount: true },
  });
  const buckets = new Map<string, number>();
  for (const l of logs) {
    buckets.set(l.memberId, (buckets.get(l.memberId) ?? 0) + l.amount);
  }
  const ids = [...buckets.keys()];
  const members = await prisma.member.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, phone: true },
  });
  const info = new Map(members.map((m) => [m.id, m]));
  return [...buckets.entries()]
    .map(([id, totalCents]) => ({
      name: info.get(id)?.name ?? "未知",
      phone: info.get(id)?.phone ?? "",
      total: totalCents / 100,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

// ============ 商品/服务排行（按所选时间范围） ============

export async function getServiceRanking(
  start: Date,
  end: Date,
  limit = 5
): Promise<SalesRankItem[]> {
  // 净额口径：有效销量 = 数量 − 已退数量。
  // 历史实现用 groupBy 的 SUM(quantity)，退款掉的销量仍进榜，与同页营业额口径打架。
  const rows = await prisma.orderItem.findMany({
    where: {
      serviceId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
    select: { serviceId: true, quantity: true, refundedQuantity: true },
  });
  const net = aggregateSalesRank(
    rows.map((r) => ({
      refId: r.serviceId,
      quantity: r.quantity,
      refundedQuantity: r.refundedQuantity,
    }))
  );
  const ids = [...net.keys()];
  const services = await prisma.service.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(services.map((s) => [s.id, s.name]));
  return [...net.entries()]
    .map(([id, quantity]) => ({
      id,
      name: nameMap.get(id) ?? "未知",
      quantity,
    }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, limit);
}

export async function getProductRanking(
  start: Date,
  end: Date,
  limit = 5
): Promise<SalesRankItem[]> {
  const rows = await prisma.orderItem.findMany({
    where: {
      productId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
    select: { productId: true, quantity: true, refundedQuantity: true },
  });
  const net = aggregateSalesRank(
    rows.map((r) => ({
      refId: r.productId,
      quantity: r.quantity,
      refundedQuantity: r.refundedQuantity,
    }))
  );
  const ids = [...net.keys()];
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(products.map((p) => [p.id, p.name]));
  return [...net.entries()]
    .map(([id, quantity]) => ({
      id,
      name: nameMap.get(id) ?? "未知",
      quantity,
    }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, limit);
}

export async function getStockWarnings(): Promise<StockWarningItem[]> {
  const products = await prisma.product.findMany({
    select: { id: true, name: true, stock: true, warningThreshold: true },
  });
  return products
    .filter((p) => p.stock <= p.warningThreshold && p.warningThreshold > 0)
    .sort((a, b) => a.stock - b.stock)
    .slice(0, 20)
    .map((p) => ({
      id: p.id,
      name: p.name,
      stock: p.stock,
      threshold: p.warningThreshold,
    }));
}

// ============ 套餐核销率 ============

export async function getPackageRedemptionRate(): Promise<PackageRedemptionStat[]> {
  const packageTypes = await prisma.packageType.findMany({
    select: {
      id: true,
      name: true,
      items: { select: { kind: true, quantity: true } },
      packages: {
        select: {
          id: true,
          status: true,
          redemptions: {
            select: {
              quantity: true,
              redeemKind: true,
              orderItem: { select: { redeemKind: true } },
            },
          },
        },
      },
    },
  });

  return packageTypes
    .filter((pt) => pt.packages.length > 0)
    .map((pt) => {
      const quotas = packageQuotas(pt.items);
      const usages = computePackageUsages(
        pt.packages.map((p) => ({
          packageId: p.id,
          status: p.status,
          price: 0,
          quotas,
          usages: p.redemptions.map((r) => ({
            // 记录自带 redeemKind 为权威值；历史数据回退 orderItem
            kind: redemptionKindOf(r.redeemKind ?? r.orderItem?.redeemKind ?? null),
            quantity: r.quantity,
          })),
        }))
      );
      // 分母是总可核销次数（不是张数）—— 历史口径用张数当分母，
      // 次卡核销满会算出 1000% 的核销率。
      const rate = computePackageRedemptionRate(usages);
      return {
        name: pt.name,
        sold: pt.packages.length,
        redeemed: rate.redeemedTimes,
        totalTimes: rate.totalTimes,
        rate: rate.rate,
      };
    });
}

// ============ 客户健康（S5） ============

/** 复购回溯窗口（天）：默认 90 天 —— 宠物行业的常用口径 */
export const REPEAT_WINDOW_DAYS = 90;

/**
 * 取会员成交记录（用于复购率与贡献榜）。
 *
 * ⚠️ 全历史查询可能较大，但只取 4 个字段且走 `memberId` 索引；
 * 单店量级（月均数百单）完全可接受。宁可多查一次，也不要为了性能牺牲口径准确性。
 */
export async function loadCustomerOrders(
  start: Date,
  end: Date
): Promise<{
  current: CustomerOrderRow[];
  history: CustomerOrderRow[];
  memberInfo: Map<string, { name: string; phone: string }>;
}> {
  const [periodOrders, allOrders] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: {
        memberId: true,
        createdAt: true,
        actualAmount: true,
        refundedAmount: true,
        totalAmount: true,
      },
    }),
    prisma.order.findMany({
      where: { status: "PAID", memberId: { not: null } },
      select: {
        memberId: true,
        createdAt: true,
        actualAmount: true,
        refundedAmount: true,
        totalAmount: true,
      },
    }),
  ]);

  const toRow = (o: {
    memberId: string | null;
    createdAt: Date;
    actualAmount: unknown;
    refundedAmount: unknown;
    totalAmount: unknown;
  }): CustomerOrderRow => ({
    memberId: o.memberId,
    createdAt: o.createdAt,
    // 全额退款的单不算成交
    netAmount:
      Number(o.refundedAmount) >= Number(o.totalAmount)
        ? 0
        : Number(o.actualAmount) - Number(o.refundedAmount),
  });

  const memberIds = [
    ...new Set(allOrders.map((o) => o.memberId).filter((id): id is string => id !== null)),
  ];
  const members = await prisma.member.findMany({
    where: { id: { in: memberIds } },
    select: { id: true, name: true, phone: true },
  });
  const memberInfo = new Map(
    members.map((m) => [m.id, { name: m.name, phone: m.phone }])
  );

  return {
    // 0 元单（纯套餐核销等）与全额退款单不算成交，否则会被算作本期成交/新客
    current: periodOrders.map(toRow).filter((r) => r.netAmount > 0),
    history: allOrders.map(toRow).filter((r) => r.netAmount > 0),
    memberInfo,
  };
}

// ============ 次卡余量（S5） ============

/**
 * 取已售套餐的余量数据。
 *
 * 套餐总次数 = `PackageType.items` 的 quantity 之和（与结算时的核销口径一致，
 * 见 `src/lib/ledger.ts` 的 `totalQty` 计算）。
 */
export async function loadSoldPackages(): Promise<SoldPackageRow[]> {
  const packages = await prisma.package.findMany({
    select: {
      id: true,
      status: true,
      packageType: {
        select: {
          price: true,
          items: { select: { kind: true, quantity: true } },
        },
      },
      redemptions: {
        select: {
          quantity: true,
          redeemKind: true,
          orderItem: { select: { redeemKind: true } },
        },
      },
    },
  });
  // 已用 / 剩余次数按**项目类型分列**（与结算时的核销限制一致），
  // 汇总值由分列结果相加得出。
  const usages = computePackageUsages(
    packages.map((p) => ({
      packageId: p.id,
      status: p.status,
      price: Number(p.packageType.price),
      quotas: packageQuotas(p.packageType.items),
      usages: p.redemptions.map((r) => ({
        kind: redemptionKindOf(r.redeemKind ?? r.orderItem?.redeemKind ?? null),
        quantity: r.quantity,
      })),
    }))
  );
  return usages.map((u) => ({
    id: u.packageId,
    status: u.status,
    totalTimes: u.totalQuantity,
    redeemedTimes: u.usedQuantity,
    remainingTimes: u.remainingQuantity,
    price: u.price,
  }));
}

// ============ 运营健康（S7） ============

/** 取库存与周期销量（用于滞销分析） */
export async function loadProductStock(
  start: Date,
  end: Date
): Promise<ProductStockRow[]> {
  const [products, sold] = await Promise.all([
    prisma.product.findMany({
      select: { id: true, name: true, stock: true, costPrice: true },
    }),
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: {
        kind: "PRODUCT",
        productId: { not: null },
        order: { status: "PAID", createdAt: { gte: start, lt: end } },
      },
      _sum: { quantity: true, refundedQuantity: true },
    }),
  ]);
  // 净销量＝数量−已退数量：全退的商品不该再被当作「本期有销量」而逃过滞销判定
  const soldByProduct = new Map(
    sold.map((s) => [
      s.productId,
      Math.max(
        0,
        (s._sum.quantity ?? 0) - (s._sum.refundedQuantity ?? 0)
      ),
    ])
  );
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    stock: p.stock,
    costPrice: Number(p.costPrice),
    soldQuantity: soldByProduct.get(p.id) ?? 0,
  }));
}

// ============ 储值余额历史序列（S5-0） ============

/**
 * 回溯近 N 个月的月末储值余额。
 *
 * 取全部储值流水（含 `balanceAfter` 与 `giftAmount`），在内存里按会员逐时点回溯 ——
 * 比逐月查库 N 次快得多。
 */
export async function loadStorageBalanceSeries(
  months: number
): Promise<{ label: string; balance: number; gift: number }[]> {
  const logs = await prisma.balanceLog.findMany({
    select: {
      memberId: true,
      createdAt: true,
      balanceAfter: true,
      giftAmount: true,
    },
  });
  const rows: StorageLogRow[] = logs.map((l) => ({
    memberId: l.memberId,
    createdAt: l.createdAt,
    balanceAfter: l.balanceAfter / 100,
    giftDelta: l.giftAmount / 100,
  }));

  // 时点：近 N 个月末（含本月末）
  const points: { label: string; at: Date }[] = [];
  const now = new Date();
  for (let i = months - 1; i >= 0; i--) {
    // 时点取次月 1 日零点（代表上一个月月末余额）；标签要写「被统计的那个月」，
    // 不能直接取时点自身的月份，否则整条走势图标签会偏后一个月。
    const cutoff = new Date(now.getFullYear(), now.getMonth() + 1 - i, 1);
    const monthOfBalance = new Date(cutoff);
    monthOfBalance.setDate(0); // 回到上一个月最后一天
    points.push({
      label: `${monthOfBalance.getFullYear()}/${monthOfBalance.getMonth() + 1}`,
      at: cutoff,
    });
  }
  return computeStorageBalanceSeries(rows, points);
}

// ============ 导出商品销售汇总（按所选时间范围） ============

export async function getExportGoodsSummary(input?: DashboardRangeInput): Promise<ExportGoodsRow[]> {
  const { start, end } = resolveRange(input);
  const items = await prisma.orderItem.findMany({
    where: {
      kind: "PRODUCT",
      productId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
    select: {
      productId: true,
      quantity: true,
      refundedQuantity: true,
      paidAmount: true,
      refundedAmount: true,
      costPrice: true,
      product: { select: { name: true, barcode: true, costPrice: true } },
    },
  });
  // 净额口径：与看板「收入构成」「商品成本」同源。
  // 历史实现用折前 subtotal 且不扣退款，导出的数字与页面上的收入构成对不上。
  return computeGoodsExport(
    items.flatMap((it) =>
      it.product
        ? [
            {
              productId: it.productId,
              name: it.product.name,
              barcode: it.product.barcode,
              quantity: it.quantity,
              refundedQuantity: it.refundedQuantity,
              paidAmount: Number(it.paidAmount ?? 0),
              refundedAmount: Number(it.refundedAmount ?? 0),
              costPrice: it.costPrice === null ? null : Number(it.costPrice),
              currentCostPrice: Number(it.product.costPrice),
            },
          ]
        : []
    )
  );
}

// ============ 储值余额快照（时点回溯） ============

/**
 * 回溯「截止某时刻」的会员储值余额快照。
 *
 * 原理：`BalanceLog.balanceAfter` 记录**每次变动后的总余额**（单位：分），
 * 且四条余额变动路径（充值 / 消费 / 退款回补 / 退卡）都会写流水，
 * 因此「某会员在时点 T 的余额」= 该会员在 T 之前最后一条流水的 `balanceAfter`。
 * 赠送金同理：`Σ giftAmount` 即当前赠送金余额。
 *
 * @param cutoff 截止时刻（不含）
 */
export async function storageSnapshotAt(cutoff: Date): Promise<{
  balance: number;
  gift: number;
}> {
  const logs = await prisma.balanceLog.findMany({
    where: { createdAt: { lt: cutoff } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { memberId: true, balanceAfter: true, giftAmount: true },
  });
  let balanceCents = 0;
  let giftCents = 0;
  const seen = new Set<string>();
  for (const l of logs) {
    giftCents += l.giftAmount; // 累计赠送金（与顺序无关）
    if (seen.has(l.memberId)) continue;
    seen.add(l.memberId);
    balanceCents += l.balanceAfter; // 每个会员的最后一条
  }
  return { balance: balanceCents / 100, gift: giftCents / 100 };
}

// ============ 周期取数（看板与支出管理共用） ============

/**
 * 取周期内的订单行与费用（Decimal 已转 number）。
 *
 * 看板与支出管理都调用本函数取数，再交给 `@/lib/dashboard-core` 计算 ——
 * 两边因此既是**同一份数据**、也是**同一份口径**，数值必然逐项相等。
 */
export async function loadPeriodRows(start: Date, end: Date): Promise<{
  rows: PeriodOrderRow[];
  expenses: AggExpense[];
}> {
  const [orders, expenses] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: {
        id: true,
        actualAmount: true,
        refundedAmount: true,
        totalAmount: true,
        balanceAmount: true,
        createdAt: true,
        staffId: true,
        staff: { select: { name: true } },
        items: {
          select: {
            id: true,
            kind: true,
            name: true,
            quantity: true,
            refundedQuantity: true,
            subtotal: true,
            paidAmount: true,
            refundedAmount: true,
            costPrice: true,
            staffId: true,
            staff: { select: { name: true } },
            product: { select: { costPrice: true } },
            // 服务分类（分项均价按服务分类拆分）+ 提成规则快照（结算时冻结；无快照时回退服务当前值）
            commissionType: true,
            commissionRate: true,
            commissionFixed: true,
            service: {
              select: {
                category: { select: { name: true } },
                commissionType: true,
                commissionRate: true,
                commissionFixed: true,
              },
            },
          },
        },
      },
    }),
    prisma.expense.findMany({
      where: { occurredAt: { gte: start, lt: end } },
      select: { amount: true, category: true, occurredAt: true },
    }),
  ]);

  const rows: PeriodOrderRow[] = orders.map((o) => ({
    id: o.id,
    actualAmount: Number(o.actualAmount),
    refundedAmount: Number(o.refundedAmount),
    totalAmount: Number(o.totalAmount),
    balanceAmount: Number(o.balanceAmount),
    createdAt: o.createdAt,
    staffId: o.staffId,
    staffName: o.staff?.name ?? null,
    items: o.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      name: i.name,
      quantity: i.quantity,
      refundedQuantity: i.refundedQuantity,
      subtotal: Number(i.subtotal),
      paidAmount: Number(i.paidAmount),
      refundedAmount: Number(i.refundedAmount),
      costPrice: i.costPrice === null ? null : Number(i.costPrice),
      currentCostPrice:
        i.product?.costPrice === null || i.product?.costPrice === undefined
          ? null
          : Number(i.product.costPrice),
      staffId: i.staffId,
      staffName: i.staff?.name ?? null,
      serviceCategory: i.service?.category.name ?? null,
      commissionType: i.commissionType,
      commissionRate: i.commissionRate === null ? null : Number(i.commissionRate),
      commissionFixed: i.commissionFixed === null ? null : Number(i.commissionFixed),
      serviceCommissionType: i.service?.commissionType ?? null,
      serviceCommissionRate:
        i.service?.commissionRate === null || i.service?.commissionRate === undefined
          ? null
          : Number(i.service.commissionRate),
      serviceCommissionFixed:
        i.service?.commissionFixed === null || i.service?.commissionFixed === undefined
          ? null
          : Number(i.service.commissionFixed),
    })),
  }));

  const aggExpenses: AggExpense[] = expenses.map((e) => ({
    category: e.category,
    amount: Number(e.amount),
    occurredAt: e.occurredAt,
  }));

  return { rows, expenses: aggExpenses };
}

// ============ 周期度量（当前 / 环比 / 同比） ============

/** 一个统计周期的全部取数（订单、费用、支付、退款、储值、押金） */
async function loadPeriod(start: Date, end: Date) {
  const [period, payments, refunds, cardRefunds, depositIn, storageLogs] = await Promise.all([
    loadPeriodRows(start, end),
    // 支付流水：PaymentRecord 无自己的时间戳，按订单创建时间归属（结算与下单同时发生）。
    // 必须同时纳入 REFUNDED 订单：整单退完会把 order.status 置 REFUNDED，但当初的收款
    // 确实发生过，退款则由下方 RefundRecord 按退款时间扣减；只查 PAID 会把收款整笔漏掉，
    // 全额退款后现金净额会变成 −退款额 而不是 0。
    prisma.paymentRecord.findMany({
      where: {
        order: { status: { in: ["PAID", "REFUNDED"] }, createdAt: { gte: start, lt: end } },
      },
      select: {
        method: true,
        amount: true,
        order: { select: { createdAt: true } },
      },
    }),
    // 退款按退款发生时间归属（RefundRecord 有 createdAt）
    prisma.refundRecord.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { externalRefundAmount: true, balanceRefundAmount: true, createdAt: true },
    }),
    prisma.cardRefundLog.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { refundAmount: true, createdAt: true },
    }),
    // 本期收取的寄养押金（按入住时间归属；押金在入住时收、离店才生成 DEPOSIT 支付行）
    prisma.boarding.findMany({
      where: { checkInAt: { gte: start, lt: end } },
      select: { deposit: true, checkInAt: true },
    }),
    prisma.balanceLog.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { type: true, amount: true, giftAmount: true, createdAt: true },
    }),
  ]);
  // 归一化：支付流水没有自己的时间戳，按**订单创建时间**归属（结算与下单同时发生）
  const normalizedPayments = payments.map((p) => ({
    method: p.method as string,
    amount: p.amount,
    orderCreatedAt: p.order.createdAt,
  }));
  return {
    period,
    payments: normalizedPayments,
    refunds,
    cardRefunds,
    depositIn,
    storageLogs,
  };
}

/**
 * 计算一个周期的核心度量。
 *
 * 储值流水按类型分别聚合（BalanceLog.amount 的语义按类型而异，见 dashboard-core 注释）：
 *   RECHARGE → amount = 本金、giftAmount = 赠送（余额变动 = amount + giftAmount）
 *   CONSUME  → amount = **总扣减**（已含赠送核销）
 */
function periodMetrics(input: {
  period: { rows: PeriodOrderRow[]; expenses: AggExpense[] };
  payments: { method: string; amount: unknown; orderCreatedAt: Date }[];
  refunds: { externalRefundAmount: unknown; createdAt: Date }[];
  cardRefunds: { refundAmount: unknown; createdAt: Date }[];
  depositIn: { deposit: unknown; checkInAt: Date }[];
  storageLogs: { type: string; amount: number; giftAmount: number; createdAt: Date }[];
}): PeriodMetrics {
  const { revenue, expense, profit } = aggregatePeriod(
    input.period.rows,
    input.period.expenses
  );

  const sumLogs = (type: string, field: "amount" | "giftAmount" = "amount"): number =>
    input.storageLogs
      .filter((l) => l.type === type)
      .reduce((s, l) => s + l[field], 0) / 100;

  const cashRefund = input.refunds.reduce((s, r) => s + Number(r.externalRefundAmount), 0);
  const cardRefund = input.cardRefunds.reduce((s, r) => s + Number(r.refundAmount), 0);
  const depositCollected = input.depositIn.reduce((s, b) => s + Number(b.deposit), 0);

  const cash = computeCashPosition({
    payments: input.payments.map((p) => ({ method: p.method, amount: Number(p.amount) })),
    recharge: sumLogs("RECHARGE"),
    balanceConsume: -sumLogs("CONSUME"),
    depositCollected,
    cashRefund,
    cardRefund,
  });

  return {
    hasData:
      profit.orderCount > 0 ||
      profit.expense > 0 ||
      input.storageLogs.length > 0 ||
      input.depositIn.length > 0,
    revenue: profit.revenue,
    productCost: profit.productCost,
    expense: profit.expense,
    expenseExcludedPurchase: expense.excludedPurchase,
    costEstimated: profit.costEstimated,
    profit: profit.profit,
    grossMargin: profit.grossMargin,
    netMargin: profit.netMargin,
    expenseRate: profit.expenseRate,
    avgOrderValue: profit.avgOrderValue,
    serviceAvgValue: profit.serviceAvgValue,
    orderCount: profit.orderCount,
    serviceOrderCount: profit.serviceOrderCount,
    cashIn: cash.cashIn,
    externalCash: cash.externalCash,
    recharge: cash.recharge,
    depositCollected: cash.depositCollected,
    cashRefund: cash.cashRefund,
    balanceConsume: cash.balanceConsume,
    mix: revenue.mix,
  };
}

/**
 * 现金口径的桶内输入（供趋势序列分桶用）。
 *
 * 与 `computeCashPosition` 同一份口径：
 * - 支付流水按**订单创建时间**归属（PaymentRecord 无自己的时间戳）
 * - 充值按流水时间、押金按入住时间、退款按退款时间归属
 * - BALANCE / DEPOSIT 由 `buildCashTrend` 内部排除（口径在核心层统一）
 */
function cashTrendInput(period: {
  payments: { method: string; amount: unknown; orderCreatedAt: Date }[];
  refunds: { externalRefundAmount: unknown; createdAt: Date }[];
  cardRefunds: { refundAmount: unknown; createdAt: Date }[];
  depositIn: { deposit: unknown; checkInAt: Date }[];
  storageLogs: { type: string; amount: number; createdAt: Date }[];
}): AggCashInput {
  return {
    payments: period.payments.map((p) => ({
      method: p.method,
      amount: Number(p.amount),
      at: p.orderCreatedAt.getTime(),
    })),
    recharges: period.storageLogs
      .filter((l) => l.type === "RECHARGE")
      .map((l) => ({ amount: l.amount / 100, at: l.createdAt.getTime() })),
    deposits: period.depositIn.map((d) => ({
      amount: Number(d.deposit),
      at: d.checkInAt.getTime(),
    })),
    refunds: period.refunds.map((r) => ({
      amount: Number(r.externalRefundAmount),
      at: r.createdAt.getTime(),
    })),
    cardRefunds: period.cardRefunds.map((r) => ({
      amount: Number(r.refundAmount),
      at: r.createdAt.getTime(),
    })),
  };
}

// ============ 看板数据总装（按所选时间范围） ============

export async function getDashboardData(input?: DashboardRangeInput): Promise<DashboardData> {
  const { start, end, range } = resolveRange(input);
  const momRange = previousRange({ start, end, range });
  const yoyR = yoyRange({ start, end, range });

  const [
    current,
    mom,
    yoy,
    overview,
    memberLevels,
    topStored,
    serviceRanking,
    productRanking,
    stockWarnings,
    packageRates,
    newMembers,
    depositInHouse,
    openingSnapshot,
    closingSnapshot,
    customerOrders,
    soldPackages,
    productStock,
    storageSeries,
  ] = await Promise.all([
    loadPeriod(start, end),
    loadPeriod(momRange.start, momRange.end),
    loadPeriod(yoyR.start, yoyR.end),
    getTodayOverview(),
    getMemberLevelStats(),
    getTopStoredMembers(),
    getServiceRanking(start, end),
    getProductRanking(start, end),
    getStockWarnings(),
    getPackageRedemptionRate(),
    prisma.member.count({ where: { createdAt: { gte: start, lt: end } } }),
    // 在住寄养已收未结押金
    prisma.boarding.aggregate({
      where: { status: "CHECKED_IN" },
      _sum: { deposit: true },
    }),
    // 期初储值余额快照（区间开始前）
    storageSnapshotAt(start),
    // 期末储值余额快照（区间结束前）
    storageSnapshotAt(end),
    // 客户健康（复购率 / 贡献榜）
    loadCustomerOrders(start, end),
    // 次卡余量
    loadSoldPackages(),
    // 库存与滞销
    loadProductStock(start, end),
    // 储值余额月末走势（近 6 期）
    loadStorageBalanceSeries(6),
  ]);

  // ---- 调内核算口径（与支出管理完全同源） ----
  const { rows: paidOrders, expenses: aggExpenses } = current.period;
  const curMetrics = periodMetrics(current);
  const momMetrics = periodMetrics(mom);
  const yoyMetrics = periodMetrics(yoy);

  const sumLogs = (type: string, field: "amount" | "giftAmount" = "amount"): number =>
    current.storageLogs
      .filter((l) => l.type === type)
      .reduce((s, l) => s + l[field], 0) / 100;

  const storage = computeStoragePosition({
    openingBalance: openingSnapshot.balance,
    closingBalance: closingSnapshot.balance,
    principalBalance: closingSnapshot.balance - closingSnapshot.gift,
    giftBalance: closingSnapshot.gift,
    recharge: sumLogs("RECHARGE"),
    rechargeGift: sumLogs("RECHARGE", "giftAmount"),
    consume: -sumLogs("CONSUME"),
    refundBack: sumLogs("ORDER_REFUND"),
    cardRefund: -(sumLogs("REFUND_CARD") + sumLogs("REFUND_CARD", "giftAmount")),
    depositInHouse: Number(depositInHouse._sum.deposit ?? 0),
  });

  const cash = computeCashPosition({
    payments: current.payments.map((p) => ({ method: p.method, amount: Number(p.amount) })),
    recharge: sumLogs("RECHARGE"),
    balanceConsume: -sumLogs("CONSUME"),
    depositCollected: current.depositIn.reduce((s, b) => s + Number(b.deposit), 0),
    cashRefund: current.refunds.reduce((s, r) => s + Number(r.externalRefundAmount), 0),
    cardRefund: current.cardRefunds.reduce((s, r) => s + Number(r.refundAmount), 0),
  });

  // ---- 趋势：当前周期 + 五指标序列 ----
  const trendGranularity = trendGranularityFor(range.preset, range.days);
  // 当前周期（本月/本季/本年）趋势仅统计到今日，避免未来日期显示为 0
  const todayEnd = new Date(dayStart(new Date()).getTime() + 86400000);
  const trendEnd = end.getTime() < todayEnd.getTime() ? end : todayEnd;
  const trend = buildTrendSeries(
    paidOrders,
    aggExpenses,
    start,
    trendEnd,
    trendGranularity,
    cashTrendInput(current)
  );

  // ---- 对比周期的趋势序列（主图叠加对比线）----
  // ⚠️ 粒度必须与当期一致：按「第 N 天」位置对齐比较，
  // 当期按日、对比期按月就没有可比性。
  const momTrend = buildTrendSeries(
    mom.period.rows,
    mom.period.expenses,
    momRange.start,
    momRange.end,
    trendGranularity,
    cashTrendInput(mom)
  );
  const yoyTrend = buildTrendSeries(
    yoy.period.rows,
    yoy.period.expenses,
    yoyR.start,
    yoyR.end,
    trendGranularity,
    cashTrendInput(yoy)
  );

  // ---- 首屏 6 张 KPI 卡（环比 / 同比 / 迷你趋势 / 下钻）----
  const sparkOf = (key: keyof typeof trend): number[] =>
    (trend[key] ?? []).map((p) => p.value);
  // 趋势区间汇总：当前 / 环比 / 同比（无可比数据时为 null）
  const metricTotals = (m: PeriodMetrics) => ({
    revenue: m.revenue,
    gross: round2(m.revenue - m.productCost),
    grossMargin: m.grossMargin,
    orders: m.orderCount,
    aov: m.avgOrderValue,
    profit: m.profit,
    expenseRate: m.expenseRate,
    cash: m.cashIn,
  });
  const curT = metricTotals(curMetrics);
  const momT = metricTotals(momMetrics);
  const yoyT = metricTotals(yoyMetrics);
  const trendTotals: TrendTotals = {
    revenue: { current: curT.revenue, mom: momMetrics.hasData ? momT.revenue : null, yoy: yoyMetrics.hasData ? yoyT.revenue : null },
    gross: { current: curT.gross, mom: momMetrics.hasData ? momT.gross : null, yoy: yoyMetrics.hasData ? yoyT.gross : null },
    grossMargin: { current: curT.grossMargin, mom: momMetrics.hasData ? momT.grossMargin : null, yoy: yoyMetrics.hasData ? yoyT.grossMargin : null },
    orders: { current: curT.orders, mom: momMetrics.hasData ? momT.orders : null, yoy: yoyMetrics.hasData ? yoyT.orders : null },
    aov: { current: curT.aov, mom: momMetrics.hasData ? momT.aov : null, yoy: yoyMetrics.hasData ? yoyT.aov : null },
    profit: { current: curT.profit, mom: momMetrics.hasData ? momT.profit : null, yoy: yoyMetrics.hasData ? yoyT.profit : null },
    expenseRate: {
      current: curT.expenseRate,
      mom: momMetrics.hasData ? momT.expenseRate : null,
      yoy: yoyMetrics.hasData ? yoyT.expenseRate : null,
    },
    cash: { current: curT.cash, mom: momMetrics.hasData ? momT.cash : null, yoy: yoyMetrics.hasData ? yoyT.cash : null },
  };

  // ---- 收入与成本归因（S3 / S4）----
  const { expense: expenseAgg } = aggregatePeriod(paidOrders, aggExpenses);
  const unitPriceSources: UnitPriceSource[] = [];
  for (const o of paidOrders) {
    if (o.refundedAmount >= o.totalAmount) continue;
    for (const i of o.items) {
      const net = i.paidAmount - i.refundedAmount;
      // 金额与数量都要取净额：只净金额、数量用毛量会把部分退款后的均价拉低
      const netQty = Math.max(0, i.quantity - i.refundedQuantity);
      if (net <= 0 || netQty <= 0) continue;
      const group =
        i.kind === "SERVICE"
          ? i.serviceCategory ?? "其他服务"
          : i.kind === "PRODUCT"
            ? "用品零售"
            : i.kind === "BOARDING_FEE"
              ? "寄养"
              : "套餐";
      unitPriceSources.push({ group, groupKind: i.kind, amount: net, quantity: netQty });
    }
  }
  const unitPrices = computeUnitPrices(unitPriceSources);
  const fixedCost = fixedExpense(expenseAgg);
  const breakEven = computeBreakEven({
    revenue: curMetrics.revenue,
    grossMargin: curMetrics.grossMargin,
    fixedCost,
  });
  const finance: DashboardFinance = {
    mix: curMetrics.mix,
    serviceRatio: serviceRatio(curMetrics.mix, curMetrics.revenue),
    unitPrices,
    waterfall: buildProfitWaterfall({
      revenue: curMetrics.revenue,
      productCost: curMetrics.productCost,
      expense: curMetrics.expense,
    }),
    expenseByCategory: expenseAgg.byCategory.map((c) => ({
      category: c.category,
      amount: c.amount,
      ratio: curMetrics.revenue > 0 ? round4(c.amount / curMetrics.revenue) : 0,
      fixed: FIXED_EXPENSE_CATEGORIES.includes(c.category),
      countsInProfit: c.category !== PURCHASE_CATEGORY,
    })),
    expenseTotal: curMetrics.expense,
    expenseGrossTotal: expenseAgg.grossTotal,
    fixedCost,
    expenseRateTrend: trend.expenseRate,
    breakEvenRevenue: breakEven.breakEvenRevenue,
    safetyRatio: breakEven.safetyRatio,
  };

  const kpis = buildKpis({
    current: curMetrics,
    mom: momMetrics,
    yoy: yoyMetrics,
    momLabel: MOM_LABEL[range.preset],
    yoyLabel: YOY_LABEL,
    sparks: {
      revenue: sparkOf("revenue"),
      cashIn: sparkOf("cash"),
      orders: sparkOf("orders"),
      aov: sparkOf("aov"),
      grossMargin: sparkOf("grossMargin"),
      profit: sparkOf("profit"),
    },
    drills: {
      revenue: curMetrics.mix.map((m) => ({ label: m.label, value: `¥${m.value.toLocaleString("zh-CN")}` })),
      cashIn: [
        { label: "外部现金", value: `¥${curMetrics.externalCash.toLocaleString("zh-CN")}` },
        { label: "储值充值", value: `¥${curMetrics.recharge.toLocaleString("zh-CN")}` },
        { label: "收取押金", value: `¥${curMetrics.depositCollected.toLocaleString("zh-CN")}` },
        { label: "现金退款", value: `−¥${curMetrics.cashRefund.toLocaleString("zh-CN")}` },
      ],
      orders: [
        { label: "含服务条目", value: `${curMetrics.serviceOrderCount} 单` },
        { label: "纯商品/其他", value: `${curMetrics.orderCount - curMetrics.serviceOrderCount} 单` },
        { label: "有效订单", value: `${curMetrics.orderCount} 单` },
      ],
      aov: [
        { label: "服务单均实收", value: `¥${curMetrics.serviceAvgValue.toLocaleString("zh-CN")}` },
        { label: "全口径客单价", value: `¥${curMetrics.avgOrderValue.toLocaleString("zh-CN")}` },
      ],
      grossMargin: [
        { label: "毛利额", value: `¥${round2(curMetrics.revenue - curMetrics.productCost).toLocaleString("zh-CN")}` },
        { label: "商品成本", value: `¥${curMetrics.productCost.toLocaleString("zh-CN")}` },
        { label: "成本估算", value: curMetrics.costEstimated ? "含按当前进价估算" : "无" },
      ],
      profit: [
        { label: "营业额", value: `¥${curMetrics.revenue.toLocaleString("zh-CN")}` },
        { label: "商品成本", value: `−¥${curMetrics.productCost.toLocaleString("zh-CN")}` },
        { label: "期间费用", value: `−¥${curMetrics.expense.toLocaleString("zh-CN")}` },
        { label: "费用率", value: `${(curMetrics.expenseRate * 100).toFixed(1)}%` },
      ],
    },
  });

  // ---- 员工提成：统一走 @/lib/commission 内核（与「员工提成」页同一份实现） ----
  const commissionSources: CommissionSourceItem[] = [];
  for (const o of paidOrders) {
    // 有效订单：未全额退款（部分退款订单仍有效，条目级再按净额扣减）
    if (o.refundedAmount >= o.totalAmount) continue;
    for (const i of o.items) {
      commissionSources.push({
        orderItemId: i.id,
        orderId: o.id,
        orderNo: "",
        occurredAt: o.createdAt.toISOString(),
        memberName: null,
        kind: i.kind,
        quantity: i.quantity,
        refundedQuantity: i.refundedQuantity,
        unitPrice: i.subtotal / Math.max(1, i.quantity),
        paidAmount: i.paidAmount,
        refundedAmount: i.refundedAmount,
        itemStaffId: i.staffId,
        itemStaffName: i.staffName,
        orderStaffId: o.staffId,
        orderStaffName: o.staffName,
        serviceName: i.name,
        snapshot:
          i.commissionType === null
            ? null
            : {
                type: i.commissionType as "FIXED" | "PERCENT",
                rate: i.commissionRate,
                fixed: i.commissionFixed,
              },
        current:
          i.serviceCommissionType === null
            ? null
            : {
                type: i.serviceCommissionType,
                rate: i.serviceCommissionRate,
                fixed: i.serviceCommissionFixed,
              },
      });
    }
  }
  const commissionResult = computeCommission(commissionSources);
  // 看板只展示「已分配到员工」的提成行；未归属（老板自单）在提成页单列说明
  const commission: CommissionSummary[] = commissionResult.byStaff
    .filter((r) => !r.unassigned)
    .map((r) => ({
      staffId: r.staffId as string,
      staffName: r.staffName,
      serviceCount: r.serviceCount,
      revenue: r.revenue,
      commission: r.commission,
    }));
  const commissionTotal = commissionResult.totals.commission;

  // ---- 储值健康度（S5-0）----
  // 负债覆盖月数 = 未结负债 ÷ 上期固定费用（月）。
  // ⚠️ 固定费用是「期间」口径，要按周期长度折算成月，否则本月与本季不可比。
  const periodMonths = Math.max(1, range.days / 30.44);
  const monthlyFixedCost = fixedCost / periodMonths;
  const storageHealth: StorageHealth = {
    balance: storage.balance,
    principalBalance: storage.principalBalance,
    giftBalance: storage.giftBalance,
    giftRatio: storage.giftRatio,
    balanceDeltaPct: storage.balanceDeltaPct,
    consumeRate: storage.consumeRate,
    balanceSeries: storageSeries,
    scissors: storage.scissors,
    recharge: sumLogs("RECHARGE"),
    rechargeGift: storage.rechargeGift,
    consume: -sumLogs("CONSUME"),
    depositInHouse: storage.depositInHouse,
    unpaidLiability: storage.unpaidLiability,
    coverageMonths:
      monthlyFixedCost > 0 ? round2(storage.unpaidLiability / monthlyFixedCost) : null,
  };

  // ---- 客户健康（S5）----
  const customerHealth = computeCustomerHealth({
    current: customerOrders.current,
    history: customerOrders.history,
    periodStart: start,
    repeatWindowDays: REPEAT_WINDOW_DAYS,
    memberInfo: customerOrders.memberInfo,
  });

  // ---- 次卡余量（S5）----
  const packageBalance = computePackageBalance(soldPackages);

  // ---- 人效（S6）----
  // 有成交员工数：提成内核里"已分配到员工"的行数（不含老板自单的未归属行）
  const staffCount = commissionResult.byStaff.filter((r) => !r.unassigned).length;
  const staffEfficiency = computeStaffEfficiency({
    staffCount,
    revenue: curMetrics.revenue,
    orderCount: curMetrics.orderCount,
    serviceOrderCount: curMetrics.serviceOrderCount,
    serviceRevenue: commissionResult.totals.revenue,
    commission: commissionTotal,
  });

  // ---- 运营健康（S7）----
  const opsHealth = computeOpsHealth(productStock);

  return {
    range,
    overview,
    profit: {
      revenue: curMetrics.revenue,
      revenueGross: profitGross(paidOrders),
      refunded: profitRefunded(paidOrders),
      productCost: curMetrics.productCost,
      costEstimated: curMetrics.costEstimated,
      expense: curMetrics.expense,
      expenseExcludedPurchase: curMetrics.expenseExcludedPurchase,
      expenseRate: curMetrics.expenseRate,
      profit: curMetrics.profit,
      avgOrderValue: curMetrics.avgOrderValue,
      serviceAvgValue: curMetrics.serviceAvgValue,
      grossMargin: curMetrics.grossMargin,
      netMargin: curMetrics.netMargin,
      orderCount: curMetrics.orderCount,
      serviceOrderCount: curMetrics.serviceOrderCount,
    },
    cash,
    storage,
    kpis,
    trend,
    trendCompare: { mom: momTrend, yoy: yoyTrend },
    trendTotals,
    finance,
    storageHealth,
    customerHealth,
    packageBalance,
    staffEfficiency,
    opsHealth,
    trendGranularity,
    revenueMix: curMetrics.mix,
    memberLevels,
    newMembers,
    // BalanceLog.amount 为分，转元
    storageTotal: round2(sumLogs("RECHARGE")),
    orderCount: curMetrics.orderCount,
    topStored,
    serviceRanking,
    productRanking,
    stockWarnings,
    packageRates,
    commission,
    commissionTotal: round2(commissionTotal),
  };
}

/** 交易额（退款前） */
function profitGross(rows: PeriodOrderRow[]): number {
  let sum = 0;
  for (const o of rows) {
    if (o.refundedAmount >= o.totalAmount) continue;
    sum += o.actualAmount;
  }
  return round2(sum);
}

/** 本期退款合计 */
function profitRefunded(rows: PeriodOrderRow[]): number {
  let sum = 0;
  for (const o of rows) {
    if (o.refundedAmount >= o.totalAmount) continue;
    sum += o.refundedAmount;
  }
  return round2(sum);
}

// 供其他模块复用的类型（薄导出，避免调用方直接依赖内核实现细节）
export type { AggExpense, AggItem, AggOrder, PeriodOrderRow } from "@/lib/dashboard-core";
export type { DashboardRange, TrendGranularity };
