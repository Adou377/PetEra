import "server-only";

import { prisma } from "@/lib/prisma";
import { deriveLevel } from "@/lib/member-level";
import { expiringSoonPoints } from "@/lib/points";

// 经营数据看板聚合（设计文档 §3.8）
// 全部在 JS 侧聚合（Decimal → Number），金额输出为元（number）

// 自然日 0 点
function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// 本地自然日键（yyyy-MM-dd），避免 toISOString 的 UTC 日期偏移导致跨日错位
function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 近 n 个自然日数组（含今天）
function recentDays(n: number): Date[] {
  const days: Date[] = [];
  const today = dayStart(new Date());
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    days.push(d);
  }
  return days;
}

// ============ 实时概览 ============

export type TodayOverview = {
  todayRevenue: number; // 今日营收（元）
  todayOrders: number; // 今日客流量（含服务条目的订单数）
  boardingOccupancy: number; // 寄养占用率 0-100
  stockWarning: number; // 库存预警商品数
  expiryWarning: number; // P1-B：临期/过期商品数（任一批次 ≤90 天或已过期）
};

export async function getTodayOverview(): Promise<TodayOverview> {
  const start = dayStart(new Date());
  const end = new Date(start.getTime() + 86400000);

  const [paidOrders, cages, products] = await Promise.all([
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: { actualAmount: true, items: { select: { kind: true } } },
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

  const todayRevenue = paidOrders.reduce((s, o) => s + Number(o.actualAmount), 0);
  const todayOrders = paidOrders.filter((o) =>
    o.items.some((i) => i.kind === "SERVICE")
  ).length;

  const totalCages = cages.length;
  const occupied = cages.filter((c) => c.status === "OCCUPIED").length;
  const boardingOccupancy = totalCages
    ? Math.round((occupied / totalCages) * 100)
    : 0;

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

  return { todayRevenue, todayOrders, boardingOccupancy, stockWarning, expiryWarning };
}

// ============ 趋势 ============

export type TrendPoint = { label: string; value: number };

export async function getRevenueTrend(days: number): Promise<TrendPoint[]> {
  const start = dayStart(new Date());
  start.setDate(start.getDate() - (days - 1));
  const end = new Date(start.getTime() + days * 86400000);

  const orders = await prisma.order.findMany({
    where: { status: "PAID", createdAt: { gte: start, lt: end } },
    select: { actualAmount: true, createdAt: true },
  });

  const buckets = new Map<string, number>();
  for (const d of recentDays(days)) {
    buckets.set(dateKey(d), 0);
  }
  for (const o of orders) {
    const key = dateKey(o.createdAt);
    if (buckets.has(key)) {
      buckets.set(key, buckets.get(key)! + Number(o.actualAmount));
    }
  }

  return recentDays(days).map((d) => ({
    label: `${d.getMonth() + 1}/${d.getDate()}`,
    value: Math.round(buckets.get(dateKey(d)) ?? 0),
  }));
}

// ============ 收入占比（服务/商品/寄养） ============

export type RevenueMix = { label: string; value: number }[];

export async function getRevenueMix(days: number): Promise<RevenueMix> {
  const start = dayStart(new Date());
  start.setDate(start.getDate() - (days - 1));

  const orderItems = await prisma.orderItem.findMany({
    where: { order: { status: "PAID", createdAt: { gte: start } } },
    select: { kind: true, subtotal: true },
  });

  const totals = {
    服务: 0,
    商品: 0,
    寄养: 0,
    套餐: 0,
  };
  for (const item of orderItems) {
    const v = Number(item.subtotal);
    if (item.kind === "SERVICE") totals.服务 += v;
    else if (item.kind === "PRODUCT") totals.商品 += v;
    else if (item.kind === "BOARDING_FEE") totals.寄养 += v;
    else if (item.kind === "PACKAGE") totals.套餐 += v;
    // PACKAGE_REDEMPTION 核销不计费（subtotal 为 0），自然忽略
  }

  return Object.entries(totals)
    .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }))
    .filter((x) => x.value > 0);
}

// ============ 会员分析 ============

export type LevelStat = { label: string; count: number };

