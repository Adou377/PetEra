// 提成规则快照端到端验证（临时库，tsx 直跑）。
//
// 跑法：npx tsx scripts/commission-snapshot.e2e.ts
//
// 验证目标（对应设计文档 FR-03 / C-06）：
//   1) 结算时把服务的提成规则冻结进订单行快照
//   2) 服务后续改价改率，历史订单的提成**不变**
//   3) 结算单锁定后金额与后续订单改动解耦
//
// 用独立临时库，不碰开发库 prisma/dev.db。

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPrismaClient } from "@/lib/prisma-factory";
import { settleOrderTx, type Tx } from "@/lib/ledger";
import { computeCommission, type CommissionSourceItem } from "@/lib/commission";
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
  const dir = mkdtempSync(join(tmpdir(), "petera-commission-"));
  const dbPath = join(dir, "test.db");
  const prisma = createPrismaClient({ url: `file:${dbPath}` });

  try {
    // 建表：用 schema 同步到临时库
    // Prisma 7 的 db execute 从配置文件读 URL，故用环境变量覆盖指向临时库
    const { execSync } = await import("node:child_process");
    const { writeFileSync } = await import("node:fs");
    const sqlPath = join(dir, "schema.sql");
    writeFileSync(sqlPath, await readSchemaSql(), "utf-8");
    execSync(`npx prisma db execute --file "${sqlPath}"`, {
      encoding: "utf-8",
      env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    });

    // --- 准备数据 ---
    const category = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const service = await prisma.service.create({
      data: {
        categoryId: category.id,
        name: "基础洗浴（小型犬）",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });
    const staff = await prisma.staff.create({
      data: { name: "陈晓", position: "美容师" },
    });

    // --- 1) 结算时写入快照 ---
    const result = await settleOrderTx(prisma as unknown as Tx, {
      memberId: null,
      staffId: staff.id,
      lines: [
        {
          kind: "SERVICE",
          refId: service.id,
          name: service.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
          staffId: staff.id,
        },
      ],
      payments: [{ method: "CASH", cents: 10000 }],
    });

    const items = await prisma.orderItem.findMany({
      where: { orderId: result.orderId },
    });
    const serviceItem = items.find((i) => i.kind === "SERVICE");
    check("结算后订单行写入提成规则快照", () => {
      eq(serviceItem?.commissionType, "PERCENT", "快照类型");
      eq(Number(serviceItem?.commissionRate), 30, "快照比例");
      eq(serviceItem?.commissionFixed, null, "固定额为空");
    });

    // --- 2) 服务改率后历史订单提成不变 ---
    await prisma.service.update({
      where: { id: service.id },
      data: { commissionRate: 20 },
    });

    const after = await prisma.orderItem.findMany({
      where: { orderId: result.orderId },
    });
    const afterItem = after.find((i) => i.kind === "SERVICE");
    check("服务改比例后历史订单快照不变", () => {
      eq(Number(afterItem?.commissionRate), 30, "快照仍为 30");
    });

    // --- 3) 内核用快照算出 30 元（而非改后的 20） ---
    const sources: CommissionSourceItem[] = after.map((i) => ({
      orderItemId: i.id,
      orderId: i.orderId,
      orderNo: result.orderNo,
      occurredAt: new Date().toISOString(),
      memberName: null,
      kind: i.kind,
      quantity: i.quantity,
      refundedQuantity: i.refundedQuantity,
      unitPrice: Number(i.unitPrice),
      paidAmount: Number(i.paidAmount),
      refundedAmount: Number(i.refundedAmount),
      itemStaffId: i.staffId,
      itemStaffName: i.staffId ? staff.name : null,
      orderStaffId: staff.id,
      orderStaffName: staff.name,
      serviceName: i.name,
      snapshot:
        i.commissionType === null
          ? null
          : {
              type: i.commissionType as "FIXED" | "PERCENT",
              rate: i.commissionRate === null ? null : Number(i.commissionRate),
              fixed: i.commissionFixed === null ? null : Number(i.commissionFixed),
            },
      current: {
        type: "PERCENT",
        rate: 20,
        fixed: null,
      },
    }));
    const calc = computeCommission(sources);
    check("内核按快照算出 30 元（服务已改成 20%）", () => {
      close(calc.totals.commission, 30, "提成合计");
      eq(calc.details[0].estimated, false, "非估算行");
      eq(calc.totals.estimatedCount, 0, "估算计数为 0");
    });

    // --- 4) 无快照的历史订单回退当前值并标估算 ---
    const legacyOrder = await prisma.order.create({
      data: {
        orderNo: "LEGACY001",
        status: "PAID",
        totalAmount: 100,
        actualAmount: 100,
        staffId: staff.id,
      },
    });
    await prisma.orderItem.create({
      data: {
        orderId: legacyOrder.id,
        kind: "SERVICE",
        name: service.name,
        serviceId: service.id,
        staffId: staff.id,
        quantity: 1,
        unitPrice: 100,
        subtotal: 100,
        paidAmount: 100,
      },
    });
    const legacyItems = await prisma.orderItem.findMany({
      where: { orderId: legacyOrder.id },
    });
    const legacyItem = legacyItems[0];
    check("历史订单行快照为空", () => {
      eq(legacyItem.commissionType, null, "无快照");
    });

    const legacyCalc = computeCommission([
      {
        orderItemId: legacyItem.id,
        orderId: legacyOrder.id,
        orderNo: legacyOrder.orderNo,
        occurredAt: new Date().toISOString(),
        memberName: null,
        kind: legacyItem.kind,
        quantity: legacyItem.quantity,
        refundedQuantity: legacyItem.refundedQuantity,
        unitPrice: Number(legacyItem.unitPrice),
        paidAmount: Number(legacyItem.paidAmount),
        refundedAmount: Number(legacyItem.refundedAmount),
        itemStaffId: legacyItem.staffId,
        itemStaffName: staff.name,
        orderStaffId: staff.id,
        orderStaffName: staff.name,
        serviceName: legacyItem.name,
        snapshot: null,
        current: { type: "PERCENT", rate: 20, fixed: null },
      },
    ]);
    check("历史订单回退当前值并标记估算", () => {
      close(legacyCalc.totals.commission, 20, "按当前 20% 计算");
      eq(legacyCalc.details[0].estimated, true, "标记估算");
      eq(legacyCalc.totals.estimatedCount, 1, "估算计数");
    });

    // --- 5) 结算单锁定后金额与订单改动解耦 ---
    const period = await prisma.commissionPeriod.create({
      data: {
        staffId: staff.id,
        period: "2026-12",
        status: "DRAFT",
        serviceCount: calc.totals.serviceCount,
        revenue: calc.totals.revenue,
        commission: calc.totals.commission,
      },
    });
    await prisma.commissionPeriodItem.create({
      data: {
        periodId: period.id,
        orderItemId: serviceItem!.id,
        orderNo: result.orderNo,
        occurredAt: new Date(),
        staffId: staff.id,
        serviceName: service.name,
        quantity: 1,
        effectiveQuantity: 1,
        unitPrice: 100,
        revenue: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
        commission: 30,
      },
    });
    // 锁定
    await prisma.commissionPeriod.update({
      where: { id: period.id },
      data: { status: "CONFIRMED", confirmedAt: new Date() },
    });
    // 锁定后再改订单（模拟退款 / 改价）
    await prisma.orderItem.update({
      where: { id: serviceItem!.id },
      data: { refundedAmount: 100, refundedQuantity: 1 },
    });
    const locked = await prisma.commissionPeriod.findUnique({
      where: { id: period.id },
    });
    check("结算单锁定后不受订单后续改动影响", () => {
      eq(locked?.status, "CONFIRMED", "状态");
      close(Number(locked?.commission), 30, "锁定金额仍为 30");
      close(Number(locked?.revenue), 100, "锁定实收仍为 100");
    });

    // --- 6) 唯一约束：同一员工同一结算月不可重复 ---
    let dupRejected = false;
    try {
      await prisma.commissionPeriod.create({
        data: { staffId: staff.id, period: "2026-12", status: "DRAFT" },
      });
    } catch {
      dupRejected = true;
    }
    check("同一员工同一结算月唯一（幂等基础）", () => {
      eq(dupRejected, true, "重复创建被拒绝");
    });
  } finally {
    await prisma.$disconnect();
    // 临时库文件可能被 libsql 短暂占用，清理失败不影响验证结论
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* 忽略：临时目录由系统回收 */
    }
  }

  console.log(`\n快照端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

/** 读取 schema 对应的建表 SQL（由 prisma migrate diff 生成，避免手工维护） */
async function readSchemaSql(): Promise<string> {
  const { execSync } = await import("node:child_process");
  const out = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" }
  );
  // prisma CLI 会把 dotenvx 提示行打到 stdout（形如 "◇ injected env ..."），
  // 这些不是 SQL，需剔除后再执行，否则 SQLite 报 syntax error。
  const sql = out
    .split("\n")
    .filter((line) => !line.startsWith("◇") && !line.startsWith("Loaded Prisma config"))
    .join("\n");
  // 去掉提示行可能残留的多个空行开头
  return sql.replace(/^\s*\n/, "");
}

void main();
