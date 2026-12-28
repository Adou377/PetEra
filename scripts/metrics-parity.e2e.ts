// 经营指标口径收敛端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/metrics-parity.e2e.ts
//
// 验证目标（P1-1 / P1-2 / P1-3 / P1-4）：
//   1) 销量排行用**净额**（数量 − 已退数量），退款掉的不进榜
//   2) 商品导出与看板「收入构成」「商品成本」同口径（净额），两个数字必须相等
//   3) 套餐核销率的分母是总可核销次数，恒 ≤ 100%
//   4) 已售套餐的剩余次数按**项目类型分列**，COMBO 套餐下不被汇总值掩盖
//
// 用独立临时库，不碰开发库 prisma/dev.db。
// ⚠️ 被测模块走全局 prisma 单例（模块初始化时读 DATABASE_URL），
//    必须在 import 之前覆盖 DATABASE_URL，并用动态 import 加载业务模块。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-metrics-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");

  try {
    const sqlPath = join(dir, "schema.sql");
    writeFileSync(sqlPath, await readSchemaSql(), "utf-8");
    execSync(`npx prisma db execute --file "${sqlPath}"`, {
      encoding: "utf-8",
      env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    });

    process.env.DATABASE_URL = `file:${dbPath}`;
    const { prisma } = await import("@/lib/prisma");
    const { settleOrderTx, refundOrder } = await import("@/lib/ledger");
    const dash = await import("@/lib/dashboard");
    const pkgBackend = await import("../electron/backend/packages");
    const tx = prisma as never;
    const ctx = { userId: null, token: "" };

    // ---------- 准备数据 ----------
    const productCategory = await prisma.productCategory.create({
      data: { name: "主粮", sortOrder: 1 },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: productCategory.id,
        name: "测试狗粮",
        costPrice: 20,
        retailPrice: 35,
        stock: 50,
        warningThreshold: 2,
      },
    });
    const serviceCategory = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const service = await prisma.service.create({
      data: {
        categoryId: serviceCategory.id,
        name: "测试洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });
    const member = await prisma.member.create({
      data: { name: "王女士", phone: "13900000003" },
    });

    // ---------- 1) 买 2 件商品 + 1 次服务 ----------
    const order1 = await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PRODUCT",
          refId: product.id,
          name: product.name,
          unitPriceCents: 3500,
          quantity: 2,
          discount: 1,
        },
        {
          kind: "SERVICE",
          refId: service.id,
          name: service.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 17000 }],
    });

    // ---------- 2) 退 1 件商品（35 元） ----------
    const productRow = await prisma.orderItem.findFirst({
      where: { orderId: order1.orderId, kind: "PRODUCT" },
    });
    if (!productRow) throw new Error("未找到商品订单行");
    await refundOrder({
      orderId: order1.orderId,
      items: [{ orderItemId: productRow.id, quantity: 1, refundCents: 3500 }],
      staffId: null,
    });

    const start = new Date(Date.now() - 864e5);
    const end = new Date(Date.now() + 864e5);

    // ---------- P1-1 排行净额 ----------
    const productRanking = await dash.getProductRanking(start, end, 10);
    const serviceRanking = await dash.getServiceRanking(start, end, 10);
    check("P1-1 商品排行：净销量 = 2 − 1 = 1（退款掉的不计入）", () => {
      const row = productRanking.find((r) => r.id === product.id);
      eq(row?.quantity, 1, "净销量");
    });
    check("P1-1 服务排行：未被退款，销量为 1", () => {
      const row = serviceRanking.find((r) => r.id === service.id);
      eq(row?.quantity, 1, "销量");
    });

    // ---------- P1-2 导出与看板同口径 ----------
    const exported = await dash.getExportGoodsSummary({
      preset: "thisMonth",
    } as never);
    const exportedRow = exported.find((r) => r.name === product.name);
    check("P1-2 商品导出：销售额 = 行级实付净额 = 35", () => {
      eq(exportedRow?.sales, 35, "销售额");
    });
    check("P1-2 商品导出：净销量 = 1", () => {
      eq(exportedRow?.quantity, 1, "净销量");
    });
    check("P1-2 商品导出：净成本 = 进价 × 净数量 = 20", () => {
      eq(exportedRow?.cost, 20, "成本");
    });
    check("P1-2 商品导出：毛利 = 销售额 − 成本 = 15", () => {
      eq(exportedRow?.grossProfit, 15, "毛利");
    });

    // 与看板「收入构成」的商品项对齐（同一份内核、同一个口径）
    const core = await import("@/lib/dashboard-core");
    const { rows } = await dash.loadPeriodRows(start, end);
    const agg = core.aggregateRevenue(
      core.toAggOrders(rows),
      core.toAggItems(rows)
    );
    const mixGoods = agg.mix.find((m) => m.label === "商品");
    check("P1-2 导出销售额 ≡ 看板收入构成的商品项", () => {
      eq(exportedRow?.sales, mixGoods?.value, "导出 vs 收入构成");
    });
    check("P1-2 导出净成本 ≡ 看板商品成本", () => {
      eq(exportedRow?.cost, agg.productCost, "导出 vs 看板商品成本");
    });

    // ---------- P1-3 / P1-4 次卡核销率 ----------
    const countType = await prisma.packageType.create({
      data: {
        kind: "COUNT",
        name: "洗浴 10 次卡",
        price: 500,
        validMonths: 12,
        items: { create: [{ kind: "SERVICE", serviceId: service.id, quantity: 10 }] },
      },
    });
    const buyCard = await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PACKAGE",
          refId: countType.id,
          name: countType.name,
          unitPriceCents: 50000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 50000 }],
    });
    const card = await prisma.package.findFirst({
      where: { orderId: buyCard.orderId },
    });
    if (!card) throw new Error("未找到已售套餐卡");

    // 核销 3 次
    await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PACKAGE_REDEMPTION",
          refId: card.id,
          name: service.name,
          unitPriceCents: 0,
          quantity: 3,
          discount: 1,
          redeemKind: "SERVICE",
        },
      ],
      payments: [{ method: "CASH", cents: 0 }],
    });

    const rates = await dash.getPackageRedemptionRate();
    const cardRate = rates.find((r) => r.name === countType.name);
    check("P1-3 核销率：已售 1 张", () => eq(cardRate?.sold, 1, "已售张数"));
    check("P1-3 核销率：已核销 3 次", () => eq(cardRate?.redeemed, 3, "已核销"));
    check("P1-3 核销率：总可核销次数 = 10（不是 1 张）", () =>
      eq(cardRate?.totalTimes, 10, "总次数"),
    );
    check("P1-3 核销率：30%（旧口径会算出 300%）", () =>
      eq(cardRate?.rate, 30, "核销率"),
    );

    const sold = await pkgBackend.listSoldPackages(undefined, ctx as never);
    const soldCard = sold.find((s) => s.id === card.id);
    check("P1-4 已售套餐：服务已用 3 / 共 10 次", () => {
      const item = soldCard?.items.find((i) => i.kind === "SERVICE");
      eq(item?.usedQuantity, 3, "已用");
      eq(item?.totalQuantity, 10, "总数");
      eq(item?.remainingQuantity, 7, "剩余");
    });

    // ---------- COMBO 套餐：分列剩余 ----------
    const comboType = await prisma.packageType.create({
      data: {
        kind: "COMBO",
        name: "洗浴 + 零食组合",
        price: 800,
        validMonths: 12,
        items: {
          create: [
            { kind: "SERVICE", serviceId: service.id, quantity: 3 },
            { kind: "PRODUCT", productId: product.id, quantity: 2 },
          ],
        },
      },
    });
    const buyCombo = await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PACKAGE",
          refId: comboType.id,
          name: comboType.name,
          unitPriceCents: 80000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 80000 }],
    });
    const comboCard = await prisma.package.findFirst({
      where: { orderId: buyCombo.orderId },
    });
    if (!comboCard) throw new Error("未找到组合套餐卡");

    // 只核销服务 3 次（用满）
    await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PACKAGE_REDEMPTION",
          refId: comboCard.id,
          name: service.name,
          unitPriceCents: 0,
          quantity: 3,
          discount: 1,
          redeemKind: "SERVICE",
        },
      ],
      payments: [{ method: "CASH", cents: 0 }],
    });

    const sold2 = await pkgBackend.listSoldPackages(undefined, ctx as never);
    const combo = sold2.find((s) => s.id === comboCard.id);
    check("P1-4 COMBO：服务已用满，剩余 0", () => {
      const item = combo?.items.find((i) => i.kind === "SERVICE");
      eq(item?.usedQuantity, 3, "服务已用");
      eq(item?.remainingQuantity, 0, "服务剩余");
    });
    check("P1-4 COMBO：商品未核销，剩余 2（不被服务的核销抵扣）", () => {
      const item = combo?.items.find((i) => i.kind === "PRODUCT");
      eq(item?.usedQuantity, 0, "商品已用");
      eq(item?.remainingQuantity, 2, "商品剩余");
    });
    check("P1-4 COMBO：汇总剩余 = 0 + 2 = 2", () => {
      eq(combo?.remainingQuantity, 2, "汇总剩余");
    });

    // ---------- P1-12 今日客流口径 ----------
    const { dayStart } = await import("@/lib/date");
    const todayStart = dayStart(new Date());
    const todayEnd = new Date(todayStart.getTime() + 86400000);

    const overview = await dash.getTodayOverview();
    const { rows: todayRows } = await dash.loadPeriodRows(todayStart, todayEnd);
    const todayAgg = core.aggregateRevenue(
      core.toAggOrders(todayRows),
      core.toAggItems(todayRows)
    );
    check("P1-12 今日客流 ≡ 首屏 KPI「客流」的有效订单数（同为今天）", () => {
      eq(overview.todayOrders, todayAgg.orderCount, "今日客流 vs orderCount");
    });

    // 纯商品单（不含服务条目）也应计入 —— 旧口径只数含 SERVICE 的订单，会漏掉
    const before = overview.todayOrders;
    await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "PRODUCT",
          refId: product.id,
          name: product.name,
          unitPriceCents: 3500,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 3500 }],
    });
    const overview2 = await dash.getTodayOverview();
    check("P1-12 纯商品单计入今日客流（旧口径会漏掉）", () => {
      eq(overview2.todayOrders, before + 1, "今日客流");
    });
  } finally {
    const { prisma } = await import("@/lib/prisma");
    await prisma.$disconnect();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* 忽略：临时目录由系统回收 */
    }
  }

  console.log(`\n指标口径端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

/** 读取 schema 对应的建表 SQL（由 prisma migrate diff 生成，避免手工维护） */
async function readSchemaSql(): Promise<string> {
  const out = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" },
  );
  const sql = out
    .split("\n")
    .filter((line) => !line.startsWith("◇") && !line.startsWith("Loaded Prisma config"))
    .join("\n");
  return sql.replace(/^\s*\n/, "");
}

void main();
