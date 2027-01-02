// WP4 回归（本机端）：改价信任边界——标准价按主数据锚定、显式改价（finalPriceCents）
// 允许上浮、本机模式不限制改价且不写审计（D-1/D-2/D-3 本机口径）。
// 跑法：npm run test:e2e（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-price-anchor-"));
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

  const { initRuntime, getPrisma } = await import("../electron/backend/runtime");
  initRuntime({ database: { url: `file:${dbPath}` }, dbFile: dbPath });
  const prisma = getPrisma();
  const pos = await import("../electron/backend/pos");
  const toYuan = (cents: number): number => cents / 100;
  const ctx = { userId: "u1", storeId: null, mode: "LOCAL", token: "" } as never;

  let passed = 0;
  const failures: string[] = [];
  async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(`${name}\n    ${msg}`);
      console.log(`  ✗ ${name}\n    ${msg}`);
    }
  }

  // ---------- 基础数据：标准价故意与客户端传价不同 ----------
  const category = await prisma.serviceCategory.create({ data: { name: "洗护" } });
  const service = await prisma.service.create({
    data: {
      categoryId: category.id,
      name: "标准洗护",
      standardPrice: 80, // 主数据 80 元
      durationMin: 30,
    },
  });
  const invCategory = await prisma.productCategory.create({ data: { name: "主粮" } });
  const product = await prisma.product.create({
    data: {
      categoryId: invCategory.id,
      name: "测试冻干",
      costPrice: 10,
      retailPrice: 60, // 主数据 60 元
      stock: 100,
    },
  });
  const sku = await prisma.productSku.create({
    data: { productId: product.id, name: "大袋", costPrice: 20, retailPrice: 90, stock: 50 },
  });

  await check("结算：客户端传错价/错名被主数据锚定（服务标准价 80 元）", async () => {
    const r = await pos.settleOrder(
      {
        memberId: null,
        lines: [
          {
            kind: "SERVICE",
            refId: service.id,
            name: "客户端瞎写的名字",
            unitPriceCents: 12345, // 客户端瞎写 123.45 元
            quantity: 1,
            discount: 1,
          },
        ],
        payments: [{ method: "CASH", cents: 8000 }],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    assert.equal(r.data.totalCents, 8000, "应按服务端标准价 80 元计价");
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: r.data.orderId },
      include: { items: true },
    });
    const item = order.items.find((i) => i.kind === "SERVICE")!;
    assert.equal(item.name, "标准洗护", "名称应取主数据");
    assert.equal(Number(item.unitPrice), 80);
  });

  await check("结算：带规格商品按规格价锚定（retailPrice 90 元）", async () => {
    const r = await pos.settleOrder(
      {
        memberId: null,
        lines: [
          {
            kind: "PRODUCT",
            refId: product.id,
            skuId: sku.id,
            skuName: "大袋",
            name: "客户端名字",
            unitPriceCents: 1111,
            quantity: 2,
            discount: 1,
          },
        ],
        payments: [{ method: "CASH", cents: 18000 }],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    assert.equal(r.data.totalCents, 18000, "2 × 90 元 = 180 元");
    // 库存原子扣减 2（锚定不得影响既有库存逻辑）
    const skuAfter = await prisma.productSku.findUniqueOrThrow({ where: { id: sku.id } });
    assert.equal(skuAfter.stock, 48);
  });

  await check("改价上浮：finalPriceCents 允许高于标准价（D-1）", async () => {
    const r = await pos.settleOrder(
      {
        memberId: null,
        lines: [
          {
            kind: "SERVICE",
            refId: service.id,
            name: "标准洗护",
            unitPriceCents: 8000,
            quantity: 1,
            discount: 1,
            finalPriceCents: 128000, // 改价 1280 元，远高于标准 80 元（如贵宾定制单）
          },
        ],
        payments: [{ method: "CASH", cents: 128000 }],
      },
      ctx
    );
    assert.equal(r.ok, true, `上浮改价应被允许：${r.ok ? "" : r.error}`);
    if (!r.ok) return;
    assert.equal(r.data.totalCents, 128000);
  });

  await check("挂单：客户端错价被锚定，挂单金额按主数据口径", async () => {
    const r = await pos.createPendingOrder(
      {
        memberId: null,
        items: [
          {
            kind: "SERVICE",
            refId: service.id,
            name: "瞎写",
            unitPriceCents: 999,
            quantity: 2,
            discount: 1,
          },
        ],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: r.data.id },
      include: { items: true },
    });
    assert.equal(Number(order.totalAmount), 160, "2 × 80 元 = 160 元");
    const item = order.items.find((i) => i.kind === "SERVICE")!;
    assert.equal(item.name, "标准洗护");
  });

  await check("本机模式不写改价审计（D-3 本机口径）", async () => {
    const logs = await prisma.auditLog.count();
    assert.equal(logs, 0, "本机模式全程不应产生 AuditLog");
  });

  await check("不存在的服务 refId 被拒绝", async () => {
    const r = await pos.settleOrder(
      {
        memberId: null,
        lines: [
          { kind: "SERVICE", refId: "non-exist", name: "幽灵服务", unitPriceCents: 100, quantity: 1, discount: 1 },
        ],
        payments: [{ method: "CASH", cents: 100 }],
      },
      ctx
    );
    assert.equal(r.ok, false, "不存在的服务应拒绝");
    if (r.ok) return;
    assert.match(r.error, /服务不存在/);
  });

  // ---------- 云端改价权限 gate（D-2）：HTTP 层拒绝语义由 gate 函数回归覆盖 ----------
  // 当前账号模型 StoreMember 全为 OWNER，降级即掉会话，无法在真实 HTTP 层构造非 OWNER 会话。
  await check("D-2 gate：CLOUD 模式非 OWNER 提交改价被拒 / OWNER 放行 / LOCAL 不限制", async () => {
    const { assertCanOverridePrices } = await import("../electron/backend/price-anchor");
    const cloudCtx = { userId: "u-cashier", storeId: "store-cashier", mode: "CLOUD", token: "" } as never;
    await prisma.storeMember.create({
      data: { storeId: "store-cashier", userId: "u-cashier", role: "CASHIER", status: "ACTIVE" },
    });
    await assert.rejects(
      assertCanOverridePrices(cloudCtx),
      /仅老板/,
      "云端非 OWNER 改价应被 gate 拒绝"
    );
    await prisma.storeMember.update({
      where: { storeId_userId: { storeId: "store-cashier", userId: "u-cashier" } },
      data: { role: "OWNER" },
    });
    await assertCanOverridePrices(cloudCtx); // OWNER 放行（不抛即过）
    const localCtx = { userId: "u1", storeId: null, mode: "LOCAL", token: "" } as never;
    await assertCanOverridePrices(localCtx); // 本机模式不限制（无 StoreMember 行也不抛）
  });

  await prisma.$disconnect();
  console.log(`\n改价锚定本机端回归：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
