import "server-only";

import { prisma } from "@/lib/prisma";
import { getLevelByKey, resolveLevels } from "@/lib/member-level";
import type {
  CommissionSummary,
  DashboardData,
  DashboardProfit,
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
  ExportGoodsRow,
  LevelStat,
  PackageRedemptionStat,
  RevenueMixPoint,
  SalesRankItem,
  StockWarningItem,
  TodayOverview,
  TopStorageMember,
  TrendGranularity,
  TrendPoint,
} from "@/lib/contract/dashboard";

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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ============ 时间范围解析（自然周期：本月/上月/本季度/本年/指定月份/自定义） ============

// 自定义区间最长跨度（自然日）
const MAX_CUSTOM_DAYS = 366;

function isRangePreset(value: unknown): value is DashboardRangePreset {
  return (
    value === "thisMonth" ||
    value === "lastMonth" ||
    value === "thisQuarter" ||
    value === "thisYear" ||
    value === "month" ||
    value === "custom"
  );
}

// 解析 yyyy-MM-dd 为本地自然日 0 点；非法日期返回 null
function parseDateLabel(value: string | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

// 解析 yyyy-MM；非法月份返回 null
function parseMonthLabel(value: string | undefined): { y: number; m0: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const m0 = Number(m[2]) - 1;
  if (m0 < 0 || m0 > 11) return null;
  return { y, m0 };
}

// 自然月信息：start 含、end 不含（次月 1 日 0 点）、lastDay 为当月最后一天
function monthMeta(y: number, m0: number) {
  const start = new Date(y, m0, 1);
  const end = new Date(y, m0 + 1, 1);
  const lastDay = new Date(y, m0 + 1, 0);
  const days = lastDay.getDate();
  return { start, end, lastDay, days, periodLabel: `${y}年${m0 + 1}月` };
}

export function resolveDashboardRange(input?: DashboardRangeInput): {
  start: Date; // 含（自然日 0 点）
  end: Date; // 不含（结束日次日 0 点）
  range: DashboardRange;
} {
  const rawPreset = input?.preset;
  const preset: DashboardRangePreset = isRangePreset(rawPreset) ? rawPreset : "thisMonth";
  const today = dayStart(new Date());

  if (preset === "custom") {
    const start = parseDateLabel(input?.start);
    const endDay = parseDateLabel(input?.end);
    if (!start || !endDay) throw new Error("请选择完整的开始和结束日期");
    if (start.getTime() > endDay.getTime()) throw new Error("开始日期不能晚于结束日期");
    const days = Math.round((endDay.getTime() - start.getTime()) / 86400000) + 1;
    if (days > MAX_CUSTOM_DAYS) throw new Error(`自定义区间最长支持 ${MAX_CUSTOM_DAYS} 天`);
    const end = new Date(endDay);
    end.setDate(end.getDate() + 1);
    return {
      start,
      end,
      range: {
        preset,
        label: "自定义区间",
        periodLabel: "自定义区间",
        startLabel: dateKey(start),
        endLabel: dateKey(endDay),
        days,
      },
    };
  }

  if (preset === "month") {
    const parsed = parseMonthLabel(input?.month);
    if (!parsed) throw new Error("请选择要查看的月份");
    const m = monthMeta(parsed.y, parsed.m0);
    return {
      start: m.start,
      end: m.end,
      range: {
        preset,
        label: m.periodLabel,
        periodLabel: m.periodLabel,
        startLabel: dateKey(m.start),
        endLabel: dateKey(m.lastDay),
        days: m.days,
      },
    };
  }

  if (preset === "thisMonth" || preset === "lastMonth") {
    const anchor =
      preset === "lastMonth"
        ? new Date(today.getFullYear(), today.getMonth() - 1, 1)
        : today;
    const m = monthMeta(anchor.getFullYear(), anchor.getMonth());
    return {
      start: m.start,
      end: m.end,
      range: {
        preset,
        label: preset === "thisMonth" ? "本月" : "上月",
        periodLabel: m.periodLabel,
        startLabel: dateKey(m.start),
        endLabel: dateKey(m.lastDay),
        days: m.days,
      },
    };
  }

  if (preset === "thisQuarter") {
    const y = today.getFullYear();
    const q = Math.floor(today.getMonth() / 3);
    const start = new Date(y, q * 3, 1);
    const end = new Date(y, q * 3 + 3, 1);
    const lastDay = new Date(y, q * 3 + 3, 0);
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    return {
      start,
      end,
      range: {
        preset,
        label: "本季度",
        periodLabel: `${y}年第${q + 1}季度`,
        startLabel: dateKey(start),
        endLabel: dateKey(lastDay),
        days,
      },
    };
  }

  // thisYear
  const y = today.getFullYear();
  const start = new Date(y, 0, 1);
  const end = new Date(y + 1, 0, 1);
  const lastDay = new Date(y, 11, 31);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000);
  return {
    start,
    end,
    range: {
      preset: "thisYear",
      label: "本年",
      periodLabel: `${y}年`,
      startLabel: dateKey(start),
      endLabel: dateKey(lastDay),
      days,
    },
  };
}

