// 经营看板 ↔ 支出管理「同源同数」验证（真实 DB）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/dashboard-parity.e2e.ts
//
// 验证目标（设计文档 `docs/plans/经营看板重构设计方案.md` §2.6 / §4.3）：
//   1. 看板与支出管理同区间的利润指标**逐项相等**（同源同数）
//   2. 收入构成四项之和 ≡ 营业额（净额口径）
//   3. 现金收款恒等式成立（收付实现口径）
//   4. 储值余额回溯结果 ≡ 会员余额当前值；储值台账恒等式成立
//   5. 部分退款订单不虚增营业额（D7）
//   6. 「采购」类费用不进利润表（D3）
//
// 这是 M1 口径收敛的核心验收：改造前看板与财务页各写一份利润实现，数值必然漂移。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "petera-dash-"));
const dbPath = join(dir, "test.db").replace(/\\/g, "/");

const sql = execSync(
  `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
  { encoding: "utf-8" }
)
  .split("\n")
  .filter((l) => !l.startsWith("◇") && !l.startsWith("Loaded Prisma config"))
  .join("\n");
const sqlPath = join(dir, "schema.sql");
writeFileSync(sqlPath, sql, "utf-8");
execSync(`npx prisma db execute --file "${sqlPath}"`, {
  encoding: "utf-8",
  env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
});

process.env.DATABASE_URL = `file:${dbPath}`;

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
function close(actual: number, expected: number, label = ""): void {
  if (Math.abs(actual - expected) > 1e-6) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { settleOrderTx, addBalance, refundOrder } = await import("@/lib/ledger");
  const { getDashboardData, storageSnapshotAt } = await import("@/lib/dashboard");
  const { previousRange, resolveRange, yoyRange } = await import("@/lib/dashboard-core");
  const financeHandler = await import("../electron/backend/finance");
  const ctx = { userId: "u1", token: "t" } as never;

  try {
    // --- 造数据 ---
    const cat = await prisma.serviceCategory.create({ data: { name: "洗护", sortOrder: 1 } });
    const wash = await prisma.service.create({
      data: {
        categoryId: cat.id,
        name: "基础洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });
    const pcat = await prisma.productCategory.create({ data: { name: "主粮", sortOrder: 1 } });
    const food = await prisma.product.create({
      data: {
        categoryId: pcat.id,
        name: "进口狗粮 2kg",
        costPrice: 30,
        retailPrice: 80,
        stock: 100,
      },
    });
    const staff = await prisma.staff.create({ data: { name: "阿Ken", position: "洗护师" } });

    const memberA = await prisma.member.create({ data: { name: "陈曦", phone: "13800000001" } });
    const memberB = await prisma.member.create({ data: { name: "林彦", phone: "13800000002" } });

    // 会员 A 充值 300 送 50 → 余额 350（普通会员级，无折扣，断言更干净）
    await addBalance({
      memberId: memberA.id,
      staffId: null,
      amountCents: 30000,
      giftCents: 5000,
    });

    // 订单 1：散客现金付洗护 100
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: staff.id,
      lines: [
        {
          kind: "SERVICE",
          refId: wash.id,
          name: wash.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
          staffId: staff.id,
        },
      ],
      payments: [{ method: "CASH", cents: 10000 }],
    });

    // 订单 2：会员 A 储值付洗护 60 + 微信付商品 40（混合支付）
    await settleOrderTx(prisma as never, {
      memberId: memberA.id,
      staffId: staff.id,
      lines: [
        {
          kind: "SERVICE",
          refId: wash.id,
          name: wash.name,
          unitPriceCents: 6000,
          quantity: 1,
          discount: 1,
          staffId: staff.id,
        },
        {
          kind: "PRODUCT",
          refId: food.id,
          name: food.name,
          unitPriceCents: 4000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [
        { method: "BALANCE", cents: 6000 },
        { method: "WECHAT", cents: 4000 },
      ],
    });

    // 订单 3：会员 B 微信付商品 100（后续部分退款 30）
    const third = await settleOrderTx(prisma as never, {
      memberId: memberB.id,
      staffId: null,
      lines: [
        {
          kind: "PRODUCT",
          refId: food.id,
          name: food.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "WECHAT", cents: 10000 }],
    });

    // 订单 3 部分退款 30（现金退回）
    const thirdOrder = await prisma.order.findUniqueOrThrow({
      where: { id: third.orderId },
      include: { items: true },
    });
    await refundOrder({
      orderId: thirdOrder.id,
      items: [
        {
          orderItemId: thirdOrder.items[0].id,
          quantity: 0,
          refundCents: 3000,
        },
      ],
      reason: "部分退款",
      staffId: null,
    });

    // 寄养押金 200（入住收取）
    const pet = await prisma.pet.create({
      data: { memberId: memberB.id, name: "芝麻", gender: "MALE" },
    });
    const cage = await prisma.cage.create({ data: { code: "A-01", size: "MEDIUM" } });
    await prisma.boarding.create({
      data: {
        boardingNo: "BD-TEST-1",
        memberId: memberB.id,
        petId: pet.id,
        cageId: cage.id,
        checkInAt: new Date(),
        expectedCheckOutAt: new Date(Date.now() + 86400000),
        dailyRate: 100,
        deposit: 200,
        status: "CHECKED_IN",
      },
    });

    // 费用：房租 1000 + 水电 100 + 采购 500（采购不进利润表）
    const today = new Date();
    await prisma.expense.createMany({
      data: [
        { category: "房租", amount: 1000, occurredAt: today },
        { category: "水电", amount: 100, occurredAt: today },
        { category: "采购", amount: 500, occurredAt: today },
      ],
    });

    // --- 取数 ---
    const dash = await getDashboardData({ preset: "thisMonth" });
    const report = await financeHandler.getProfitReport({ preset: "thisMonth" }, ctx);
    const trend = await financeHandler.getProfitDaily({ preset: "thisMonth" }, ctx);

    // ================= 1. 看板 ↔ 支出管理 逐项相等 =================
    check("看板与支出管理：营业额相等（净额口径）", () => {
      close(dash.profit.revenue, report.revenue, "营业额");
    });
    check("看板与支出管理：交易额 / 退款额相等", () => {
      close(dash.profit.revenueGross, report.revenueGross, "交易额");
      close(dash.profit.refunded, report.refunded, "退款额");
    });
    check("看板与支出管理：商品成本相等", () => {
      close(dash.profit.productCost, report.productCost, "商品成本");
      eq(dash.profit.costEstimated, report.costEstimated, "成本估算标记");
    });
    check("看板与支出管理：期间费用相等（已排除采购类）", () => {
      close(dash.profit.expense, report.expense, "费用");
      close(dash.profit.expenseExcludedPurchase, report.expenseExcludedPurchase, "排除的采购额");
    });
    check("看板与支出管理：利润 / 毛利率 / 净利率 / 费用率相等", () => {
      close(dash.profit.profit, report.profit, "利润");
      close(dash.profit.grossMargin, report.grossMargin, "毛利率");
      close(dash.profit.netMargin, report.netMargin, "净利率");
      close(dash.profit.expenseRate, report.expenseRate, "费用率");
    });
    check("看板与支出管理：客单价两口径与订单数相等", () => {
      close(dash.profit.avgOrderValue, report.avgOrderValue, "全口径客单价");
      close(dash.profit.serviceAvgValue, report.serviceAvgValue, "服务单均实收");
      eq(dash.profit.orderCount, report.orderCount, "有效订单数");
      eq(dash.profit.serviceOrderCount, report.serviceOrderCount, "含服务订单数");
    });
    check("看板与支出管理：趋势点位合计 ≡ 报表合计", () => {
      const sumRevenue = trend.points.reduce((s, p) => s + p.revenue, 0);
      close(sumRevenue, report.revenue, "趋势营业额合计");
      const sumProfit = trend.points.reduce((s, p) => s + p.profit, 0);
      close(sumProfit, report.profit, "趋势利润合计");
    });

    // ================= 2. 收入构成恒等式 =================
    check("恒等式：收入构成四项之和 ≡ 营业额", () => {
      const sum = dash.revenueMix.reduce((s, m) => s + m.value, 0);
      close(sum, dash.profit.revenue, "构成之和 = 营业额");
    });

    // ================= 3. 现金口径 =================
    check("现金口径：外部现金只含微信/支付宝/现金，不含储值与押金抵充", () => {
      // 订单 1 现金 100 + 订单 2 微信 40 + 订单 3 微信 100 = 240，减去现金退款 30
      close(dash.cash.externalCash, 210, "外部现金净额");
    });
    check("现金口径：储值扣减不计入现金收款", () => {
      // 会员 A 储值付了 60，但那是充值时收的钱，本期不重复计入
      const expected = dash.cash.externalCash + dash.cash.recharge + dash.cash.depositCollected;
      close(dash.cash.cashIn, expected, "现金收款净额");
    });
    check("现金口径：本期收取的寄养押金计入现金收款", () => {
      close(dash.cash.depositCollected, 200, "本期收取押金");
    });
    check("现金口径：储值充值计入现金收款（只算本金，赠送金不是现金）", () => {
      close(dash.cash.recharge, 300, "储值预收（本金）");
      close(dash.storage.rechargeGift, 50, "充值赠送金（不是现金流入）");
    });
    check("现金口径：储值消耗与充值是分开的两笔", () => {
      close(dash.cash.balanceConsume, 60, "储值消耗");
    });

    // ================= 4. 储值台账 =================
    check("储值台账：期末余额回溯 ≡ 会员余额当前值", async () => {
      const members = await prisma.member.findMany({
        select: { balance: true, giftBalance: true },
      });
      const current = members.reduce((s, m) => s + Number(m.balance), 0);
      close(dash.storage.balance, current, "期末余额");
    });
    check("储值台账：赠送金拆分正确（充值送 50，消费优先扣赠送金）", () => {
      // 赠送金按「赠送优先消耗」扣减：先扣 50 赠送，60 元消费中 50 来自赠送、10 来自本金
      close(dash.storage.giftBalance, 0, "赠送金余额");
      close(dash.storage.principalBalance, 290, "本金余额");
    });
    check("储值台账：期初余额 = 期末 − 充值本金 − 充值赠送 + 消耗", () => {
      const expected =
        dash.storage.balance -
        dash.cash.recharge -
        dash.storage.rechargeGift +
        dash.cash.balanceConsume;
      close(dash.storage.openingBalance, expected, "期初余额");
    });
    check("储值台账恒等式：期末 = 期初 + 充值本金 + 充值赠送 − 消耗（残差为 0）", () => {
      close(dash.storage.ledgerResidual, 0, "台账残差");
      close(dash.storage.balance, 290, "期末余额");
      close(dash.storage.openingBalance, 0, "期初余额");
    });
    check("储值台账：在收未结负债 = 储值余额 + 在住押金", () => {
      close(dash.storage.depositInHouse, 200, "在住押金");
      close(dash.storage.unpaidLiability, 290 + 200, "未结负债");
    });
    check("储值台账：剪刀差 = 预收 − 消耗", () => {
      close(dash.storage.scissors, dash.cash.recharge - dash.cash.balanceConsume, "剪刀差");
    });
    check("储值台账：历史快照回溯函数与当前余额一致", async () => {
      const snap = await storageSnapshotAt(new Date(Date.now() + 86400000));
      const members = await prisma.member.findMany({ select: { balance: true } });
      const current = members.reduce((s, m) => s + Number(m.balance), 0);
      close(snap.balance, current, "回溯余额");
    });

    // ================= 5. D7 部分退款不虚增营业额 =================
    check("D7：部分退款订单不虚增营业额", () => {
      // 实付合计 300 − 退款 30 = 270
      close(dash.profit.revenueGross, 300, "交易额");
      close(dash.profit.refunded, 30, "退款额");
      close(dash.profit.revenue, 270, "净额营业额");
    });
    check("D7：全额退款订单整单排除", async () => {
      const o = await prisma.order.findMany({
        where: { status: "PAID" },
        select: { id: true, actualAmount: true, items: { select: { id: true } } },
      });
      eq(o.length, 3, "有效订单数（无全额退款单）");
    });

    // ================= 6. D3 采购类不进利润表 =================
    check("D3：采购类费用被排除在利润之外", () => {
      close(dash.profit.expenseExcludedPurchase, 500, "排除的采购额");
      close(dash.profit.expense, 1100, "计入利润的费用（房租 1000 + 水电 100）");
    });

    // ================= 6b. M2：首屏 KPI 与趋势 =================
    check("看板 KPI：六张卡齐全且顺序正确", () => {
      eq(dash.kpis.length, 6, "KPI 数量");
      const keys = dash.kpis.map((k) => k.key);
      for (const k of ["revenue", "cashIn", "orders", "aov", "grossMargin", "profit"]) {
        if (!keys.includes(k)) throw new Error(`缺少 KPI：${k}`);
      }
      eq(keys[0], "revenue", "首张是营业额");
      eq(keys[1], "cashIn", "第二张是现金收款（必须与营业额成对出现）");
    });

    check("看板 KPI：现金收款标记为「非越大越好」（涨跌不着色）", () => {
      const cash = dash.kpis.find((k) => k.key === "cashIn")!;
      const rev = dash.kpis.find((k) => k.key === "revenue")!;
      eq(cash.higherIsBetter, false, "现金收款不高优");
      eq(rev.higherIsBetter, true, "营业额高优");
    });

    check("看板 KPI：无可比数据时对比值为 null（界面显示「—」而不是 0%）", () => {
      // 测试数据只落在本月，上月 / 去年同期都没有数据
      const rev = dash.kpis.find((k) => k.key === "revenue")!;
      eq(rev.mom.previous, null, "环比上一期值");
      eq(rev.yoy.previous, null, "同比去年同期值");
      eq(rev.mom.previousLabel, "上月", "环比文案");
      eq(rev.yoy.previousLabel, "去年同期", "同比文案");
    });

    check("看板 KPI：当前值与利润报表一致", () => {
      const rev = dash.kpis.find((k) => k.key === "revenue")!;
      const cash = dash.kpis.find((k) => k.key === "cashIn")!;
      const orders = dash.kpis.find((k) => k.key === "orders")!;
      const profit = dash.kpis.find((k) => k.key === "profit")!;
      const gm = dash.kpis.find((k) => k.key === "grossMargin")!;
      close(rev.value, dash.profit.revenue, "营业额 KPI");
      close(cash.value, dash.cash.cashIn, "现金收款 KPI");
      close(orders.value, dash.profit.orderCount, "客流 KPI");
      close(profit.value, dash.profit.profit, "净利 KPI");
      close(gm.value, dash.profit.grossMargin, "毛利率 KPI");
    });

    check("看板趋势：五条序列齐备且口径一致", () => {
      const trendKeys: (keyof typeof dash.trend)[] = [
        "revenue",
        "gross",
        "orders",
        "aov",
        "profit",
      ];
      for (const key of trendKeys) {
        if (!dash.trend[key]) throw new Error(`缺少趋势序列：${key}`);
        if (dash.trend[key].length === 0) throw new Error(`趋势序列为空：${key}`);
      }
      const sumRevenue = dash.trend.revenue.reduce((s, p) => s + p.value, 0);
      close(sumRevenue, dash.profit.revenue, "趋势营业额合计 = 营业额");
      const sumOrders = dash.trend.orders.reduce((s, p) => s + p.value, 0);
      eq(sumOrders, dash.profit.orderCount, "趋势单量合计 = 有效订单数");
    });

    check("看板趋势：区间汇总含环比 / 同比（无数据时为 null）", () => {
      eq(dash.trendTotals.revenue.current, dash.profit.revenue, "当期营业额");
      eq(dash.trendTotals.revenue.mom, null, "上月无数据");
      eq(dash.trendTotals.revenue.yoy, null, "去年同期无数据");
    });

    check("看板：新周期预设可解析（今日 / 本周）", async () => {
      const today = await getDashboardData({ preset: "today" });
      eq(today.range.label, "今日");
      eq(today.range.days, 1);
      close(today.profit.revenue, dash.profit.revenue, "今日 = 本月累计（数据都发生在今天）");
      const week = await getDashboardData({ preset: "thisWeek" });
      eq(week.range.label, "本周");
      eq(week.range.days, 7);
      close(week.profit.revenue, dash.profit.revenue, "本周 = 本月累计");
    });

    // ================= 6c. M3：收入结构与成本归因 =================
    check("看板财务视图：收入构成四项之和 ≡ 营业额", () => {
      const sum = dash.finance.mix.reduce((s2, m) => s2 + m.value, 0);
      close(sum, dash.profit.revenue, "构成之和 = 营业额");
      close(dash.finance.mix.length, dash.revenueMix.length, "构成项数");
    });

    check("看板财务视图：服务化率口径正确", () => {
      // 本测试数据：服务 100 + 60 = 160（商品 40 + 70 = 110，无寄养/套餐）→ 160 ÷ 270
      close(dash.finance.serviceRatio, 0.5926, "服务化率（保留 4 位）");
    });

    check("看板财务视图：分项均价按分组聚合", () => {
      eq(dash.finance.unitPrices.length > 0, true, "有分项均价");
      for (const u of dash.finance.unitPrices) {
        if (u.quantity <= 0) throw new Error("数量为 0 的分组不应出现");
        close(u.avg, u.amount / u.quantity, `${u.name} 均价`);
      }
      // 金额降序
      for (let i = 1; i < dash.finance.unitPrices.length; i++) {
        if (dash.finance.unitPrices[i].amount > dash.finance.unitPrices[i - 1].amount) {
          throw new Error("分项均价未按金额降序");
        }
      }
    });

    check("看板财务视图：利润瀑布闭合（毛利 = 营业额 − 成本；净利 = 毛利 − 费用）", () => {
      const w = dash.finance.waterfall;
      eq(w.length, 5, "五步");
      close(w[2].value, dash.profit.revenue - dash.profit.productCost, "毛利");
      close(w[4].value, dash.profit.profit, "净利");
    });

    check("看板财务视图：费用结构含占营业额比与固定标记", () => {
      const cats = dash.finance.expenseByCategory;
      eq(cats.length, 3, "费用类别数（房租 + 水电 + 采购）");
      const total = cats.reduce((s2, c) => s2 + c.amount, 0);
      close(total, dash.finance.expenseGrossTotal, "类别合计 = 全部费用");
      const rent = cats.find((c) => c.category === "房租")!;
      eq(rent.fixed, true, "房租是固定费用");
      eq(rent.countsInProfit, true, "房租计入利润");
      close(rent.ratio, 3.7037, "房租占营业额比（保留 4 位）");
      const purchase = cats.find((c) => c.category === "采购")!;
      eq(purchase.countsInProfit, false, "采购不计入利润");
      close(dash.finance.expenseTotal, 1100, "计入利润的费用（房租 1000 + 水电 100）");
    });

    check("看板财务视图：保本线与安全垫（固定支出 ÷ 毛利率）", () => {
      close(dash.finance.fixedCost, 1100, "固定费用 = 房租 1000 + 水电 100");
      close(
        dash.finance.breakEvenRevenue!,
        Math.round((1100 / dash.profit.grossMargin) * 100) / 100,
        "保本线（保留两位）"
      );
      close(dash.finance.safetyRatio!, 0.19, "安全垫（保留两位）");
    });

    check("看板财务视图：费用率趋势长度与趋势桶一致", () => {
      eq(dash.finance.expenseRateTrend.length, dash.trend.revenue.length, "费用率趋势长度");
    });

    // ================= 6d. M4：客户健康 / 次卡余量 / 人效 / 运营 / 储值健康度 =================

    check("M4 客户健康：新客 / 老客 / 复购三者口径互不混淆", () => {
      // 本期订单：散客（无会员）、会员 A（本期首次）、会员 B（本期首次）
      // 会员 A 的首单就在本期 → 新客；会员 B 同理 → 新客
      eq(dash.customerHealth.customerCount, 2, "本期成交会员数（散客不计）");
      eq(dash.customerHealth.newCustomerCount, 2, "新客数（两会员首单都在本期）");
      eq(dash.customerHealth.returningCount, 0, "老客数");
      eq(dash.customerHealth.repeatCount, 0, "复购数（回溯窗口内无其他成交）");
      close(dash.customerHealth.returningRate!, 0, "老客占比");
      close(dash.customerHealth.repeatRate!, 0, "复购率");
      eq(dash.customerHealth.repeatWindowDays, 90, "复购回溯窗口");
    });

    check("M4 客户健康：会员贡献榜带姓名且按金额降序", () => {
      const tops = dash.customerHealth.topContributors;
      eq(tops.length, 2, "贡献榜条数");
      // 会员 A：储值付洗护 60 + 微信付商品 40 = 100
      // 会员 B：微信付商品 100，后续部分退款 30 → 净 70
      const a = tops.find((t) => t.memberId === memberA.id);
      const b = tops.find((t) => t.memberId === memberB.id);
      if (!a || !b) throw new Error("贡献榜缺少会员");
      close(a.revenue, 100, "会员 A 净实收");
      close(b.revenue, 70, "会员 B 净实收（已扣退款）");
      eq(a.name, "陈曦", "带会员姓名");
      // 降序
      if (tops[0].revenue < tops[1].revenue) throw new Error("贡献榜未按金额降序");
    });

    check("M4 次卡余量：剩余次数 = 总次数 − 已核销", () => {
      eq(dash.packageBalance.soldCount, dash.packageBalance.totalTimes > 0 ? dash.packageBalance.soldCount : 0);
      eq(
        dash.packageBalance.remainingTimes,
        dash.packageBalance.totalTimes - dash.packageBalance.redeemedTimes,
        "剩余次数恒等式"
      );
      if (dash.packageBalance.totalTimes === 0) {
        eq(dash.packageBalance.redeemRate, null, "无套餐时核销率为 null");
      }
    });

    check("M4 人效：人均营业额 = 营业额 ÷ 有成交员工数", () => {
      eq(dash.staffEfficiency.staffCount, 1, "有成交员工数");
      close(dash.staffEfficiency.revenuePerStaff!, dash.profit.revenue, "1 人时人均 = 总营业额");
      close(dash.staffEfficiency.ordersPerStaff!, dash.profit.orderCount, "人均订单");
    });

    check("M4 人效：提成占比的分母是服务实收（不是营业额）", () => {
      // 分母是提成内核里的服务实收合计
      const serviceRevenue = dash.commission.reduce((s, c) => s + c.revenue, 0);
      close(
        dash.staffEfficiency.commissionRatio!,
        Math.round((dash.commissionTotal / serviceRevenue) * 10000) / 10000,
        "提成占服务实收比"
      );
    });

    check("M4 运营健康：库存占压按进价算，滞销 = 有库存但本期零销量", () => {
      const expectedValue = dash.opsHealth.slowMoving.reduce((s, p) => s + p.value, 0);
      close(dash.opsHealth.slowMovingValue, expectedValue, "滞销占压金额 = 明细之和");
      for (const p of dash.opsHealth.slowMoving) {
        if (p.stock <= 0) throw new Error("滞销商品的库存应 > 0");
      }
    });

    check("M4 储值健康度：余额 / 剪刀差 / 未结负债三口径闭合", () => {
      const s = dash.storageHealth;
      close(s.balance, dash.storage.balance, "储值余额与台账一致");
      close(s.giftBalance, dash.storage.giftBalance, "赠送金余额一致");
      close(
        s.principalBalance + s.giftBalance,
        s.balance,
        "本金 + 赠送金 = 总余额"
      );
      close(s.scissors, s.recharge - s.consume, "剪刀差 = 预收 − 消耗");
      close(
        s.unpaidLiability,
        s.balance + s.depositInHouse,
        "未结负债 = 储值余额 + 在住押金"
      );
      close(s.rechargeGift, dash.storage.rechargeGift, "充值赠送金一致");
    });

    check("M4 储值健康度：余额历史序列末点 = 当前余额", () => {
      const series = dash.storageHealth.balanceSeries;
      eq(series.length, 6, "余额序列长度（近 6 个月末）");
      const last = series[series.length - 1];
      // 末点为本月末，余额应等于（不晚于本月末的）全店储值总额
      close(last.balance, dash.storage.balance, "序列末点余额 = 当前余额");
    });

    // ================= 7. 环比 / 同比区间可解析 =================
    check("环比 / 同比：区间解析与长度正确", () => {
      const cur = resolveRange({ preset: "thisMonth" });
      const prev = previousRange(cur);
      const yoy = yoyRange(cur);
      eq(prev.end.getTime(), cur.start.getTime(), "环比区间终点 = 当前区间起点");
      eq(yoy.start.getFullYear(), cur.start.getFullYear() - 1, "同比区间年份");
      eq(yoy.start.getMonth(), cur.start.getMonth(), "同比区间月份");
    });

    // ================= 8. M5：支出管理台账与导出 =================

    check("M5 支出管理：台账合计 ≡ 看板费用口径（排除采购）", async () => {
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      // 台账显示的是**全部**费用（含采购），看板口径排除采购 —— 两者关系固定
      close(list.total, 1600, "台账合计（房租 1000 + 水电 100 + 采购 500）");
      close(list.profitCountingTotal, dash.profit.expense, "计入利润的支出 ≡ 看板期间费用");
      close(list.fixedTotal, 1100, "固定费用（房租 1000 + 水电 100）");
      close(
        list.total - list.profitCountingTotal,
        dash.profit.expenseExcludedPurchase,
        "排除的采购额 ≡ 看板口径"
      );
    });

    check("M5 支出管理：分类汇总按金额降序且含采购类", async () => {
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      eq(list.byCategory.length, 3, "类别数");
      for (let i = 1; i < list.byCategory.length; i++) {
        if (list.byCategory[i].amount > list.byCategory[i - 1].amount) {
          throw new Error("分类汇总未按金额降序");
        }
      }
      const purchase = list.byCategory.find((c) => c.category === "采购");
      if (!purchase) throw new Error("分类汇总缺少采购类");
      close(purchase.amount, 500, "采购金额");
    });

    check("M5 支出管理：采购类标记为「不计入利润」", async () => {
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      const purchase = list.expenses.find((e) => e.category === "采购");
      const rent = list.expenses.find((e) => e.category === "房租");
      if (!purchase || !rent) throw new Error("台账缺少费用记录");
      eq(purchase.countsInProfit, false, "采购不计入利润");
      eq(rent.countsInProfit, true, "房租计入利润");
    });

    check("M5 支出管理：台账周期口径与看板一致（同一 resolveRange）", async () => {
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      const cur = resolveRange({ preset: "thisMonth" });
      eq(list.range.startLabel, cur.range.startLabel, "周期起点");
      eq(list.range.endLabel, cur.range.endLabel, "周期终点");
      eq(list.range.days, cur.range.days, "周期天数");
    });

    check("M5 支出管理：导出流水 ≡ 台账（全部记录，非当前页）", async () => {
      const exported = await financeHandler.exportExpenses({ preset: "thisMonth" }, ctx);
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      eq(exported.length, 3, "导出记录数");
      close(
        exported.reduce((s, r) => s + r.amount, 0),
        list.total,
        "导出合计 ≡ 台账合计"
      );
      const purchase = exported.find((r) => r.category === "采购");
      if (!purchase) throw new Error("导出缺少采购记录");
      eq(purchase.countsInProfit, false, "导出标注采购不计利");
    });

    check("M5 支出管理：导出流水按发生日期倒序", async () => {
      const exported = await financeHandler.exportExpenses({ preset: "thisMonth" }, ctx);
      for (let i = 1; i < exported.length; i++) {
        if (
          new Date(exported[i].occurredAt).getTime() >
          new Date(exported[i - 1].occurredAt).getTime()
        ) {
          throw new Error("导出未按日期倒序");
        }
      }
    });

    check("M5 支出管理：导出流水按周期过滤（区间外的记录不导出）", async () => {
      // 上月的费用不应出现在本月的导出里
      await prisma.expense.create({
        data: {
          category: "其他",
          amount: 999,
          occurredAt: new Date(Date.now() - 40 * 86400000),
        },
      });
      const exported = await financeHandler.exportExpenses({ preset: "thisMonth" }, ctx);
      eq(exported.length, 3, "上月记录不在本月导出里");
      const list = await financeHandler.listExpenses({ range: { preset: "thisMonth" } }, ctx);
      close(list.total, 1600, "台账合计不受区间外记录影响");
      await prisma.expense.deleteMany({
        where: { category: "其他", amount: 999 },
      });
    });
  } finally {
    await prisma.$disconnect();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* 临时目录由系统回收 */
    }
  }
}

void main().then(() => {
  console.log(`\n看板/支出管理同源同数验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
});
