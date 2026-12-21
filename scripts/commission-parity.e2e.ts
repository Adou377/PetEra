// 看板与提成页「同源同数」验证（真实 DB）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/commission-parity.e2e.ts
//
// 验证目标（设计文档 FR-04）：
//   看板的提成汇总 与 提成页的提成汇总 必须完全一致 ——
//   因为两者现在调用的是同一个内核 `@/lib/commission`。
//
// 这是 S5 改造的核心验收：改造前看板有一份独立实现，口径必然漂移。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "petera-parity-"));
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
  const { settleOrderTx } = await import("@/lib/ledger");
  const { getDashboardData } = await import("@/lib/dashboard");
  const handler = await import("../electron/backend/commission");
  const ctx = { userId: "u1", token: "t" } as never;

  try {
    // --- 造数据：覆盖各种口径场景 ---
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
    const nail = await prisma.service.create({
      data: {
        categoryId: cat.id,
        name: "指甲修剪",
        standardPrice: 30,
        commissionType: "FIXED",
        commissionFixed: 5,
      },
    });
    const chen = await prisma.staff.create({ data: { name: "陈晓", position: "美容师" } });
    const lin = await prisma.staff.create({ data: { name: "林悦", position: "洗护助理" } });

    // 陈晓：8 折洗浴 → 实收 80 → 提成 24
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: chen.id,
      lines: [
        {
          kind: "SERVICE",
          refId: wash.id,
          name: wash.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
          finalPriceCents: 8000,
          staffId: chen.id,
        },
      ],
      payments: [{ method: "CASH", cents: 8000 }],
    });
    // 林悦：指甲 2 件 → 固定 5×2 = 10
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: lin.id,
      lines: [
        {
          kind: "SERVICE",
          refId: nail.id,
          name: nail.name,
          unitPriceCents: 3000,
          quantity: 2,
          discount: 1,
          staffId: lin.id,
        },
      ],
      payments: [{ method: "CASH", cents: 6000 }],
    });
    // 老板自单 → 未归属
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: null,
      lines: [
        {
          kind: "SERVICE",
          refId: wash.id,
          name: wash.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 10000 }],
    });

    // --- 核心对比 ---
    const dash = await getDashboardData({ preset: "thisMonth" });
    const page = await handler.getCommissionOverview({ preset: "thisMonth" }, ctx);

    check("看板与提成页：提成合计完全一致", () => {
      close(dash.commissionTotal, page.totals.commission, "提成合计");
    });

    check("看板与提成页：员工行逐个一致", () => {
      const dashMap = new Map(dash.commission.map((c) => [c.staffId, c]));
      const pageRows = page.byStaff.filter((r) => !r.unassigned);
      eq(dashMap.size, pageRows.length, "员工行数");
      for (const row of pageRows) {
        const d = dashMap.get(row.staffId as string);
        if (!d) throw new Error(`看板缺少员工 ${row.staffName}`);
        eq(d.staffName, row.staffName, `${row.staffName} 姓名`);
        close(d.commission, row.commission, `${row.staffName} 提成`);
        close(d.revenue, row.revenue, `${row.staffName} 实收`);
        eq(d.serviceCount, row.serviceCount, `${row.staffName} 单数`);
      }
    });

    check("看板与提成页：合计含未归属，两边总额口径一致", () => {
      // 看板 commissionTotal 含未归属（老板自单），提成页合计也含未归属
      const unassigned = page.byStaff.find((r) => r.unassigned);
      const employeeSum = page.byStaff
        .filter((r) => !r.unassigned)
        .reduce((s, r) => s + r.commission, 0);
      close(employeeSum + (unassigned?.commission ?? 0), page.totals.commission, "提成页闭合");
      // 看板总额 = 员工行之和 + 未归属
      const dashEmployeeSum = dash.commission.reduce((s, c) => s + c.commission, 0);
      close(dashEmployeeSum + (unassigned?.commission ?? 0), dash.commissionTotal, "看板闭合");
      close(dash.commissionTotal, page.totals.commission, "两边总额");
    });

    check("看板不展示未归属行（由提成页单列说明）", () => {
      const hasUnassigned = dash.commission.some((c) => c.staffName.includes("未归属"));
      eq(hasUnassigned, false, "看板无未归属行");
      eq(page.byStaff.some((r) => r.unassigned), true, "提成页有未归属行");
    });

    check("改造后仍按实收净额计提（C-01 口径未回退）", () => {
      const chenRow = page.byStaff.find((r) => r.staffId === chen.id);
      close(chenRow?.commission ?? 0, 24, "陈晓提成（80×30%）");
      close(chenRow?.revenue ?? 0, 80, "陈晓实收");
    });

    check("固定提成按件计（C-05 口径未回退）", () => {
      const linRow = page.byStaff.find((r) => r.staffId === lin.id);
      close(linRow?.commission ?? 0, 10, "林悦提成（2 件 × 5）");
    });

    check("改服务比例不影响历史订单提成（快照生效）", async () => {
      await prisma.service.update({
        where: { id: wash.id },
        data: { commissionRate: 20 },
      });
      const dash2 = await getDashboardData({ preset: "thisMonth" });
      const page2 = await handler.getCommissionOverview({ preset: "thisMonth" }, ctx);
      close(dash2.commissionTotal, 24 + 10 + 30, "改率后总额不变");
      close(page2.totals.commission, 24 + 10 + 30, "改率后提成页总额不变");
      close(dash2.commissionTotal, page2.totals.commission, "改率后两边仍一致");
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
  console.log(`\n看板/提成页同源同数验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
});
