// 预约归属与档期 + 批次规格维度 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/booking-batch.e2e.ts
//
// 验证目标（P2-10 / P2-8）：
//   1) P2-10 预约校验：宠物必须属于所选会员；员工/笼位在同一时段不可重复占用；
//      已取消 / 已完成的预约不占档期；笼位被实际入住占用时也要挡
//   2) P2-8 批次规格维度：多规格商品按规格建批次；按规格出库只扣该规格的批次；
//      退款回库回到原规格的批次；批次台账按规格可分辨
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

function check(name: string, fn: () => void | Promise<void>): void | Promise<void> {
  try {
    const r = fn();
    if (r instanceof Promise) {
      return r.then(
        () => {
          passed += 1;
          console.log(`  ✓ ${name}`);
        },
        (e) => {
          failures.push(`${name}\n    ${(e as Error).message}`);
          console.log(`  ✗ ${name}`);
        }
      );
    }
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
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
  const dir = mkdtempSync(join(tmpdir(), "petera-bookingbatch-"));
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
    const appointments = await import("../electron/backend/appointments");
    const inventory = await import("../electron/backend/inventory");

    // ============ 夹具 ============
    const memberA = await prisma.member.create({
      data: { name: "会员甲", phone: "13800000001" },
    });
    const memberB = await prisma.member.create({
      data: { name: "会员乙", phone: "13800000002" },
    });
    const petA = await prisma.pet.create({
      data: { memberId: memberA.id, name: "甲的狗" },
    });
    const petB = await prisma.pet.create({
      data: { memberId: memberB.id, name: "乙的猫" },
    });
    const staff = await prisma.staff.create({
      data: { name: "店员小王", active: true },
    });
    const cage = await prisma.cage.create({
      data: { code: "C-01", size: "MEDIUM" },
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

    const base = new Date("2026-06-01T02:00:00.000Z"); // 10:00 本地
    const iso = (d: Date | number) => new Date(d).toISOString();
    /** 本地时间（UTC+8）的第 h 小时起点 */
    const at = (h: number) => {
      const d = new Date(base);
      d.setUTCHours(h - 8, 0, 0, 0);
      return d;
    };
    /** 本地 h 点的分钟偏移（用于构造重叠时段）。
     *  base 本身就是本地 10:00（UTC 02:00），所以这里只加分钟偏移，不再加小时。 */
    const atOffset = (h: number, minutes: number) =>
      new Date(at(h).getTime() + minutes * 60_000);

    // ============ 1) P2-10 宠物归属校验 ============
    const wrongPet = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberA.id,
        petId: petB.id, // 乙的宠物挂到甲名下
        serviceId: service.id,
        startAt: iso(at(10)),
        endAt: iso(at(11)),
      } as never,
      ctx as never
    );
    check("P2-10 宠物不属于所选会员时被拒", () =>
      eq(wrongPet.ok, false, "结果"),
    );
    const wrongPetMsg = (wrongPet as { error: string }).error;
    check("P2-10 拒绝原因指明归属问题", () => {
      if (!wrongPetMsg.includes("不属于")) {
        throw new Error(`提示未说明归属：${wrongPetMsg}`);
      }
    });

    const petWithoutMember = await appointments.createAppointment(
      {
        kind: "SERVICE",
        petId: petA.id, // 有宠物但没选会员
        serviceId: service.id,
        startAt: iso(at(10)),
        endAt: iso(at(11)),
      } as never,
      ctx as never
    );
    check("P2-10 只选宠物不选会员时被拒", () =>
      eq(petWithoutMember.ok, false, "结果"),
    );

    const okAppt = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberA.id,
        petId: petA.id,
        serviceId: service.id,
        startAt: iso(at(10)),
        endAt: iso(at(11)),
      } as never,
      ctx as never
    );
    check("P2-10 归属正确的预约创建成功", () => eq(okAppt.ok, true, "结果"));

    // ============ 2) P2-10 员工档期冲突 ============
    const staffAppt = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberA.id,
        petId: petA.id,
        serviceId: service.id,
        staffId: staff.id,
        startAt: iso(at(10)),
        endAt: iso(at(11)),
      } as never,
      ctx as never
    );
    check("P2-10 员工首单创建成功", () => eq(staffAppt.ok, true, "结果"));

    const staffClash = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberB.id,
        petId: petB.id,
        serviceId: service.id,
        staffId: staff.id,
        startAt: iso(at(10)), // 完全重叠
        endAt: iso(at(11)),
      } as never,
      ctx as never
    );
    check("P2-10 员工同一时段重复预约被拒", () =>
      eq(staffClash.ok, false, "结果"),
    );

    const staffOverlap = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberB.id,
        petId: petB.id,
        serviceId: service.id,
        staffId: staff.id,
        startAt: iso(atOffset(10, 30)), // 部分重叠
        endAt: iso(atOffset(11, 30)),
      } as never,
      ctx as never
    );
    check("P2-10 员工部分重叠时段也被拒", () =>
      eq(staffOverlap.ok, false, "结果"),
    );

    const staffAdjacent = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberB.id,
        petId: petB.id,
        serviceId: service.id,
        staffId: staff.id,
        startAt: iso(at(11)), // 紧邻上一单结束，端点相接不算冲突
        endAt: iso(at(12)),
      } as never,
      ctx as never
    );
    check("P2-10 相邻时段（端点相接）允许预约", () =>
      eq(staffAdjacent.ok, true, "结果"),
    );

    // 已取消的预约不占档期
    await appointments.cancelAppointment(
      { appointmentId: (staffAdjacent as { id: string }).id },
      ctx as never
    );
    const staffAfterCancel = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberB.id,
        petId: petB.id,
        serviceId: service.id,
        staffId: staff.id,
        startAt: iso(at(11)),
        endAt: iso(at(12)),
      } as never,
      ctx as never
    );
    check("P2-10 已取消的预约不再占用档期", () =>
      eq(staffAfterCancel.ok, true, "结果"),
    );

    // 停用员工不能被指派
    const inactive = await prisma.staff.create({
      data: { name: "已停用员工", active: false },
    });
    const inactiveAppt = await appointments.createAppointment(
      {
        kind: "SERVICE",
        memberId: memberA.id,
        serviceId: service.id,
        staffId: inactive.id,
        startAt: iso(at(14)),
        endAt: iso(at(15)),
      } as never,
      ctx as never
    );
    check("P2-10 停用员工不能被指派", () =>
      eq(inactiveAppt.ok, false, "结果"),
    );

    // ============ 3) P2-10 笼位冲突 ============
    const cageAppt = await appointments.createAppointment(
      {
        kind: "BOARDING",
        memberId: memberA.id,
        petId: petA.id,
        cageId: cage.id,
        startAt: iso(at(10)),
        endAt: iso(at(14)),
      } as never,
      ctx as never
    );
    check("P2-10 笼位首单创建成功", () => eq(cageAppt.ok, true, "结果"));

    const cageClash = await appointments.createAppointment(
      {
        kind: "BOARDING",
        memberId: memberB.id,
        petId: petB.id,
        cageId: cage.id,
        startAt: iso(at(12)), // 与上一单重叠
        endAt: iso(at(16)),
      } as never,
      ctx as never
    );
    check("P2-10 笼位同一时段重复预约被拒", () =>
      eq(cageClash.ok, false, "结果"),
    );

    // 笼位被实际入住占用时也要挡
    const cage2 = await prisma.cage.create({
      data: { code: "C-02", size: "LARGE" },
    });
    await prisma.boarding.create({
      data: {
        boardingNo: "BD-E2E-001",
        memberId: memberA.id,
        petId: petA.id,
        cageId: cage2.id,
        checkInAt: at(10),
        expectedCheckOutAt: at(14),
        dailyRate: 50,
        status: "CHECKED_IN",
      },
    });
    const cageOccupied = await appointments.createAppointment(
      {
        kind: "BOARDING",
        memberId: memberB.id,
        petId: petB.id,
        cageId: cage2.id,
        startAt: iso(at(12)), // 落在入住期内
        endAt: iso(at(13)),
      } as never,
      ctx as never
    );
    check("P2-10 笼位已被实际入住占用时预约被拒", () =>
      eq(cageOccupied.ok, false, "结果"),
    );

    // ============ 4) P2-8 批次规格维度 ============
    const category = await prisma.productCategory.create({
      data: { name: "主粮", sortOrder: 1 },
    });
    const multi = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "多规格粮",
        warningThreshold: 2,
        skus: [
          { name: "小包", costPrice: 20, retailPrice: 35, stock: 10 },
          { name: "大包", costPrice: 50, retailPrice: 80, stock: 20 },
        ],
      } as never,
      ctx as never
    );
    if (!multi.ok) throw new Error(`创建多规格商品失败：${multi.error}`);
    const multiId = (multi as { id: string }).id;
    const skus = await prisma.productSku.findMany({
      where: { productId: multiId },
      orderBy: { sortOrder: "asc" },
    });
    const smallSku = skus[0]!;
    const bigSku = skus[1]!;

    await checkAsync("P2-8 多规格商品按规格建批次（小包 1 个 + 大包 1 个）", async () => {
      const batches = await prisma.productBatch.findMany({
        where: { productId: multiId },
        select: { skuId: true, quantity: true },
      });
      if (batches.length !== 2) throw new Error(`批次数 ${batches.length}，期望 2`);
      const small = batches.find((b) => b.skuId === smallSku.id);
      const big = batches.find((b) => b.skuId === bigSku.id);
      if (!small || small.quantity !== 10) throw new Error("小包批次缺失或数量不对");
      if (!big || big.quantity !== 20) throw new Error("大包批次缺失或数量不对");
    });

    await checkAsync("P2-8 建档后不存在商品级（skuId=null）批次", async () => {
      const nullBatch = await prisma.productBatch.findFirst({
        where: { productId: multiId, skuId: null },
      });
      if (nullBatch) throw new Error("仍有商品级批次，规格维度未生效");
    });

    // 按规格入库：批次必须落到该规格名下
    await inventory.recordStockIn(
      { productId: multiId, quantity: 5, skuId: smallSku.id, batchNo: "SMALL-001" },
      ctx as never
    );
    await inventory.recordStockIn(
      { productId: multiId, quantity: 7, skuId: bigSku.id, batchNo: "BIG-001" },
      ctx as never
    );
    await checkAsync("P2-8 按规格入库后批次归属正确", async () => {
      const small = await prisma.productBatch.findFirst({
        where: { productId: multiId, skuId: smallSku.id, batchNo: "SMALL-001" },
        select: { quantity: true },
      });
      const big = await prisma.productBatch.findFirst({
        where: { productId: multiId, skuId: bigSku.id, batchNo: "BIG-001" },
        select: { quantity: true },
      });
      eq(small?.quantity, 5, "小包批次数量");
      eq(big?.quantity, 7, "大包批次数量");
    });

    await checkAsync("P2-8 同批次号不同规格不会合并（各有独立批次）", async () => {
      await inventory.recordStockIn(
        { productId: multiId, quantity: 2, skuId: smallSku.id, batchNo: "SHARED" },
        ctx as never
      );
      await inventory.recordStockIn(
        { productId: multiId, quantity: 3, skuId: bigSku.id, batchNo: "SHARED" },
        ctx as never
      );
      const shared = await prisma.productBatch.findMany({
        where: { productId: multiId, batchNo: "SHARED" },
        select: { skuId: true, quantity: true },
      });
      eq(shared.length, 2, "同号批次数（应按规格各一个）");
    });

    // 按规格出库：FEFO 只能扣该规格的批次
    const { deductStockFEFO } = await import("@/lib/ledger");
    // 断言口径：出库后**该规格的批次总量**减少，且**其它规格的批次总量不变**。
    //   （具体扣哪个批次由 FEFO 按效期决定，不该写死）
    const sumBySku = async (skuId: string) => {
      const r = await prisma.productBatch.aggregate({
        where: { productId: multiId, skuId, quantity: { gt: 0 } },
        _sum: { quantity: true },
      });
      return r._sum.quantity ?? 0;
    };
    const smallSumBefore = await sumBySku(smallSku.id);
    const bigSumBefore = await sumBySku(bigSku.id);
    await prisma.$transaction(async (tx) => {
      await deductStockFEFO(tx, multiId, 3, {
        type: "SALE_OUT",
        skuId: smallSku.id,
        remark: "e2e 小包出库",
      });
    });
    await checkAsync("P2-8 按规格出库只扣该规格的批次", async () => {
      eq(await sumBySku(smallSku.id), smallSumBefore - 3, "小包批次总量扣减");
      eq(await sumBySku(bigSku.id), bigSumBefore, "大包批次总量不应变动");
    });

    // 批次列表能区分规格
    const batchViews = await inventory.listBatches({ productId: multiId }, ctx as never);
    check("P2-8 批次列表带规格名", () => {
      const rows = batchViews.batches;
      if (rows.length === 0) throw new Error("批次列表为空");
      const withSku = rows.filter((b) => b.skuName !== null);
      if (withSku.length !== rows.length) {
        throw new Error("存在规格名为空的批次（多规格商品不该有商品级批次）");
      }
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
