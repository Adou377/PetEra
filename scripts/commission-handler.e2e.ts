// 提成主进程 handler 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/commission-handler.e2e.ts
//
// 验证目标：
//   1) handler 输出的汇总 / 员工行 / 明细 与内核口径一致（合计闭合）
//   2) 期间过滤正确（区间外的订单不计入）
//   3) 明细分页与筛选
//   4) 结算单状态机：DRAFT → CONFIRMED → PAID，以及幂等生成
//   5) 已发放单不可重置；作废后可重置
//
// handler 通过 @/lib/prisma 取数，该模块读 DATABASE_URL 建实例，
// 故用环境变量把实例指向临时库，不碰开发库 prisma/dev.db。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "petera-commission-handler-"));
const dbPath = join(dir, "test.db").replace(/\\/g, "/");

// 建表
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

// 关键：让 @/lib/prisma 指向临时库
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
function ok(v: unknown, label: string): void {
  if (!v) throw new Error(`${label} 为空`);
}
const ctx = { userId: "u1", token: "t" } as never;

async function main() {
  // 动态 import：必须在设置 DATABASE_URL 之后
  const { prisma } = await import("@/lib/prisma");
  const { settleOrderTx } = await import("@/lib/ledger");
  const handler = await import("../electron/backend/commission");

  try {
  // --- 准备数据 ---
  const category = await prisma.serviceCategory.create({
    data: { name: "洗护", sortOrder: 1 },
  });
  const svc30 = await prisma.service.create({
    data: {
      categoryId: category.id,
      name: "基础洗浴",
      standardPrice: 100,
      commissionType: "PERCENT",
      commissionRate: 30,
    },
  });
  const svcFixed = await prisma.service.create({
    data: {
      categoryId: category.id,
      name: "指甲修剪",
      standardPrice: 30,
      commissionType: "FIXED",
      commissionFixed: 5,
    },
  });
  const chen = await prisma.staff.create({
    data: { name: "陈晓", position: "美容师" },
  });
  const lin = await prisma.staff.create({
    data: { name: "林悦", position: "洗护助理" },
  });

  // 订单 1：陈晓，洗浴 100 元，8 折 → 实收 80 → 提成 24
  await settleOrderTx(prisma as never, {
    memberId: null,
    staffId: chen.id,
    lines: [
      {
        kind: "SERVICE",
        refId: svc30.id,
        name: svc30.name,
        unitPriceCents: 10000,
        quantity: 1,
        discount: 1,
        finalPriceCents: 8000,
        staffId: chen.id,
      },
    ],
    payments: [{ method: "CASH", cents: 8000 }],
  });
  // 订单 2：林悦，指甲修剪 2 件 → 固定提成 5×2 = 10
  await settleOrderTx(prisma as never, {
    memberId: null,
    staffId: lin.id,
    lines: [
      {
        kind: "SERVICE",
        refId: svcFixed.id,
        name: svcFixed.name,
        unitPriceCents: 3000,
        quantity: 2,
        discount: 1,
        staffId: lin.id,
      },
    ],
    payments: [{ method: "CASH", cents: 6000 }],
  });
  // 订单 3：老板自单（无销售员）→ 未归属
  await settleOrderTx(prisma as never, {
    memberId: null,
    staffId: null,
    lines: [
      {
        kind: "SERVICE",
        refId: svc30.id,
        name: svc30.name,
        unitPriceCents: 10000,
        quantity: 1,
        discount: 1,
      },
    ],
    payments: [{ method: "CASH", cents: 10000 }],
  });

  // --- 1) 概览：合计闭合 ---
  const overview = await handler.getCommissionOverview({ preset: "thisMonth" }, ctx);
  check("概览：提成合计 = 24 + 10 + 30 = 64", () => {
    close(overview.totals.commission, 64, "提成合计");
    close(overview.totals.revenue, 80 + 60 + 100, "实收合计");
    eq(overview.totals.serviceCount, 1 + 2 + 1, "有效条目数");
    eq(overview.totals.staffCount, 2, "参与员工数（不含未归属）");
  });

  check("概览：员工行求和 + 未归属 = 合计（口径闭合）", () => {
    const sum = overview.byStaff.reduce((s, r) => s + r.commission, 0);
    close(sum, overview.totals.commission, "员工行求和 vs 合计");
    const detailsSum = overview.details.reduce((s, d) => s + d.commission, 0);
    close(detailsSum, overview.totals.commission, "明细求和 vs 合计");
    eq(overview.byStaff.length, 3, "行数（2 员工 + 1 未归属）");
  });

  check("概览：未归属行单列且计入合计", () => {
    const un = overview.byStaff.find((r) => r.unassigned);
    eq(un?.staffName, "未归属（老板自单）", "未归属展示名");
    close(un?.commission ?? 0, 30, "未归属提成");
    eq(overview.byStaff[overview.byStaff.length - 1].unassigned, true, "未归属排在最后");
  });

  check("概览：员工行归属正确", () => {
    const chenRow = overview.byStaff.find((r) => r.staffId === chen.id);
    eq(chenRow?.staffName, "陈晓", "陈晓");
    close(chenRow?.commission ?? 0, 24, "陈晓提成（80 × 30%）");
    eq(chenRow?.position, "美容师", "岗位");
    const linRow = overview.byStaff.find((r) => r.staffId === lin.id);
    close(linRow?.commission ?? 0, 10, "林悦提成（2 件 × 5 元）");
  });

  // --- 2) 期间过滤：区间外不计入 ---
  const empty = await handler.getCommissionOverview({ preset: "month", month: "2020-01" }, ctx);
  check("期间过滤：区间外无数据", () => {
    close(empty.totals.commission, 0, "提成合计");
    eq(empty.details.length, 0, "明细为空");
    eq(empty.byStaff.length, 0, "员工行为空");
  });

  // --- 3) 明细分页与筛选 ---
  const paged = await handler.getCommissionOverview(
    { preset: "thisMonth", skip: 0, take: 2 },
    ctx
  );
  check("明细分页：返回条数受 take 限制，总数不变", () => {
    eq(paged.details.length, 2, "本页条数");
    eq(paged.detailCount, 3, "明细总数");
  });

  const byStaffFilter = await handler.getCommissionOverview(
    { preset: "thisMonth", staffId: chen.id },
    ctx
  );
  check("明细筛选：按员工过滤", () => {
    eq(byStaffFilter.details.length, 1, "陈晓 1 条");
    eq(byStaffFilter.details[0].staffId, chen.id, "归属正确");
    eq(byStaffFilter.detailCount, 1, "筛选后总数");
  });

  const unassignedFilter = await handler.getCommissionOverview(
    { preset: "thisMonth", staffId: "unassigned" },
    ctx
  );
  check("明细筛选：按未归属过滤", () => {
    eq(unassignedFilter.details.length, 1, "未归属 1 条");
    eq(unassignedFilter.details[0].staffId, null, "归属为空");
  });

  const kwFilter = await handler.getCommissionOverview(
    { preset: "thisMonth", serviceKeyword: "指甲" },
    ctx
  );
  check("明细筛选：按服务关键词过滤", () => {
    eq(kwFilter.details.length, 1, "命中 1 条");
    eq(kwFilter.details[0].serviceName, "指甲修剪", "服务名");
  });

  // --- 4) 结算单：生成（幂等） ---
  // 订单按结算当日创建，结算月必须跟随当前月份，写死月份会随时间流逝变成空月
  const nowForPeriod = new Date();
  const period = `${nowForPeriod.getFullYear()}-${String(nowForPeriod.getMonth() + 1).padStart(2, "0")}`;
  const gen1 = await handler.generateCommissionPeriod(
    { staffId: chen.id, period },
    ctx
  );
  check("生成结算单：草稿创建成功", () => {
    eq(gen1.ok, true, "ok");
    eq(gen1.reused, undefined, "首次不是复用");
    ok(gen1.id, "返回 id");
  });

  const gen2 = await handler.generateCommissionPeriod(
    { staffId: chen.id, period },
    ctx
  );
  check("生成结算单：幂等（已存在则复用，不覆盖）", () => {
    eq(gen2.ok, true, "ok");
    eq(gen2.reused, true, "标记复用");
    eq(gen2.id, gen1.id, "同一条记录");
  });

  const list1 = await handler.listCommissionPeriods({ period }, ctx);
  check("结算单列表：金额快照正确", () => {
    const p = list1.find((x) => x.id === gen1.id);
    eq(p?.status, "DRAFT", "初始状态");
    close(p?.commission ?? 0, 24, "陈晓提成快照");
    eq(p?.staffName, "陈晓", "员工名");
    eq(p?.drift, null, "草稿不校验漂移");
  });

  // --- 5) 锁定 → 已发放 ---
  const confirmed = await handler.confirmCommissionPeriod({ id: gen1.id! }, ctx);
  check("锁定结算单：DRAFT → CONFIRMED", () => {
    eq(confirmed.ok, true, "ok");
  });

  const list2 = await handler.listCommissionPeriods({ period }, ctx);
  check("锁定后状态与时间戳正确", () => {
    const p = list2.find((x) => x.id === gen1.id);
    eq(p?.status, "CONFIRMED", "状态");
    ok(p?.confirmedAt, "锁定时间");
  });

  const paid = await handler.markCommissionPeriodPaid({ id: gen1.id! }, ctx);
  check("标记已发放：CONFIRMED → PAID", () => {
    eq(paid.ok, true, "ok");
  });

  const list3 = await handler.listCommissionPeriods({ period }, ctx);
  check("已发放后时间戳正确", () => {
    const p = list3.find((x) => x.id === gen1.id);
    eq(p?.status, "PAID", "状态");
    ok(p?.paidAt, "发放时间");
  });

  // --- 6) 已发放不可重置 ---
  const resetPaid = await handler.resetCommissionPeriod({ id: gen1.id! }, ctx);
  check("已发放结算单不可重置", () => {
    eq(resetPaid.ok, false, "被拒绝");
    ok(resetPaid.error, "有错误提示");
  });

  // --- 7) 订单改动后 drift 被检出 ---
  const item = await prisma.orderItem.findFirst({
    where: { kind: "SERVICE", staffId: chen.id },
  });
  if (item) {
    await prisma.orderItem.update({
      where: { id: item.id },
      data: { refundedAmount: 40, refundedQuantity: 1 },
    });
  }
  const list4 = await handler.listCommissionPeriods({ period }, ctx);
  check("锁定后订单改动 → drift 被检出", () => {
    const p = list4.find((x) => x.id === gen1.id);
    ok(p?.drift, "drift 非空");
    ok(Math.abs(p?.drift?.amount ?? 0) > 0, "漂移金额非 0");
    close(p?.commission ?? 0, 24, "锁定金额不变");
  });

  // --- 7.5) 同一月多员工：drift 按员工各算各的（P2-15：按周期缓存不能串号）---
  const linGen = await handler.generateCommissionPeriod(
    { staffId: lin.id, period },
    ctx
  );
  await handler.confirmCommissionPeriod({ id: linGen.id! }, ctx);
  const listMulti = await handler.listCommissionPeriods({ period }, ctx);
  check("P2-15 同月多员工：陈晓有漂移、林悦无漂移（缓存不串号）", () => {
    const chenPeriod = listMulti.find((x) => x.id === gen1.id);
    const linPeriodRow = listMulti.find((x) => x.id === linGen.id);
    ok(chenPeriod?.drift, "陈晓 drift 非空");
    ok(
      Math.abs(chenPeriod?.drift?.amount ?? 0) > 0,
      `陈晓漂移应非 0，实际 ${chenPeriod?.drift?.amount}`,
    );
    ok(linPeriodRow?.drift, "林悦 drift 非空");
    eq(linPeriodRow?.drift?.amount ?? 0, 0, "林悦漂移应为 0");
  });

  // --- 8) 作废后可重置 ---
  const voided = await handler.voidCommissionPeriod(
    { id: gen1.id!, reason: "测试作废" },
    ctx
  );  check("作废结算单：PAID → VOID", () => {
    eq(voided.ok, true, "ok");
  });
  const resetVoid = await handler.resetCommissionPeriod({ id: gen1.id! }, ctx);
  check("已作废结算单不可重置", () => {
    eq(resetVoid.ok, false, "被拒绝");
  });

  // --- 9) 草稿可重置 ---
  const gen3 = await handler.generateCommissionPeriod(
    { staffId: lin.id, period },
    ctx
  );
  const resetDraft = await handler.resetCommissionPeriod({ id: gen3.id! }, ctx);
  check("草稿结算单可重置（回到 DRAFT）", () => {
    eq(resetDraft.ok, true, "ok");
  });
  const list5 = await handler.listCommissionPeriods({ period }, ctx);
  const linPeriod = list5.find((x) => x.id === gen3.id);
  eq(linPeriod?.status, "DRAFT", "重置后状态");
  close(linPeriod?.commission ?? 0, 10, "重置后金额按当前计算");

  // --- 10) 草稿结算单可删除（P1-5） ---
  const itemsBefore = await prisma.commissionPeriodItem.count({
    where: { periodId: gen3.id! },
  });
  const delDraft = await handler.deleteCommissionPeriod({ id: gen3.id! }, ctx);
  check("草稿结算单可删除", () => {
    eq(delDraft.ok, true, "ok");
  });
  const list6 = await handler.listCommissionPeriods({ period }, ctx);
  check("删除后列表中不再有该单", () => {
    eq(list6.some((x) => x.id === gen3.id), false, "仍在列表");
  });
  const itemsAfter = await prisma.commissionPeriodItem.count({
    where: { periodId: gen3.id! },
  });
  check("删除后明细级联清除", () => {
    ok(itemsBefore > 0, "删除前应存在明细");
    eq(itemsAfter, 0, "残留明细数");
  });

  // 已锁定 / 已发放的结算单不可删（那是工资凭据，只能作废）
  const genLock = await handler.generateCommissionPeriod(
    { staffId: lin.id, period },
    ctx
  );
  await handler.confirmCommissionPeriod({ id: genLock.id! }, ctx);
  const delLocked = await handler.deleteCommissionPeriod({ id: genLock.id! }, ctx);
  check("已锁定结算单不可删除", () => {
    eq(delLocked.ok, false, "被拒绝");
  });
  const list7 = await handler.listCommissionPeriods({ period }, ctx);
  check("已锁定单未被删除", () => {
    eq(list7.some((x) => x.id === genLock.id), true, "仍在列表");
  });

  const delMissing = await handler.deleteCommissionPeriod({ id: "not-exist" }, ctx);
  check("删除不存在的结算单被拒绝", () => {
    eq(delMissing.ok, false, "被拒绝");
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
  console.log(`\nhandler 端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
});
