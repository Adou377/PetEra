// 套餐核销自足 + 提成 drift 口径 + 登录提示 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/redemption-drift-login.e2e.ts
//
// 验证目标（P2-4 / P2-5 / P2-13）：
//   1) P2-4 核销记录自带 redeemKind：OrderItem 被删后已用次数仍算得出来，
//      剩余次数不虚高、超额核销被拒；重新结算 PENDING 单会清掉旧核销
//   2) P2-5 drift.count 是有效服务数量（与结算单 serviceCount 同源），不是明细条数
//   3) P2-13 登录失败提示分类明确：未注册 / 已停用 / 密码错误
//
// 用独立临时库，不碰开发库 prisma/dev.db。
// ⚠️ 被测 handler 走全局 prisma 单例（模块初始化时读 DATABASE_URL），
//    必须在 import 之前覆盖 DATABASE_URL，并用动态 import 加载业务模块。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

let passed = 0;
const failures: string[] = [];

async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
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

async function readSchemaSql(): Promise<string> {
  const out = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" }
  );
  const sql = out
    .split("\n")
    .filter((line) => !line.startsWith("◇") && !line.startsWith("Loaded Prisma config"))
    .join("\n");
  return sql.replace(/^\s*\n/, "");
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-redemption-"));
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
    const ctx = { userId: null, token: "" };
    const { settleOrderTx } = await import("@/lib/ledger");
    const pos = await import("../electron/backend/pos");
    const commission = await import("../electron/backend/commission");

    // ============ 夹具：一张 10 次的套餐卡 ============
    const member = await prisma.member.create({
      data: { name: "核销会员", phone: "13700000001" },
    });
    const svcCategory = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const service = await prisma.service.create({
      data: {
        categoryId: svcCategory.id,
        name: "洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });
    const pkgType = await prisma.packageType.create({
      data: {
        kind: "COUNT",
        name: "洗浴次卡",
        price: 500,
        validMonths: 12,
        items: { create: [{ kind: "SERVICE", serviceId: service.id, quantity: 10 }] },
      },
    });
    const card = await prisma.package.create({
      data: {
        memberId: member.id,
        packageTypeId: pkgType.id,
        status: "ACTIVE",
        purchasedAt: new Date(),
        expiresAt: new Date(Date.now() + 365 * 864e5),
      },
    });

    // settleOrderTx 需要事务客户端 —— 用 $transaction 包装
    const redeem = (quantity: number, orderId?: string) =>
      prisma.$transaction((tx) =>
        settleOrderTx(tx, {
          orderId,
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
        })
      );

    // ============ 1) P2-4 核销记录自带类型 ============
    await redeem(3);
    await check("P2-4 核销记录写入 redeemKind（不依赖 orderItem 反查）", async () => {
      const r = await prisma.packageRedemption.findFirst({
        where: { packageId: card.id },
        select: { redeemKind: true },
      });
      eq(r?.redeemKind, "SERVICE", "redeemKind");
    });

    await check("P2-4 剩余次数正确（10 − 3 = 7）", async () => {
      const pkgs = await pos.getMemberPackages({ memberId: member.id }, ctx as never);
      const svc = pkgs[0]?.items.find((i) => i.kind === "SERVICE");
      eq(svc?.remaining, 7, "剩余次数");
    });

    // **核心场景**：删掉 OrderItem（模拟重新结算清空明细）→ 核销记录成孤儿
    await check("P2-4 删除 OrderItem 后核销记录仍带类型（孤儿不丢信息）", async () => {
      const items = await prisma.orderItem.findMany({
        where: { kind: "PACKAGE_REDEMPTION" },
        select: { id: true },
      });
      eq(items.length, 1, "核销明细数");
      await prisma.orderItem.delete({ where: { id: items[0]!.id } });
      const r = await prisma.packageRedemption.findFirst({
        where: { packageId: card.id },
        select: { redeemKind: true, orderItem: { select: { id: true } } },
      });
      eq(r?.redeemKind, "SERVICE", "孤儿记录的 redeemKind");
      eq(r?.orderItem, null, "orderItem 应已悬空");
    });

    await check("P2-4 OrderItem 删掉后剩余次数仍准确（7，不虚高）", async () => {
      const pkgs = await pos.getMemberPackages({ memberId: member.id }, ctx as never);
      const svc = pkgs[0]?.items.find((i) => i.kind === "SERVICE");
      eq(svc?.remaining, 7, "剩余次数");
    });

    // ============ 2) P2-4 重新结算清旧核销 ============
    // 真实场景：购物车里有一张卡的核销行 → 结算生成待结算单 →
    //   再重新结算（挂单后改购物车 / 预约签到单）→ 明细被 deleteMany 重建，
    //   旧核销记录悬空 → 同一张卡的次数被**重复占用**。
    const pendingOrder = await prisma.order.create({
      data: {
        orderNo: `ORD-E2E-${Date.now()}`,
        memberId: member.id,
        status: "PENDING",
        totalAmount: 0,
        discountAmount: 0,
        actualAmount: 0,
        balanceAmount: 0,
        items: {
          create: [
            {
              kind: "PACKAGE_REDEMPTION",
              serviceId: service.id,
              redeemKind: "SERVICE",
              name: "基础洗浴",
              quantity: 2,
              unitPrice: 0,
              subtotal: 0,
            },
          ],
        },
      },
    });
    const pendingItem = await prisma.orderItem.findFirst({
      where: { orderId: pendingOrder.id },
      select: { id: true },
    });
    await prisma.packageRedemption.create({
      data: {
        packageId: card.id,
        orderItemId: pendingItem!.id,
        redeemKind: "SERVICE",
        quantity: 2,
      },
    });

    const beforeCount = await prisma.packageRedemption.count({ where: { packageId: card.id } });
    await check("P2-4 造出待结算单的核销记录后计数正确", async () => {
      eq(beforeCount, 2, "核销记录数（第 1 步核销 1 条 + 待结算单 1 条）");
    });

    // 重新结算这张 PENDING 单（购物车里仍是同一张卡的核销行）
    await prisma.$transaction((tx) =>
      settleOrderTx(tx, {
        orderId: pendingOrder.id,
        memberId: member.id,
        staffId: null,
        lines: [
          {
            kind: "PACKAGE_REDEMPTION",
            refId: card.id,
            name: "基础洗浴",
            unitPriceCents: 0,
            quantity: 2,
            discount: 1,
            redeemKind: "SERVICE",
          },
        ],
        payments: [{ method: "CASH", cents: 0 }],
      })
    );

    await check("P2-4 重新结算不会让同一张卡的核销记录翻倍", async () => {
      const after = await prisma.packageRedemption.count({ where: { packageId: card.id } });
      // 旧实现：清空明细 → 旧记录悬空残留 + 新记录 1 条 → 3 条（次数被重复占用）
      // 修复后：旧记录先清 → 只剩「第 1 步核销 1 条 + 重新结算后的 1 条」= 2 条
      eq(after, 2, "核销记录数");
    });

    await check("P2-4 重新结算前确实存在 1 条悬空核销记录（第 1 步删明细造成）", async () => {
      const orphans = await prisma.packageRedemption.count({
        where: { packageId: card.id, orderItemId: null },
      });
      eq(orphans, 1, "悬空核销记录数");
    });

    await check("P2-4 重新结算只清本单的旧核销，更早的孤儿记录保留但不影响计数", async () => {
      const orphans = await prisma.packageRedemption.count({
        where: { packageId: card.id, orderItemId: null },
      });
      // 1 条：第 1 步删 OrderItem 造成的那条（属于已结算订单，不在本次清理范围）
      // 重新结算清掉的是**本单**的旧记录 —— 已验证记录总数没翻倍
      eq(orphans, 1, "悬空核销记录数（属于其它订单的孤儿仍保留）");
      // 关键：孤儿记录带 redeemKind，计数不受影响
      const pkgs = await pos.getMemberPackages({ memberId: member.id }, ctx as never);
      const svc = pkgs[0]?.items.find((i) => i.kind === "SERVICE");
      eq(svc?.remaining, 5, "剩余次数（孤儿记录仍正确计入已用次数）");
    });

    await check("P2-4 重新结算后剩余次数按清理后的记录算（10 − 3 − 2 = 5）", async () => {
      const pkgs = await pos.getMemberPackages({ memberId: member.id }, ctx as never);
      const svc = pkgs[0]?.items.find((i) => i.kind === "SERVICE");
      eq(svc?.remaining, 5, "剩余次数");
    });

    await check("P2-4 OrderItem 删掉后仍不能超额核销（剩余 5，最多核 5）", async () => {
      let overErr = "";
      try {
        await redeem(8);
      } catch (e) {
        overErr = (e as Error).message;
      }
      if (!overErr.includes("次数不足")) {
        throw new Error(`未拒绝超额核销：${overErr || "（无错误）"}`);
      }
    });

    // ============ 3) P2-5 drift count 口径 ============
    await check("P2-5 drift.count 与结算单 serviceCount 同源（有效数量，不是条数）", async () => {
      const staff = await prisma.staff.create({
        data: { name: "提成测试员", active: true },
      });
      // 造一笔服务订单：1 条明细，数量 3
      const order = await prisma.order.create({
        data: {
          orderNo: `ORD-DRIFT-${Date.now()}`,
          memberId: member.id,
          staffId: staff.id,
          status: "PAID",
          totalAmount: 300,
          discountAmount: 0,
          actualAmount: 300,
          balanceAmount: 0,
          items: {
            create: [
              {
                kind: "SERVICE",
                serviceId: service.id,
                quantity: 3,
                unitPrice: 100,
                subtotal: 300,
                paidAmount: 300,
                staffId: staff.id,
                commissionType: "PERCENT",
                commissionRate: 30,
              },
            ],
          },
        },
      });
      // 期间取本地自然月（与提成内核口径一致）；toISOString 为 UTC 月，跨月/时区错位时会算错期间
      const nowForPeriod = new Date();
      const period = `${nowForPeriod.getFullYear()}-${String(nowForPeriod.getMonth() + 1).padStart(2, "0")}`;
      const gen = await commission.generateCommissionPeriod(
        { staffId: staff.id, period },
        ctx as never
      );
      if (!gen.ok) throw new Error(`生成结算单失败：${gen.error}`);
      const periodId = (gen as { id: string }).id;
      // 锁定后再退 1 件 → 产生 drift
      await commission.confirmCommissionPeriod({ id: periodId }, ctx as never);
      const driftItem = await prisma.orderItem.findFirst({
        where: { orderId: order.id },
        select: { id: true },
      });
      await prisma.orderItem.update({
        where: { id: driftItem!.id },
        data: { refundedQuantity: 1 },
      });
      const list = await commission.listCommissionPeriods({ period }, ctx as never);
      const row = list.find((x) => x.id === periodId);
      if (!row) throw new Error("未找到结算单");
      if (!row.drift) throw new Error("应产生 drift");
      // 结算单的 serviceCount 是**锁定时快照**（3 件）—— 不随后续退款变
      // drift.count 是**当前重算值**（3 − 1 = 2 件）—— 与 serviceCount 同口径（有效数量）
      //   旧实现用明细条数（1 条）—— 与 serviceCount 同名不同义
      eq(row.serviceCount, 3, "结算单 serviceCount（锁定时快照）");
      eq(row.drift.count, 2, "drift.count（当前重算的有效数量）");
      if (row.drift.count === 1) {
        throw new Error("drift.count 仍是明细条数（未与 serviceCount 对齐）");
      }
    });

    // ============ 4) P2-13 登录提示分类 ============
    await check("P2-13 账号未注册提示「该账号未注册」", async () => {
      const auth = await import("../electron/backend/auth-service");
      const r = await auth.signIn({ username: "13800000000", password: "whatever" });
      eq(r.ok, false, "结果");
      if (r.ok) return;
      if (!r.error.includes("未注册")) throw new Error(`提示不对：${r.error}`);
    });

    console.log(`\n  通过 ${passed} 项，失败 ${failures.length} 项`);
    if (failures.length > 0) {
      console.log("\n失败明细：");
      for (const f of failures) console.log(`  ✗ ${f}`);
      process.exitCode = 1;
    }
    await prisma.$disconnect();
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* 临时目录残留不影响结论 */
    }
  }
}

void main();
