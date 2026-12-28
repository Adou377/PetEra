// 状态守卫 + 盘点批次 + 注册事务 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/status-guard.e2e.ts
//
// 验证目标（P1-6 / P1-7 / P1-11）：
//   1) 商品 / 服务 / 预约的 status 必须落在枚举内，非法值被拒
//   2) 预约状态机：终态（CANCELLED / COMPLETED）不可回退；CHECKED_IN 只能由签到产生
//   3) 已签到并生成待结算单的预约不能取消（否则单子变孤儿）
//   4) 盘点差异同步批次：确认后「Σ 批次数量 == 商品库存」不变量成立（盘盈 / 盘亏）
//   5) register 事务边界：写入失败不留孤儿 User（不会把注册通道永久关死）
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
  const dir = mkdtempSync(join(tmpdir(), "petera-statusguard-"));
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
    const inventory = await import("../electron/backend/inventory");
    const services = await import("../electron/backend/services");
    const appointments = await import("../electron/backend/appointments");
    const auth = await import("../electron/backend/auth-service");
    const reminders = await import("../electron/backend/reminders");
    const boarding = await import("../electron/backend/boarding");

    // ============ 1) status 枚举守卫 ============
    const category = await prisma.productCategory.create({
      data: { name: "主粮", sortOrder: 1 },
    });
    // 走完整建档流程（会生成默认批次）——这是真实的数据形态
    const created = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "测试粮",
        costPrice: 20,
        retailPrice: 35,
        stock: 10,
        warningThreshold: 2,
      },
      ctx as never
    );
    if (!created.ok) throw new Error(`创建商品失败：${created.error}`);
    const productId = (created as { id: string }).id;
    const product = await prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) throw new Error("未找到商品");
    const svcCategory = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const service = await prisma.service.create({
      data: {
        categoryId: svcCategory.id,
        name: "测试洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });

    const badProduct = await inventory.updateProductStatus(
      { productId: product.id, status: "GARBAGE" } as never,
      ctx as never
    );
    check("商品：非法 status 被拒", () =>
      eq(badProduct.ok, false, "结果"),
    );
    const afterBadProduct = await prisma.product.findUnique({
      where: { id: product.id },
    });
    check("商品：非法 status 未落库", () =>
      eq(afterBadProduct?.status, "ON_SALE", "状态"),
    );

    const okProduct = await inventory.updateProductStatus(
      { productId: product.id, status: "OFF_SALE" },
      ctx as never
    );
    check("商品：合法 status 可写", () => eq(okProduct.ok, true, "结果"));
    await inventory.updateProductStatus(
      { productId: product.id, status: "ON_SALE" },
      ctx as never
    );

    const badService = await services.updateServiceStatus(
      { serviceId: service.id, status: "GARBAGE" } as never,
      ctx as never
    );
    check("服务：非法 status 被拒", () => eq(badService.ok, false, "结果"));
    const afterBadService = await prisma.service.findUnique({
      where: { id: service.id },
    });
    check("服务：非法 status 未落库", () =>
      eq(afterBadService?.status, "ON_SALE", "状态"),
    );

    // ============ 2) 预约状态机 ============
    const member = await prisma.member.create({
      data: { name: "李先生", phone: "13900000002" },
    });
    const appt = await prisma.appointment.create({
      data: {
        kind: "SERVICE",
        memberId: member.id,
        serviceId: service.id,
        startAt: new Date(),
        endAt: new Date(Date.now() + 3600_000),
        status: "PENDING",
      },
    });

    const confirmRes = await appointments.updateAppointmentStatus(
      { appointmentId: appt.id, status: "CONFIRMED" },
      ctx as never
    );
    check("预约：PENDING → CONFIRMED 允许", () =>
      eq(confirmRes.ok, true, "结果"),
    );

    const badCheckedIn = await appointments.updateAppointmentStatus(
      { appointmentId: appt.id, status: "CHECKED_IN" } as never,
      ctx as never
    );
    check("预约：不能通过通用接口置 CHECKED_IN", () =>
      eq(badCheckedIn.ok, false, "结果"),
    );

    const cancelRes = await appointments.updateAppointmentStatus(
      { appointmentId: appt.id, status: "CANCELLED" },
      ctx as never
    );
    check("预约：CONFIRMED → CANCELLED 允许", () =>
      eq(cancelRes.ok, true, "结果"),
    );

    const reviveRes = await appointments.updateAppointmentStatus(
      { appointmentId: appt.id, status: "PENDING" },
      ctx as never
    );
    check("预约：已取消不可改回 PENDING（禁止复活）", () =>
      eq(reviveRes.ok, false, "结果"),
    );
    const afterRevive = await prisma.appointment.findUnique({
      where: { id: appt.id },
    });
    check("预约：复活被拒后状态未变", () =>
      eq(afterRevive?.status, "CANCELLED", "状态"),
    );

    const completeRes = await appointments.updateAppointmentStatus(
      { appointmentId: appt.id, status: "COMPLETED" },
      ctx as never
    );
    check("预约：已取消不可改为 COMPLETED", () =>
      eq(completeRes.ok, false, "结果"),
    );

    const cancelHandlerRes = await appointments.cancelAppointment(
      { appointmentId: appt.id },
      ctx as never
    );
    const afterCancelHandler = await prisma.appointment.findUnique({
      where: { id: appt.id },
    });
    check("预约：取消信道对已取消预约幂等（状态不变）", () => {
      if (!cancelHandlerRes.ok) return; // 拒绝已取消的预约也算正确
      eq(afterCancelHandler?.status, "CANCELLED", "状态");
    });

    // 已签到 + 已生成待结算单 → 不可取消
    const appt2 = await prisma.appointment.create({
      data: {
        kind: "SERVICE",
        memberId: member.id,
        serviceId: service.id,
        startAt: new Date(),
        endAt: new Date(Date.now() + 3600_000),
        status: "PENDING",
      },
    });
    const pendingOrder = await prisma.order.create({
      data: {
        orderNo: "APPT2-ORDER",
        memberId: member.id,
        status: "PENDING",
        totalAmount: 100,
        actualAmount: 100,
      },
    });
    await prisma.appointment.update({
      where: { id: appt2.id },
      data: { status: "CHECKED_IN", orderId: pendingOrder.id },
    });
    const cancelCheckedIn = await appointments.updateAppointmentStatus(
      { appointmentId: appt2.id, status: "CANCELLED" },
      ctx as never
    );
    check("预约：已签到且生成待结算单时不可取消", () =>
      eq(cancelCheckedIn.ok, false, "结果"),
    );

    // ============ 3) 盘点同步批次 ============
    const batchSum = async (productId: string) => {
      const rows = await prisma.productBatch.findMany({
        where: { productId },
        select: { quantity: true },
      });
      return rows.reduce((s, r) => s + r.quantity, 0);
    };

    const stocktake = await inventory.createStocktake({ remark: "e2e" }, ctx as never);
    if (!stocktake.ok) throw new Error("创建盘点单失败");
    const stId = (stocktake as { id: string }).id;
    const stItems = await prisma.stocktakeItem.findMany({
      where: { stocktakeId: stId },
      select: { id: true, productId: true, bookQty: true },
    });
    const productItem = stItems.find((i) => i.productId === product.id);
    if (!productItem) throw new Error("未找到盘点明细");

    // 盘亏：账面 10 → 实盘 8
    await inventory.updateStocktakeItem(
      { stocktakeId: stId, itemId: productItem.id, actualQty: 8 },
      ctx as never
    );
    const confirmRes1 = await inventory.confirmStocktake(
      { stocktakeId: stId },
      ctx as never
    );
    check("盘点：确认成功", () => eq(confirmRes1.ok, true, "结果"));

    const afterLoss = await prisma.product.findUnique({
      where: { id: product.id },
      select: { stock: true },
    });
    const batchSumAfterLoss = await batchSum(product.id);
    check("盘亏后商品库存 = 8", () => eq(afterLoss?.stock, 8, "库存"));
    check("盘亏后批次总量 = 8（批次与商品库存同步）", () =>
      eq(batchSumAfterLoss, 8, "批次总量"),
    );

    // 盘盈：账面 8 → 实盘 13
    const stocktake2 = await inventory.createStocktake({ remark: "e2e 盘盈" }, ctx as never);
    if (!stocktake2.ok) throw new Error("创建盘点单失败");
    const stId2 = (stocktake2 as { id: string }).id;
    const stItems2 = await prisma.stocktakeItem.findMany({
      where: { stocktakeId: stId2 },
      select: { id: true, productId: true },
    });
    const productItem2 = stItems2.find((i) => i.productId === product.id);
    if (!productItem2) throw new Error("未找到盘点明细");
    await inventory.updateStocktakeItem(
      { stocktakeId: stId2, itemId: productItem2.id, actualQty: 13 },
      ctx as never
    );
    await inventory.confirmStocktake({ stocktakeId: stId2 }, ctx as never);

    const afterGain = await prisma.product.findUnique({
      where: { id: product.id },
      select: { stock: true },
    });
    const batchSumAfterGain = await batchSum(product.id);
    check("盘盈后商品库存 = 13", () => eq(afterGain?.stock, 13, "库存"));
    check("盘盈后批次总量 = 13（批次与商品库存同步）", () =>
      eq(batchSumAfterGain, 13, "批次总量"),
    );

    // 无批次老数据：盘盈落在「无批次库存」上，不凭空造批次
    const legacy = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: "老数据商品",
        costPrice: 10,
        retailPrice: 20,
        stock: 5,
        warningThreshold: 1,
      },
    });
    const st3 = await inventory.createStocktake({ remark: "e2e 无批次" }, ctx as never);
    if (!st3.ok) throw new Error("创建盘点单失败");
    const stId3 = (st3 as { id: string }).id;
    const stItems3 = await prisma.stocktakeItem.findMany({
      where: { stocktakeId: stId3 },
      select: { id: true, productId: true },
    });
    const legacyItem = stItems3.find((i) => i.productId === legacy.id);
    if (!legacyItem) throw new Error("未找到盘点明细");
    await inventory.updateStocktakeItem(
      { stocktakeId: stId3, itemId: legacyItem.id, actualQty: 8 },
      ctx as never
    );
    await inventory.confirmStocktake({ stocktakeId: stId3 }, ctx as never);
    const legacyAfter = await prisma.product.findUnique({
      where: { id: legacy.id },
      select: { stock: true },
    });
    const legacyBatchSum = await batchSum(legacy.id);
    check("无批次商品：盘盈后库存 = 8", () =>
      eq(legacyAfter?.stock, 8, "库存"),
    );
    check("无批次商品：盘盈不凭空造批次（批次总量仍为 0）", () =>
      eq(legacyBatchSum, 0, "批次总量"),
    );

    // ============ 4) 提醒「完成 / 忽略」不得假成功（P1-13） ============
    const reminder = await prisma.reminder.create({
      data: {
        refKey: `e2e-reminder-${Date.now()}`,
        type: "STOCK_LOW",
        title: "测试提醒",
        dueAt: new Date(),
        status: "PENDING",
      },
    });
    const done1 = await reminders.markReminderDone({ id: reminder.id }, ctx as never);
    check("提醒：标记完成首次成功", () => eq(done1.ok, true, "结果"));
    const done2 = await reminders.markReminderDone({ id: reminder.id }, ctx as never);
    check("提醒：重复标记完成被拒（不再假成功）", () =>
      eq(done2.ok, false, "结果"),
    );
    const afterDone = await prisma.reminder.findUnique({
      where: { id: reminder.id },
    });
    check("提醒：状态仍为 DONE（未被二次改写）", () =>
      eq(afterDone?.status, "DONE", "状态"),
    );

    const reminder2 = await prisma.reminder.create({
      data: {
        refKey: `e2e-reminder-2-${Date.now()}`,
        type: "STOCK_LOW",
        title: "测试提醒 2",
        dueAt: new Date(),
        status: "PENDING",
      },
    });
    const dismiss1 = await reminders.dismissReminder(
      { id: reminder2.id },
      ctx as never
    );
    check("提醒：忽略首次成功", () => eq(dismiss1.ok, true, "结果"));
    const dismiss2 = await reminders.dismissReminder(
      { id: reminder2.id },
      ctx as never
    );
    check("提醒：重复忽略被拒（不再假成功）", () =>
      eq(dismiss2.ok, false, "结果"),
    );
    const missing = await reminders.markReminderDone(
      { id: "not-exist" },
      ctx as never
    );
    check("提醒：不存在的提醒被拒", () => eq(missing.ok, false, "结果"));

    // ============ 5) 盘点导入不得静默丢数据（P1-14） ============
    const barcodeProduct = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: "带条码商品",
        barcode: "E2E-0001",
        costPrice: 10,
        retailPrice: 20,
        stock: 6,
        warningThreshold: 1,
      },
    });
    const stImport = await inventory.createStocktake({ remark: "e2e 导入" }, ctx as never);
    if (!stImport.ok) throw new Error("创建盘点单失败");
    const stImportId = (stImport as { id: string }).id;

    // 一行匹配 + 一行系统里没有 → 部分成功，且未导入的行必须被报告
    const partial = await inventory.importStocktakeItems(
      {
        stocktakeId: stImportId,
        rows: [
          { barcode: "E2E-0001", actualQty: 4 },
          { barcode: "NOT-EXIST", actualQty: 9 },
        ],
      },
      ctx as never
    );
    check("盘点导入：部分匹配时返回成功并给出匹配数", () => {
      eq(partial.ok, true, "结果");
      if (partial.ok) eq(partial.matched, 1, "匹配数");
    });
    check("盘点导入：未匹配的条码被逐条报告（不再静默丢弃）", () => {
      if (!partial.ok) throw new Error("导入未成功");
      eq(partial.skipped.length, 1, "未导入条数");
      eq(partial.skipped[0]?.barcode, "NOT-EXIST", "条码");
    });
    const importedItem = await prisma.stocktakeItem.findFirst({
      where: { stocktakeId: stImportId, productId: barcodeProduct.id },
    });
    check("盘点导入：匹配行的实盘数已写入", () =>
      eq(importedItem?.actualQty, 4, "实盘数"),
    );

    // 同一条码出现多次 → 只有最后一个生效，先拒绝让用户合并
    const duplicated = await inventory.importStocktakeItems(
      {
        stocktakeId: stImportId,
        rows: [
          { barcode: "E2E-0001", actualQty: 1 },
          { barcode: "E2E-0001", actualQty: 2 },
        ],
      },
      ctx as never
    );
    check("盘点导入：重复条码被拒绝", () => eq(duplicated.ok, false, "结果"));

    // 全部匹配不上 → 明确失败并列出原因
    const allMiss = await inventory.importStocktakeItems(
      {
        stocktakeId: stImportId,
        rows: [{ barcode: "NOT-EXIST", actualQty: 1 }],
      },
      ctx as never
    );
    check("盘点导入：全部匹配不上时明确失败", () =>
      eq(allMiss.ok, false, "结果"),
    );

    // ============ 6) 规格维度盘点（P1-8）============
    const skuProductRes = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "多规格商品",
        barcode: "SKU-PROD",
        warningThreshold: 1,
        skus: [
          { name: "小包", barcode: "SKU-SMALL", costPrice: 10, retailPrice: 18, stock: 5 },
          { name: "大包", barcode: "SKU-LARGE", costPrice: 18, retailPrice: 30, stock: 7 },
        ],
      },
      ctx as never
    );
    if (!skuProductRes.ok) throw new Error(`创建多规格商品失败：${skuProductRes.error}`);
    const skuProductId = (skuProductRes as { id: string }).id;

    const stSku = await inventory.createStocktake(
      { remark: "e2e 规格盘点" },
      ctx as never
    );
    if (!stSku.ok) throw new Error("创建盘点单失败");
    const stSkuId = (stSku as { id: string }).id;

    const skuItems = await prisma.stocktakeItem.findMany({
      where: { stocktakeId: stSkuId, productId: skuProductId },
    });
    check("P1-8 多规格商品的盘点明细按规格建行（每规格一行）", () => {
      eq(skuItems.length, 2, "明细行数");
      eq(skuItems.every((i) => i.skuId !== null), true, "均带 skuId");
    });
    check("P1-8 规格明细的账面数取该规格库存（5 / 7）", () => {
      const bookings = skuItems.map((i) => i.bookQty).sort((a, b) => a - b);
      eq(bookings[0], 5, "小包账面");
      eq(bookings[1], 7, "大包账面");
    });

    // 扫规格条码 → 实盘数落到对应规格明细
    const skuImport = await inventory.importStocktakeItems(
      {
        stocktakeId: stSkuId,
        rows: [
          { barcode: "SKU-SMALL", actualQty: 4 },
          { barcode: "SKU-LARGE", actualQty: 6 },
        ],
      },
      ctx as never
    );
    check("P1-8 扫规格条码可导入（多规格商品不再无法盘点）", () => {
      eq(skuImport.ok, true, "结果");
      if (skuImport.ok) {
        eq(skuImport.matched, 2, "匹配数");
        eq(skuImport.skipped.length, 0, "未导入条数");
      }
    });

    // 扫多规格商品的「总条码」→ 明确提示扫规格条码
    const totalBarcodeImport = await inventory.importStocktakeItems(
      { stocktakeId: stSkuId, rows: [{ barcode: "SKU-PROD", actualQty: 10 }] },
      ctx as never
    );
    check("P1-8 扫多规格商品的总条码 → 明确失败并提示改扫规格条码", () => {
      eq(totalBarcodeImport.ok, false, "结果（唯一一行未匹配 → 整体失败）");
      if (totalBarcodeImport.ok) return;
      if (!totalBarcodeImport.error.includes("规格"))
        throw new Error(`错误未说明规格：${totalBarcodeImport.error}`);
    });

    // 确认盘点 → 各规格库存精确调整，商品总库存 = Σ 规格库存
    const skuConfirm = await inventory.confirmStocktake(
      { stocktakeId: stSkuId },
      ctx as never
    );
    check("P1-8 确认盘点成功", () => eq(skuConfirm.ok, true, "结果"));

    const afterSkus = await prisma.productSku.findMany({
      where: { productId: skuProductId },
      orderBy: { sortOrder: "asc" },
    });
    check("P1-8 小包库存 5 → 4（精确到规格，不被大包抵扣）", () =>
      eq(afterSkus[0]?.stock, 4, "小包库存"),
    );
    check("P1-8 大包库存 7 → 6（精确到规格）", () =>
      eq(afterSkus[1]?.stock, 6, "大包库存"),
    );
    const afterSkuProduct = await prisma.product.findUnique({
      where: { id: skuProductId },
      select: { stock: true },
    });
    check("P1-8 商品总库存 = Σ 规格库存 = 10", () =>
      eq(afterSkuProduct?.stock, 10, "商品库存"),
    );
    const skuBatches = await prisma.productBatch.findMany({
      where: { productId: skuProductId },
      select: { quantity: true },
    });
    check("P1-8 批次总量同步为 10（维持 Σ批次 == 商品库存）", () => {
      eq(
        skuBatches.reduce((s, b) => s + b.quantity, 0),
        10,
        "批次总量",
      );
    });

    // ============ 7) 寄养预约签到 → 必须给出入住引导（P1-15）============
    const pet = await prisma.pet.create({
      data: { memberId: member.id, name: "测试宠物", breed: "柯基" },
    });
    const boardingAppt = await prisma.appointment.create({
      data: {
        kind: "BOARDING",
        memberId: member.id,
        petId: pet.id,
        startAt: new Date(),
        endAt: new Date(Date.now() + 86400_000),
        status: "PENDING",
      },
    });
    const boardingCheckIn = await appointments.checkInAppointment(
      { appointmentId: boardingAppt.id },
      ctx as never
    );
    check("P1-15 寄养预约签到返回「去寄养管理办入住」的引导", () => {
      eq(boardingCheckIn.ok, true, "结果");
      if (boardingCheckIn.ok) {
        eq(boardingCheckIn.nextStep, "boarding_checkin", "nextStep");
      }
    });
    const boardingApptAfter = await prisma.appointment.findUnique({
      where: { id: boardingAppt.id },
    });
    check("P1-15 寄养预约签到后状态为 CHECKED_IN（待入住，未建寄养单）", () => {
      eq(boardingApptAfter?.status, "CHECKED_IN", "状态");
    });
    const boardings = await prisma.boarding.count({
      where: { appointmentId: boardingAppt.id },
    });
    check("P1-15 签到本身不建寄养单（入住在寄养管理办）", () =>
      eq(boardings, 0, "寄养单数"),
    );
    const checkInForm = await boarding.getCheckInFormData(undefined, ctx as never);
    check("P1-15 已签到的寄养预约出现在入住登记的「关联预约」候选中", () => {
      eq(
        checkInForm.boardingAppointments.some((a) => a.id === boardingAppt.id),
        true,
        "候选中",
      );
    });

    // ============ 8) register 事务边界 ============
    const countOrphanUsers = async () => {
      const users = await prisma.user.findMany({ select: { id: true } });
      const accounts = await prisma.account.findMany({ select: { userId: true } });
      const withAccount = new Set(accounts.map((a) => a.userId));
      return users.filter((u) => !withAccount.has(u.id)).length;
    };

    const orphansBefore = await countOrphanUsers();

    // 账号已被占用（先建 User 且不带 account —— 模拟「有 User 无凭据」的旧数据）
    await prisma.user.create({
      data: {
        name: "占位",
        email: "occupied@petera.local",
        emailVerified: true,
        username: "occupied",
        active: true,
      },
    });
    const usersWithPlaceholder = await prisma.user.count();
    const orphansBeforeDup = await countOrphanUsers();

    const dup = await auth.register({
      account: "occupied",
      password: "abc123456",
      name: "重复账号",
    });
    check("注册：账号重复被拒", () => eq(dup.ok, false, "结果"));

    const usersAfterDup = await prisma.user.count();
    const orphansAfter = await countOrphanUsers();
    check("注册：失败后不新增 User", () =>
      eq(usersAfterDup, usersWithPlaceholder, "User 数"),
    );
    check("注册：失败后不产生新的孤儿 User（事务回滚）", () =>
      eq(orphansAfter, orphansBeforeDup, "孤儿 User 数"),
    );
    check("注册：占位 User 确实是孤儿（对照组有效）", () =>
      eq(orphansBeforeDup, orphansBefore + 1, "孤儿 User 数"),
    );

    // 已初始化后不得再注册
    const initRes = await auth.checkInitialized(undefined);
    check("注册：已初始化时 checkInitialized 返回有账号", () =>
      eq(initRes.ok && initRes.hasAccounts, true, "初始化状态"),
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

  console.log(`\n状态守卫端到端验证：${passed} 通过，${failures.length} 失败`);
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
