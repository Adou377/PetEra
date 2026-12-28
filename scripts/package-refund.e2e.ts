// 套餐退款端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/package-refund.e2e.ts
//
// 验证目标（P0-1 / P0-2）：
//   1) 多张套餐整单退款 → **每一张**套餐卡都作废（历史缺陷：OrderItem.packageId 只记首张，
//      退款只作废一张，其余卡仍 ACTIVE 可核销，等于白送）
//   2) 多张套餐部分退款（退 N 张）→ 只作废 N 张，其余仍可用
//   3) 套餐核销退款 → 核销记录被冲销，套餐次数返还（历史缺陷：次数被永久占用）
//   4) 回归：普通服务行退款不受影响
//
// 用独立临时库，不碰开发库 prisma/dev.db。
// ⚠️ refundOrder 直接用全局 prisma 单例（模块初始化时读 DATABASE_URL），
//    所以必须在 import 之前覆盖 DATABASE_URL，且用动态 import 加载业务模块。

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
  const dir = mkdtempSync(join(tmpdir(), "petera-pkgrefund-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");

  try {
    // 建表：schema 同步到临时库
    const sqlPath = join(dir, "schema.sql");
    writeFileSync(sqlPath, await readSchemaSql(), "utf-8");
    execSync(`npx prisma db execute --file "${sqlPath}"`, {
      encoding: "utf-8",
      env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    });

    // 必须在覆盖 DATABASE_URL 之后动态 import：全局 prisma 单例在模块初始化时读取它
    process.env.DATABASE_URL = `file:${dbPath}`;
    const { prisma } = await import("@/lib/prisma");
    const { settleOrderTx, refundOrder } = await import("@/lib/ledger");
    const tx = prisma as never;

    // --- 准备数据 ---
    const category = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const service = await prisma.service.create({
      data: {
        categoryId: category.id,
        name: "基础洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });
    const member = await prisma.member.create({
      data: { name: "张小姐", phone: "13900000001", balance: 5000 },
    });
    const pkgType = await prisma.packageType.create({
      data: {
        kind: "COUNT",
        name: "洗护 10 次卡",
        price: 500,
        validMonths: 12,
        items: {
          create: [{ kind: "SERVICE", serviceId: service.id, quantity: 10 }],
        },
      },
    });

    const buy = (quantity: number, cents: number) =>
      settleOrderTx(tx, {
        memberId: member.id,
        staffId: null,
        lines: [
          {
            kind: "PACKAGE",
            refId: pkgType.id,
            name: pkgType.name,
            unitPriceCents: 50000,
            quantity,
            discount: 1,
          },
        ],
        payments: [{ method: "CASH", cents }],
      });

    const pkgItemOf = async (orderId: string) => {
      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      const item = order?.items.find((i) => i.kind === "PACKAGE");
      if (!item) throw new Error("未找到套餐订单行");
      return item;
    };

    // ============ 1) 多张套餐整单退款 → 全部作废 ============
    const buy3 = await buy(3, 150000);
    const cards3 = await prisma.package.findMany({
      where: { orderId: buy3.orderId },
      orderBy: { id: "asc" },
    });
    check("买 3 张套餐生成 3 张套餐卡", () => eq(cards3.length, 3, "卡数"));
    check("3 张卡初始均为 ACTIVE", () =>
      eq(cards3.filter((c) => c.status === "ACTIVE").length, 3, "ACTIVE 数"),
    );

    const item3 = await pkgItemOf(buy3.orderId);
    await refundOrder({
      orderId: buy3.orderId,
      items: [{ orderItemId: item3.id, quantity: 3, refundCents: 150000 }],
      staffId: null,
    });

    const after3 = await prisma.package.findMany({
      where: { orderId: buy3.orderId },
    });
    check("整单退款后 3 张卡全部作废", () =>
      eq(after3.filter((c) => c.status === "CANCELLED").length, 3, "CANCELLED 数"),
    );
    check("整单退款后无卡残留可用", () =>
      eq(after3.filter((c) => c.status === "ACTIVE").length, 0, "ACTIVE 数"),
    );

    // ============ 2) 部分退款（退 1 张）→ 只作废 1 张 ============
    const buy3b = await buy(3, 150000);
    const item3b = await pkgItemOf(buy3b.orderId);
    await refundOrder({
      orderId: buy3b.orderId,
      items: [{ orderItemId: item3b.id, quantity: 1, refundCents: 50000 }],
      staffId: null,
    });
    const after3b = await prisma.package.findMany({
      where: { orderId: buy3b.orderId },
    });
    check("部分退款：只作废退掉的那 1 张", () =>
      eq(after3b.filter((c) => c.status === "CANCELLED").length, 1, "CANCELLED 数"),
    );
    check("部分退款：其余 2 张仍可核销", () =>
      eq(after3b.filter((c) => c.status === "ACTIVE").length, 2, "ACTIVE 数"),
    );

    // 再次退款第 2 张：累计作废 2 张，剩 1 张可用
    await refundOrder({
      orderId: buy3b.orderId,
      items: [{ orderItemId: item3b.id, quantity: 1, refundCents: 50000 }],
      staffId: null,
    });
    const after3c = await prisma.package.findMany({
      where: { orderId: buy3b.orderId },
    });
    check("再次部分退款：累计作废 2 张", () =>
      eq(after3c.filter((c) => c.status === "CANCELLED").length, 2, "CANCELLED 数"),
    );
    check("再次部分退款：剩 1 张可用", () =>
      eq(after3c.filter((c) => c.status === "ACTIVE").length, 1, "ACTIVE 数"),
    );

    // ============ 3) 核销退款 → 次数返还 ============
    const buy1 = await buy(1, 50000);
    const card = await prisma.package.findFirst({
      where: { orderId: buy1.orderId },
    });
    if (!card) throw new Error("未找到已售套餐卡");

    const redeem = (quantity: number) =>
      settleOrderTx(tx, {
        memberId: member.id,
        staffId: null,
        lines: [
          {
            kind: "PACKAGE_REDEMPTION",
            refId: card.id,
            name: "基础洗浴",
            unitPriceCents: 0,
            quantity,
            discount: 1,
            redeemKind: "SERVICE",
          },
        ],
        payments: [{ method: "CASH", cents: 0 }],
      });

    const redeem1 = await redeem(1);
    const redemptions = await prisma.packageRedemption.findMany({
      where: { packageId: card.id },
    });
    check("核销 1 次生成 1 条核销记录", () =>
      eq(redemptions.length, 1, "核销记录数"),
    );

    const redeemOrder = await prisma.order.findUnique({
      where: { id: redeem1.orderId },
      include: { items: true },
    });
    const redeemItem = redeemOrder?.items.find(
      (i) => i.kind === "PACKAGE_REDEMPTION",
    );
    if (!redeemItem) throw new Error("未找到核销订单行");

    await refundOrder({
      orderId: redeem1.orderId,
      items: [{ orderItemId: redeemItem.id, quantity: 1, refundCents: 0 }],
      staffId: null,
    });
    const redemptionsAfter = await prisma.packageRedemption.findMany({
      where: { packageId: card.id },
    });
    check("核销退款后核销记录被冲销（次数返还）", () =>
      eq(redemptionsAfter.length, 0, "剩余核销记录数"),
    );

    // 核销满 10 次 → 卡置 USED_UP
    const redeemOrders = [];
    for (let i = 0; i < 10; i += 1) redeemOrders.push(await redeem(1));
    const cardFull = await prisma.package.findUnique({ where: { id: card.id } });
    check("核销满 10 次后套餐卡置 USED_UP", () =>
      eq(cardFull?.status, "USED_UP", "卡状态"),
    );

    let fullRejectMsg = "";
    try {
      await redeem(1);
    } catch (e) {
      fullRejectMsg = (e as Error).message;
    }
    check("核销用满后再核销被拒绝", () =>
      eq(/套餐不可用|套餐次数不足/.test(fullRejectMsg), true, fullRejectMsg),
    );

    // 退款其中 1 次 → 卡从 USED_UP 恢复 ACTIVE，能再核销
    const fullOrder = await prisma.order.findUnique({
      where: { id: redeemOrders[0]!.orderId },
      include: { items: true },
    });
    const fullItem = fullOrder?.items.find((i) => i.kind === "PACKAGE_REDEMPTION");
    if (!fullItem) throw new Error("未找到核销订单行");
    await refundOrder({
      orderId: redeemOrders[0]!.orderId,
      items: [{ orderItemId: fullItem.id, quantity: 1, refundCents: 0 }],
      staffId: null,
    });
    const cardRestored = await prisma.package.findUnique({ where: { id: card.id } });
    check("退款 1 次后套餐卡从 USED_UP 恢复为 ACTIVE", () =>
      eq(cardRestored?.status, "ACTIVE", "卡状态"),
    );

    let canRedeemAgain = true;
    try {
      await redeem(1);
    } catch {
      canRedeemAgain = false;
    }
    check("卡恢复后可再核销 1 次", () => eq(canRedeemAgain, true));

    // ============ 4) 回归：普通服务行退款正常 ============
    const svcOrder = await settleOrderTx(tx, {
      memberId: member.id,
      staffId: null,
      lines: [
        {
          kind: "SERVICE",
          refId: service.id,
          name: service.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
        },
      ],
      payments: [{ method: "CASH", cents: 10000 }],
    });
    const svcRow = await prisma.orderItem.findFirst({
      where: { orderId: svcOrder.orderId },
    });
    if (!svcRow) throw new Error("未找到服务订单行");
    await refundOrder({
      orderId: svcOrder.orderId,
      items: [{ orderItemId: svcRow.id, quantity: 1, refundCents: 10000 }],
      staffId: null,
    });
    const svcOrderAfter = await prisma.order.findUnique({
      where: { id: svcOrder.orderId },
    });
    check("回归：普通服务行整单退款后订单为 REFUNDED", () =>
      eq(svcOrderAfter?.status, "REFUNDED", "订单状态"),
    );
    check("回归：退款额记入订单 refundedAmount", () =>
      eq(Number(svcOrderAfter?.refundedAmount), 100, "退款额"),
    );
  } finally {
    const { prisma } = await import("@/lib/prisma");
    await prisma.$disconnect();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* 忽略：临时目录由系统回收 */
    }
  }

  console.log(`\n套餐退款端到端验证：${passed} 通过，${failures.length} 失败`);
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
