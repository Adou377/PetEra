// WP3 回归：寄养草稿随挂单登记离店（服务端计费 + Boarding.orderId 关联），结算走寄养编排。
// 覆盖：挂单关单放笼位 / 服务端价覆盖客户端瞎写价 / 押金抵充结算 / 取消挂单后寄养保持已离店。
// 跑法：npm run test:e2e（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-boarding-hold-"));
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
  const { boardingDays } = await import("../src/lib/boarding-days");
  const toCents = (yuan: number): number => Math.round(yuan * 100);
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

  // ---------- 基础数据 ----------
  const member = await prisma.member.create({
    data: { name: "寄养挂单员", phone: "13700002222" },
  });
  const pet = await prisma.pet.create({
    data: { name: "挂单旺财", memberId: member.id },
  });
  const cage = await prisma.cage.create({
    data: { code: "H01", size: "MEDIUM", status: "OCCUPIED", dailyRate: 50 },
  });
  const category = await prisma.serviceCategory.create({ data: { name: "洗护" } });
  const service = await prisma.service.create({
    data: {
      categoryId: category.id,
      name: "基础洗护",
      standardPrice: 50,
      durationMin: 30,
    },
  });

  const checkInAt = new Date(Date.now() - 2 * 864e5); // 两天前入住
  let boardingSeq = 0;
  // 记录挂单 id → 关联 boardingId（结算用例回传寄养费行需要 refId）
  const boardingRefByOrder = new Map<string, string>();
  function boardingRefOf(orderId: string): string {
    const ref = boardingRefByOrder.get(orderId);
    assert.ok(ref, `挂单 ${orderId} 应已关联寄养`);
    return ref!;
  }
  async function createBoarding(): Promise<string> {
    boardingSeq += 1;
    const b = await prisma.boarding.create({
      data: {
        boardingNo: `BOR-HOLD-${boardingSeq}`,
        memberId: member.id,
        petId: pet.id,
        cageId: cage.id,
        checkInAt,
        expectedCheckOutAt: new Date(Date.now() + 864e5),
        dailyRate: 50,
        deposit: 50,
        status: "CHECKED_IN",
      },
    });
    await prisma.cage.update({ where: { id: cage.id }, data: { status: "OCCUPIED" } });
    return b.id;
  }

  // ---------- 1. 挂单带寄养草稿：服务端计费覆盖客户端价 + 关单放笼位 ----------
  await check("挂单带寄养草稿：Boarding 登记离店并挂到挂单，笼位释放", async () => {
    const boardingId = await createBoarding();
    const r = await pos.createPendingOrder(
      {
        memberId: member.id,
        items: [
          // 客户端寄养费行带错误价，必须被服务端价覆盖
          { kind: "BOARDING_FEE", refId: boardingId, name: "客户端瞎写价", unitPriceCents: 99999, quantity: 1, discount: 1 },
          { kind: "SERVICE", refId: service.id, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1 },
        ],
        boardingDrafts: [
          {
            boardingId,
            actualCheckOutAt: new Date().toISOString(),
            discountCents: 0,
            extraFeeCents: 0,
          },
        ],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    const fee = await prisma.orderItem.findFirst({
      where: { orderId: r.data.id, kind: "BOARDING_FEE" },
    });
    assert.ok(fee, "挂单应含服务端生成的寄养费行");
    // 天数按本地自然日口径（与 boardingDays 同一实现）计算标准价；客户端 999.99 元必须被覆盖
    const expectedFeeCents =
      boardingDays(checkInAt, new Date()) * 5000;
    assert.equal(
      toCents(Number(fee!.unitPrice)),
      expectedFeeCents,
      `寄养费行应为服务端标准价 ${expectedFeeCents / 100} 元，实际 ${Number(fee!.unitPrice)}`
    );
    assert.match(fee!.name ?? "", /寄养结算 · BOR-HOLD-1（挂单旺财）/, "寄养费行命名应与离店登记口径一致");
    const b = await prisma.boarding.findUniqueOrThrow({ where: { id: boardingId } });
    assert.equal(b.status, "CHECKED_OUT", "挂单时寄养应登记离店");
    assert.equal(b.orderId, r.data.id, "Boarding.orderId 应挂到挂单");
    boardingRefByOrder.set(r.data.id, b.id);
    assert.equal(Number(b.totalFee), expectedFeeCents / 100, "寄养记录应记标准费");
    const cageAfter = await prisma.cage.findUniqueOrThrow({ where: { id: cage.id } });
    assert.equal(cageAfter.status, "FREE", "笼位应释放");
    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.data.id } });
    // 服务 50 + 寄养标准费
    assert.equal(
      Number(order.totalAmount),
      expectedFeeCents / 100 + 50,
      "挂单金额应为服务端计费合计"
    );
    assert.equal(order.status, "PENDING");
  });

  // ---------- 2. 结算挂单：走寄养编排，押金抵充 ----------
  await check("结算寄养挂单：押金抵充货款，实收=应收-押金", async () => {
    const pending = await prisma.order.findFirstOrThrow({
      where: { status: "PENDING", memberId: member.id },
      include: { items: true },
    });
    const payableYuan = Number(pending.totalAmount);
    const cashYuan = payableYuan - 50; // 押金 50 元抵充
    // 与真实前端一致：载入待结算单后把全部行（含寄养费行）回传结算
    const lines = pending.items.map((i) => ({
      kind: i.kind as "SERVICE" | "BOARDING_FEE",
      refId: i.kind === "SERVICE" ? service.id : boardingRefOf(pending.id),
      name: i.name ?? "",
      unitPriceCents: toCents(Number(i.unitPrice)),
      quantity: i.quantity,
      discount: 1,
    }));
    // 押金抵充后应付现金
    const r = await pos.settleOrder(
      {
        orderId: pending.id,
        memberId: member.id,
        lines,
        payments: [{ method: "CASH", cents: toCents(cashYuan) }],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    const order = await prisma.order.findUniqueOrThrow({ where: { id: pending.id } });
    assert.equal(order.status, "PAID", "结算后订单应为 PAID");
    assert.equal(Number(order.actualAmount), payableYuan, "实收应含押金抵充部分（DEPOSIT+CASH）");
    const payments = await prisma.paymentRecord.findMany({
      where: { orderId: pending.id },
    });
    const deposit = payments.find((p) => p.method === "DEPOSIT");
    assert.ok(deposit, "应有押金抵充支付行");
    assert.equal(toCents(Number(deposit!.amount)), 5000);
    const cash = payments.find((p) => p.method === "CASH");
    assert.ok(cash, "应有现金支付行");
    assert.equal(toCents(Number(cash!.amount)), toCents(cashYuan));
    const b = await prisma.boarding.findFirstOrThrow({ where: { orderId: pending.id } });
    assert.equal(b.status, "CHECKED_OUT");
  });

  // ---------- 3. 取消寄养挂单：订单取消，寄养保持已离店（与预登记语义一致） ----------
  await check("取消寄养挂单：订单 CANCELLED，寄养保持已离店不回滚", async () => {
    const boardingId = await createBoarding();
    const r = await pos.createPendingOrder(
      {
        memberId: member.id,
        items: [
          { kind: "BOARDING_FEE", refId: boardingId, name: "寄养", unitPriceCents: 10000, quantity: 1, discount: 1 },
        ],
        boardingDrafts: [
          {
            boardingId,
            actualCheckOutAt: new Date().toISOString(),
            discountCents: 0,
            extraFeeCents: 0,
          },
        ],
      },
      ctx
    );
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    const c = await pos.cancelPendingOrder({ orderId: r.data.id }, ctx);
    assert.equal(c.ok, true, c.ok ? "" : c.error);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.data.id } });
    assert.equal(order.status, "CANCELLED");
    const b = await prisma.boarding.findUniqueOrThrow({ where: { id: boardingId } });
    assert.equal(b.status, "CHECKED_OUT", "取消挂单不回滚离店登记（与预登记语义一致）");
  });

  // ---------- 4. 会员不一致：草稿寄养不属于挂单会员应拒绝 ----------
  await check("会员不一致：寄养不属于挂单会员时挂单被拒绝", async () => {
    const other = await prisma.member.create({
      data: { name: "无关会员", phone: "13700003333" },
    });
    const boardingId = await createBoarding();
    const r = await pos.createPendingOrder(
      {
        memberId: other.id,
        items: [
          { kind: "BOARDING_FEE", refId: boardingId, name: "寄养", unitPriceCents: 10000, quantity: 1, discount: 1 },
        ],
        boardingDrafts: [
          {
            boardingId,
            actualCheckOutAt: new Date().toISOString(),
            discountCents: 0,
            extraFeeCents: 0,
          },
        ],
      },
      ctx
    );
    assert.equal(r.ok, false, "应拒绝不属于挂单会员的寄养草稿");
    if (r.ok) return;
    assert.match(r.error, /不属于挂单会员/);
    const b = await prisma.boarding.findUniqueOrThrow({ where: { id: boardingId } });
    assert.equal(b.status, "CHECKED_IN", "拒绝后寄养应仍在住");
  });

  await prisma.$disconnect();
  console.log(`\n寄养挂单回归：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