export async function getMemberLevelStats(): Promise<LevelStat[]> {
  const members = await prisma.member.findMany({ select: { growthValue: true } });
  const buckets = new Map<string, number>();
  for (const m of members) {
    const label = deriveLevel(m.growthValue).label;
    buckets.set(label, (buckets.get(label) ?? 0) + 1);
  }
  const order = ["普通会员", "银卡会员", "金卡会员", "钻石会员"];
  return order
    .filter((label) => buckets.has(label))
    .map((label) => ({ label, count: buckets.get(label)! }));
}

export async function getMonthlyNewMembers(): Promise<number> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return prisma.member.count({ where: { createdAt: { gte: monthStart } } });
}

// 储值金额 Top10 会员（按 STORAGE 成长值日志聚合，储值 1:1 计成长值）
export type TopStorageMember = {
  name: string;
  phone: string;
  total: number; // 累计储值（元）
};

export async function getTopStoredMembers(limit = 10): Promise<TopStorageMember[]> {
  const logs = await prisma.growthLog.findMany({
    where: { type: "EARN", source: "STORAGE" },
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
    .map(([id, total]) => ({
      name: info.get(id)?.name ?? "未知",
      phone: info.get(id)?.phone ?? "",
      total,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

// ============ 商品/服务排行 ============

export type SalesRankItem = {
  id: string;
  name: string;
  quantity: number;
};

export async function getServiceRanking(limit = 5): Promise<SalesRankItem[]> {
  const grouped = await prisma.orderItem.groupBy({
    by: ["serviceId"],
    where: { serviceId: { not: null }, order: { status: "PAID" } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: limit,
  });
  const ids = grouped.map((g) => g.serviceId).filter(Boolean) as string[];
  const services = await prisma.service.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(services.map((s) => [s.id, s.name]));
  return grouped.map((g) => ({
    id: g.serviceId ?? "",
    name: nameMap.get(g.serviceId ?? "") ?? "未知",
    quantity: g._sum.quantity ?? 0,
  }));
}

export async function getProductRanking(limit = 5): Promise<SalesRankItem[]> {
  const grouped = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: { productId: { not: null }, order: { status: "PAID" } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: limit,
  });
  const ids = grouped.map((g) => g.productId).filter(Boolean) as string[];
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(products.map((p) => [p.id, p.name]));
  return grouped.map((g) => ({
    id: g.productId ?? "",
    name: nameMap.get(g.productId ?? "") ?? "未知",
    quantity: g._sum.quantity ?? 0,
  }));
}

export type StockWarningItem = {
  id: string;
  name: string;
  stock: number;
  threshold: number;
};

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

export type PackageRedemptionStat = {
  name: string;
  sold: number;
  redeemed: number;
  rate: number; // 0-100
};

export async function getPackageRedemptionRate(): Promise<PackageRedemptionStat[]> {
  const packageTypes = await prisma.packageType.findMany({
    select: {
      id: true,
      name: true,
      _count: { select: { packages: true } },
    },
  });
  const redeemed = await prisma.packageRedemption.groupBy({
    by: ["packageId"],
    _sum: { quantity: true },
  });
  const pkgs = await prisma.package.findMany({
    select: { id: true, packageTypeId: true },
  });
  const typeOfPkg = new Map(pkgs.map((p) => [p.id, p.packageTypeId]));
  const redeemedByType = new Map<string, number>();
  for (const r of redeemed) {
    const typeId = typeOfPkg.get(r.packageId);
    if (typeId) {
      redeemedByType.set(
        typeId,
        (redeemedByType.get(typeId) ?? 0) + (r._sum.quantity ?? 0)
      );
    }
  }
  return packageTypes
    .filter((pt) => pt._count.packages > 0)
    .map((pt) => {
      const sold = pt._count.packages;
      const redeemed = redeemedByType.get(pt.id) ?? 0;
      return {
        name: pt.name,
        sold,
        redeemed,
        rate: Math.round((redeemed / sold) * 100),
      };
    });
}

// ============ 积分兑换报表 ============

export type PointsReport = {
  totalRedemptions: number; // 兑换单数
  totalPointsSpent: number; // 总消耗积分
  expiringSoon: number; // 全店 30 天内即将过期积分
};

export async function getPointsReport(): Promise<PointsReport> {
  const [totalRedemptions, agg, batches] = await Promise.all([
    prisma.pointsRedemption.count({ where: { status: "COMPLETED" } }),
    prisma.pointsRedemption.aggregate({
      where: { status: "COMPLETED" },
      _sum: { totalPoints: true },
    }),
    prisma.pointsBatch.findMany({
      where: { remainingPoints: { gt: 0 } },
      select: { remainingPoints: true, expiresAt: true },
    }),
  ]);
  return {
    totalRedemptions,
    totalPointsSpent: agg._sum.totalPoints ?? 0,
    expiringSoon: expiringSoonPoints(
      batches.map((b) => ({ remainingPoints: b.remainingPoints, expiresAt: b.expiresAt }))
    ),
  };
}

// ============ 员工提成（设计文档 §3.2/§3.9） ============

export type CommissionSummary = {
  staffId: string;
  staffName: string;
  serviceCount: number; // 服务单数
  revenue: number; // 服务实收合计（元）
  commission: number; // 提成合计（元）
};

// 按员工聚合已支付订单中的 SERVICE 行：
// FIXED = commissionFixed × quantity；PERCENT = subtotal × commissionRate
export async function getCommissionSummary(days = 30): Promise<CommissionSummary[]> {
  const start = dayStart(new Date());
  start.setDate(start.getDate() - (days - 1));

  const items = await prisma.orderItem.findMany({
    where: {
      kind: "SERVICE",
      serviceId: { not: null },
      order: { status: "PAID", createdAt: { gte: start } },
    },
    select: {
      quantity: true,
      subtotal: true,
      service: {
        select: {
          commissionType: true,
          commissionRate: true,
          commissionFixed: true,
        },
      },
      order: { select: { staffId: true, staff: { select: { name: true } } } },
    },
  });

  const buckets = new Map<
    string,
    { name: string; serviceCount: number; revenue: number; commission: number }
  >();

  for (const item of items) {
    const staffId = item.order.staffId;
    if (!staffId) continue;
    const svc = item.service;
    if (!svc) continue;

    const bucket =
      buckets.get(staffId) ?? {
        name: item.order.staff?.name ?? "未知",
        serviceCount: 0,
        revenue: 0,
        commission: 0,
      };
    bucket.serviceCount += item.quantity;
    bucket.revenue += Number(item.subtotal);

    if (svc.commissionType === "FIXED" && svc.commissionFixed !== null) {
      bucket.commission += Number(svc.commissionFixed) * item.quantity;
    } else if (svc.commissionType === "PERCENT" && svc.commissionRate !== null) {
      bucket.commission += Number(item.subtotal) * (Number(svc.commissionRate) / 100);
    }

    buckets.set(staffId, bucket);
  }

  return [...buckets.entries()]
    .map(([staffId, b]) => ({
      staffId,
      staffName: b.name,
      serviceCount: b.serviceCount,
      revenue: Math.round(b.revenue * 100) / 100,
      commission: Math.round(b.commission * 100) / 100,
    }))
    .sort((a, b) => b.commission - a.commission);
}

// ============ P1-F：经营周报（近 7 天，按需生成不落库） ============

export type WeeklyReport = {
  startLabel: string; // yyyy-MM-dd
  endLabel: string;
  revenue: number; // 实收
  orderCount: number; // 订单数（status=PAID 且未全额退款）
  orderTotal: number; // 订单数（含已退，展示用）
  serviceOrderCount: number; // 含服务条目的订单数
  avgOrderValue: number; // 客单价
  mix: RevenueMix;
  topServices: SalesRankItem[];
  topProducts: SalesRankItem[];
  newMembers: number; // 新增会员数
  storageTotal: number; // 储值总额（元）
  pointsRedemptions: number; // 积分兑换单数
  stockWarningCount: number; // 库存预警商品数
  expiryWarningCount: number; // 临期/过期商品数
  commissionTotal: number; // 提成合计（元）
  // P1-C：利润指标（口径同财务报表）
  productCost: number;
  expense: number;
  profit: number;
  costEstimated: boolean;
};

export async function getWeeklyReport(): Promise<WeeklyReport> {
  const end = dayStart(new Date());
  end.setDate(end.getDate() + 1);
  const start = new Date(end);
  start.setDate(start.getDate() - 7);
  const now = dayStart(new Date());

  const [paidOrders, items, newMembers, storageLogs, redemptions, products, expenses, commissionItems, _batches] =
    await Promise.all([
      // 已支付订单（含 items，用于客单价/占比/利润成本）
      prisma.order.findMany({
        where: { status: "PAID", createdAt: { gte: start, lt: end } },
        select: {
          actualAmount: true,
          refundedAmount: true,
          totalAmount: true,
          items: { select: { kind: true, quantity: true, subtotal: true, costPrice: true, product: { select: { costPrice: true } } } },
        },
      }),
      prisma.orderItem.findMany({
        where: { kind: "PRODUCT", order: { status: "PAID", createdAt: { gte: start, lt: end } } },
        select: { quantity: true, costPrice: true, product: { select: { costPrice: true } } },
      }),
      prisma.member.count({ where: { createdAt: { gte: start, lt: end } } }),
      prisma.growthLog.findMany({
        where: { source: "STORAGE", type: "EARN", createdAt: { gte: start, lt: end } },
        select: { amount: true },
      }),
      prisma.pointsRedemption.count({ where: { status: "COMPLETED", createdAt: { gte: start, lt: end } } }),
      prisma.product.findMany({
        select: { stock: true, warningThreshold: true, batches: { select: { expiryDate: true } } },
      }),
      prisma.expense.findMany({ where: { occurredAt: { gte: start, lt: end } }, select: { amount: true } }),
      // 提成（FIXED/PERCENT）
      prisma.orderItem.findMany({
        where: {
          kind: "SERVICE",
          serviceId: { not: null },
          order: { status: "PAID", createdAt: { gte: start, lt: end } },
        },
        select: {
          quantity: true,
          subtotal: true,
          service: { select: { commissionType: true, commissionRate: true, commissionFixed: true } },
        },
      }),
      prisma.productBatch.findMany({ select: { expiryDate: true } }),
    ]);

  const validOrders = paidOrders.filter((o) => Number(o.refundedAmount) < Number(o.totalAmount));
  const revenue = validOrders.reduce((s, o) => s + Number(o.actualAmount), 0);
  const serviceOrderCount = validOrders.filter((o) => o.items.some((i) => i.kind === "SERVICE")).length;
  const avgOrderValue = serviceOrderCount > 0 ? revenue / serviceOrderCount : 0;

  // 收入占比
  const mixTotals = { 服务: 0, 商品: 0, 寄养: 0, 套餐: 0 };
  for (const o of validOrders) {
    for (const i of o.items) {
      const v = Number(i.subtotal);
      if (i.kind === "SERVICE") mixTotals.服务 += v;
      else if (i.kind === "PRODUCT") mixTotals.商品 += v;
      else if (i.kind === "BOARDING_FEE") mixTotals.寄养 += v;
      else if (i.kind === "PACKAGE") mixTotals.套餐 += v;
    }
  }
  const mix: RevenueMix = Object.entries(mixTotals)
    .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }))
    .filter((x) => x.value > 0);

  // 商品成本（costPrice 快照优先；null → 当前进价估算）
  let productCost = 0;
  let costEstimated = false;
  for (const it of items) {
    let unit = it.costPrice;
    if (unit === null) {
      unit = it.product?.costPrice ?? null;
      if (unit !== null) costEstimated = true;
    }
    if (unit !== null) productCost += Number(unit) * it.quantity;
  }
  const expense = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const profit = revenue - productCost - expense;

  // 提成合计
  let commissionTotal = 0;
  for (const it of commissionItems) {
    const svc = it.service;
    if (!svc) continue;
    if (svc.commissionType === "FIXED" && svc.commissionFixed !== null) {
      commissionTotal += Number(svc.commissionFixed) * it.quantity;
    } else if (svc.commissionType === "PERCENT" && svc.commissionRate !== null) {
      commissionTotal += Number(it.subtotal) * (Number(svc.commissionRate) / 100);
    }
  }

  const stockWarningCount = products.filter(
    (p) => p.stock <= p.warningThreshold && p.warningThreshold > 0
  ).length;
  const nowMs = now.getTime();
  const expiryWarningCount = products.filter((p) =>
    p.batches.some((b) => b.expiryDate && b.expiryDate.getTime() - nowMs <= 90 * 86400000)
  ).length;

  return {
    startLabel: start.toISOString().slice(0, 10),
    endLabel: end.toISOString().slice(0, 10),
    revenue: Math.round(revenue * 100) / 100,
    orderCount: validOrders.length,
    orderTotal: paidOrders.length,
    serviceOrderCount,
    avgOrderValue: Math.round(avgOrderValue * 100) / 100,
    mix,
    topServices: await getServiceRanking(5),
    topProducts: await getProductRanking(5),
    newMembers,
    storageTotal: Math.round(storageLogs.reduce((s, l) => s + l.amount, 0) * 100) / 100,
    pointsRedemptions: redemptions,
    stockWarningCount,
    expiryWarningCount,
    commissionTotal: Math.round(commissionTotal * 100) / 100,
    productCost: Math.round(productCost * 100) / 100,
    expense: Math.round(expense * 100) / 100,
    profit: Math.round(profit * 100) / 100,
    costEstimated,
  };
}

// ============ P1-F：导出商品销售汇总（近 7 天 / 全量） ============

export type ExportGoodsRow = {
  name: string;
  barcode: string | null;
  quantity: number;
  sales: number; // 金额（元）
  cost: number; // 成本（元，快照优先/当前进价估算）
  grossProfit: number;
};

export async function getExportGoodsSummary(days = 7): Promise<ExportGoodsRow[]> {
  const end = dayStart(new Date());
  end.setDate(end.getDate() + 1);
  const start = new Date(end);
  start.setDate(start.getDate() - days);

  const items = await prisma.orderItem.findMany({
    where: { kind: "PRODUCT", productId: { not: null }, order: { status: "PAID", createdAt: { gte: start, lt: end } } },
    select: {
      productId: true,
      quantity: true,
      subtotal: true,
      costPrice: true,
      product: { select: { name: true, barcode: true, costPrice: true } },
    },
  });
  const buckets = new Map<string, { name: string; barcode: string | null; quantity: number; sales: number; cost: number }>();
  for (const it of items) {
    if (!it.product) continue;
    const key = it.productId!;
    const b = buckets.get(key) ?? {
      name: it.product.name,
      barcode: it.product.barcode,
      quantity: 0,
      sales: 0,
      cost: 0,
    };
    b.quantity += it.quantity;
    b.sales += Number(it.subtotal);
    const unit = it.costPrice ?? it.product.costPrice;
    if (unit !== null) b.cost += Number(unit) * it.quantity;
    buckets.set(key, b);
  }
  return [...buckets.values()]
    .map((b) => ({
      ...b,
      sales: Math.round(b.sales * 100) / 100,
      cost: Math.round(b.cost * 100) / 100,
      grossProfit: Math.round((b.sales - b.cost) * 100) / 100,
    }))
    .sort((a, b) => b.sales - a.sales);
}

// ============ 看板数据总装 ============

export type DashboardData = {
  overview: TodayOverview;
  revenueTrend7: TrendPoint[];
  revenueTrend30: TrendPoint[];
  revenueMix: RevenueMix;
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

export async function getDashboardData(): Promise<DashboardData> {
  const [overview, revenueTrend7, revenueTrend30, revenueMix, memberLevels, monthlyNewMembers, topStored, serviceRanking, productRanking, stockWarnings, packageRates, pointsReport, commission] =
    await Promise.all([
      getTodayOverview(),
      getRevenueTrend(7),
      getRevenueTrend(30),
      getRevenueMix(30),
      getMemberLevelStats(),
      getMonthlyNewMembers(),
      getTopStoredMembers(),
      getServiceRanking(),
      getProductRanking(),
      getStockWarnings(),
      getPackageRedemptionRate(),
      getPointsReport(),
      getCommissionSummary(30),
    ]);
  return {
    overview,
    revenueTrend7,
    revenueTrend30,
    revenueMix,
    memberLevels,
    monthlyNewMembers,
    topStored,
    serviceRanking,
    productRanking,
    stockWarnings,
    packageRates,
    pointsReport,
    commission,
  };
}