// 趋势图粒度：月类按日、季度按自然周、年度按自然月；自定义按跨度自动选择
export function trendGranularityFor(preset: DashboardRangePreset, days: number): TrendGranularity {
  if (preset === "thisMonth" || preset === "lastMonth" || preset === "month") return "day";
  if (preset === "thisQuarter") return "week";
  if (preset === "thisYear") return "month";
  if (days <= 31) return "day";
  if (days <= 180) return "week";
  return "month";
}

// ============ 实时概览 ============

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

// ============ 趋势（按区间长度自动选择日/周/月粒度） ============

type TrendOrder = { createdAt: Date; amount: number };

function buildRevenueTrend(
  orders: TrendOrder[],
  start: Date,
  end: Date,
  granularity: TrendGranularity
): TrendPoint[] {
  if (end.getTime() <= start.getTime()) return [];

  // 按日
  if (granularity === "day") {
    const keys: string[] = [];
    const labels: string[] = [];
    const sums = new Map<string, number>();
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const k = dateKey(d);
      keys.push(k);
      labels.push(`${d.getMonth() + 1}/${d.getDate()}`);
      sums.set(k, 0);
    }
    for (const o of orders) {
      const k = dateKey(o.createdAt);
      if (sums.has(k)) sums.set(k, sums.get(k)! + o.amount);
    }
    return keys.map((k, i) => ({ label: labels[i], value: Math.round(sums.get(k) ?? 0) }));
  }

  // 按周（自然周：周一至周日，首尾按区间裁剪）
  if (granularity === "week") {
    const buckets: { start: number; end: number; label: string; sum: number }[] = [];
    let cursor = new Date(start);
    while (cursor.getTime() < end.getTime()) {
      const dow = (cursor.getDay() + 6) % 7; // 周一 = 0
      const nextMonday = new Date(cursor);
      nextMonday.setDate(nextMonday.getDate() + (7 - dow));
      const bucketEnd = nextMonday.getTime() < end.getTime() ? nextMonday : end;
      buckets.push({
        start: cursor.getTime(),
        end: bucketEnd.getTime(),
        label: `${cursor.getMonth() + 1}/${cursor.getDate()}`,
        sum: 0,
      });
      cursor = new Date(bucketEnd);
    }
    for (const o of orders) {
      const t = o.createdAt.getTime();
      const b = buckets.find((x) => t >= x.start && t < x.end);
      if (b) b.sum += o.amount;
    }
    return buckets.map((b) => ({ label: b.label, value: Math.round(b.sum) }));
  }

  // 按月（自然月）
  const months: { key: string; y: number; m: number; sum: number }[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const lastDay = new Date(end.getTime() - 1);
  while (cursor.getTime() <= lastDay.getTime()) {
    months.push({
      key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
      y: cursor.getFullYear(),
      m: cursor.getMonth() + 1,
      sum: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const byKey = new Map(months.map((m) => [m.key, m]));
  for (const o of orders) {
    const b = byKey.get(`${o.createdAt.getFullYear()}-${o.createdAt.getMonth()}`);
    if (b) b.sum += o.amount;
  }
  const crossYear = months.length > 1 && months[0].y !== months[months.length - 1].y;
  return months.map((m) => ({
    label: crossYear ? `${String(m.y).slice(2)}/${m.m}` : `${m.m}月`,
    value: Math.round(m.sum),
  }));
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
  const grouped = await prisma.orderItem.groupBy({
    by: ["serviceId"],
    where: {
      serviceId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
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

export async function getProductRanking(
  start: Date,
  end: Date,
  limit = 5
): Promise<SalesRankItem[]> {
  const grouped = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: {
      productId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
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

// ============ 导出商品销售汇总（按所选时间范围） ============

export async function getExportGoodsSummary(input?: DashboardRangeInput): Promise<ExportGoodsRow[]> {
  const { start, end } = resolveDashboardRange(input);
  const items = await prisma.orderItem.findMany({
    where: {
      kind: "PRODUCT",
      productId: { not: null },
      order: { status: "PAID", createdAt: { gte: start, lt: end } },
    },
    select: {
      productId: true,
      quantity: true,
      subtotal: true,
      costPrice: true,
      product: { select: { name: true, barcode: true, costPrice: true } },
    },
  });
  const buckets = new Map<
    string,
    { name: string; barcode: string | null; quantity: number; sales: number; cost: number }
  >();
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
      sales: round2(b.sales),
      cost: round2(b.cost),
      grossProfit: round2(b.sales - b.cost),
    }))
    .sort((a, b) => b.sales - a.sales);
}

// ============ 看板数据总装（按所选时间范围） ============

export async function getDashboardData(input?: DashboardRangeInput): Promise<DashboardData> {
  const { start, end, range } = resolveDashboardRange(input);

  const [
    overview,
    memberLevels,
    topStored,
    serviceRanking,
    productRanking,
    stockWarnings,
    packageRates,
    paidOrders,
    newMembers,
    storageLogs,
    expenses,
  ] = await Promise.all([
    getTodayOverview(),
    getMemberLevelStats(),
    getTopStoredMembers(),
    getServiceRanking(start, end),
    getProductRanking(start, end),
    getStockWarnings(),
    getPackageRedemptionRate(),
    prisma.order.findMany({
      where: { status: "PAID", createdAt: { gte: start, lt: end } },
      select: {
        actualAmount: true,
        refundedAmount: true,
        totalAmount: true,
        createdAt: true,
        staffId: true,
        staff: { select: { name: true } },
        items: {
          select: {
            kind: true,
            quantity: true,
            subtotal: true,
            costPrice: true,
            staffId: true,
            staff: { select: { name: true } },
            product: { select: { costPrice: true } },
            service: {
              select: { commissionType: true, commissionRate: true, commissionFixed: true },
            },
          },
        },
      },
    }),
    prisma.member.count({ where: { createdAt: { gte: start, lt: end } } }),
    prisma.balanceLog.findMany({
      where: { type: "RECHARGE", createdAt: { gte: start, lt: end } },
      select: { amount: true },
    }),
    prisma.expense.findMany({
      where: { occurredAt: { gte: start, lt: end } },
      select: { amount: true },
    }),
  ]);

  // 有效订单：已支付且未全额退款
  const validOrders = paidOrders.filter((o) => Number(o.refundedAmount) < Number(o.totalAmount));
  const revenue = validOrders.reduce((s, o) => s + Number(o.actualAmount), 0);
  const serviceOrderCount = validOrders.filter((o) =>
    o.items.some((i) => i.kind === "SERVICE")
  ).length;
  const avgOrderValue = serviceOrderCount > 0 ? revenue / serviceOrderCount : 0;

  // 收入构成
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
  const revenueMix: RevenueMixPoint[] = Object.entries(mixTotals)
    .map(([label, value]) => ({ label, value: round2(value) }))
    .filter((x) => x.value > 0);

  // 商品成本（costPrice 快照优先；null → 当前进价估算）
  let productCost = 0;
  let costEstimated = false;
  for (const o of paidOrders) {
    for (const i of o.items) {
      if (i.kind !== "PRODUCT") continue;
      let unit = i.costPrice;
      if (unit === null) {
        unit = i.product?.costPrice ?? null;
        if (unit !== null) costEstimated = true;
      }
      if (unit !== null) productCost += Number(unit) * i.quantity;
    }
  }

  const expense = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const profitValue = revenue - productCost - expense;
  const grossMargin = revenue > 0 ? (revenue - productCost) / revenue : 0;

  // 员工提成：条目级销售员优先（历史订单回退订单级）；空 = 老板，不参与提成
  const commissionBuckets = new Map<
    string,
    { staffId: string; staffName: string; serviceCount: number; revenue: number; commission: number }
  >();
  let commissionTotal = 0;
  for (const o of paidOrders) {
    const perItemStaff = o.items.some((i) => i.staffId != null);
    for (const i of o.items) {
      if (i.kind !== "SERVICE" || !i.service) continue;
      const svc = i.service;
      let itemCommission = 0;
      if (svc.commissionType === "FIXED" && svc.commissionFixed !== null) {
        itemCommission = Number(svc.commissionFixed) * i.quantity;
      } else if (svc.commissionType === "PERCENT" && svc.commissionRate !== null) {
        itemCommission = Number(i.subtotal) * (Number(svc.commissionRate) / 100);
      }
      commissionTotal += itemCommission;

      const staffId = perItemStaff ? i.staffId : o.staffId;
      if (!staffId) continue;
      const bucket = commissionBuckets.get(staffId) ?? {
        staffId,
        staffName: i.staff?.name ?? o.staff?.name ?? "未知",
        serviceCount: 0,
        revenue: 0,
        commission: 0,
      };
      bucket.serviceCount += i.quantity;
      bucket.revenue += Number(i.subtotal);
      bucket.commission += itemCommission;
      commissionBuckets.set(staffId, bucket);
    }
  }
  const commission: CommissionSummary[] = [...commissionBuckets.values()]
    .map((b) => ({
      staffId: b.staffId,
      staffName: b.staffName,
      serviceCount: b.serviceCount,
      revenue: round2(b.revenue),
      commission: round2(b.commission),
    }))
    .sort((a, b) => b.commission - a.commission);

  const profit: DashboardProfit = {
    revenue: round2(revenue),
    productCost: round2(productCost),
    costEstimated,
    expense: round2(expense),
    profit: round2(profitValue),
    avgOrderValue: round2(avgOrderValue),
    grossMargin: Math.round(grossMargin * 10000) / 10000,
    orderCount: serviceOrderCount,
  };

  const trendGranularity = trendGranularityFor(range.preset, range.days);
  // 当前周期（本月/本季度/本年）趋势仅统计到今日，避免未来日期显示为 0
  const todayEnd = new Date(dayStart(new Date()).getTime() + 86400000);
  const trendEnd = end.getTime() < todayEnd.getTime() ? end : todayEnd;
  const revenueTrend = buildRevenueTrend(
    validOrders.map((o) => ({ createdAt: o.createdAt, amount: Number(o.actualAmount) })),
    start,
    trendEnd,
    trendGranularity
  );

  return {
    range,
    overview,
    profit,
    revenueTrend,
    trendGranularity,
    revenueMix,
    memberLevels,
    newMembers,
    // BalanceLog.amount 为分，转元
    storageTotal: Math.round(storageLogs.reduce((s, l) => s + l.amount, 0)) / 100,
    orderCount: validOrders.length,
    topStored,
    serviceRanking,
    productRanking,
    stockWarnings,
    packageRates,
    commission,
    commissionTotal: round2(commissionTotal),
  };
}
