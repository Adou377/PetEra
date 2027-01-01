// 单机数据导入云端端到端验证：本机只读快照导出 → 云端暂存 → 单事务落库 → 对账。
// 用两个独立临时 SQLite 分别模拟本机库（local-store）与云端库（目标空店），避免同库主键冲突。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function createSchemaDb(prefix: string): Promise<{ dir: string; dbPath: string; url: string }> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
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
  return { dir, dbPath, url: `file:${dbPath}` };
}

async function main() {
  const local = await createSchemaDb("petera-local-import-local-");
  const cloud = await createSchemaDb("petera-local-import-cloud-");
  const configFile = join(local.dir, "config.json");

  (process.env as Record<string, string>).NODE_ENV = "development";
  process.env.DATABASE_URL = local.url;

  const { initRuntime, getPrisma } = await import("../electron/backend/runtime");
  initRuntime({ database: { url: local.url }, configFile, dbFile: local.dbPath });
  const dbLocal = getPrisma();

  const { ensureBootstrapData } = await import("../src/lib/db/seed");
  await ensureBootstrapData(dbLocal, { demo: true });

  // 补齐演示数据未覆盖的业务表（确保 35 张表都有数据，验证外键顺序与字段序列化）
  const gold = await dbLocal.member.findFirstOrThrow({ where: { name: "张女士" } });
  const goldPet = await dbLocal.pet.findFirstOrThrow({ where: { memberId: gold.id } });
  const order = await dbLocal.order.findFirstOrThrow({ where: { orderNo: "ORD20260808001" } });
  const orderItem = await dbLocal.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
  const product = await dbLocal.product.findFirstOrThrow({ where: { name: "鸡肉冻干" } });
  const staff = await dbLocal.staff.findFirstOrThrow();
  const packageRow = await dbLocal.package.findFirstOrThrow();
  await dbLocal.supplier.create({ data: { name: "测试供应商" } });
  const sku = await dbLocal.productSku.create({
    data: {
      productId: product.id,
      name: "默认规格",
      costPrice: 20,
      retailPrice: 39,
      stock: 10,
    },
  });
  const batch = await dbLocal.productBatch.create({
    data: { productId: product.id, skuId: sku.id, batchNo: "B2026", quantity: 10 },
  });
  await dbLocal.stockLog.create({
    data: {
      productId: product.id,
      skuId: sku.id,
      batchId: batch.id,
      type: "PURCHASE_IN",
      quantity: 10,
      balanceAfter: 10,
    },
  });
  const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const vaccine = await dbLocal.petVaccine.create({
    data: {
      petId: goldPet.id,
      name: "猫三联",
      vaccineDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      nextDueDate: soon,
    },
  });
  await dbLocal.dewormRecord.create({
    data: {
      petId: goldPet.id,
      name: "体外驱虫",
      dewormDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
      nextDueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
  await dbLocal.cardRefundLog.create({
    data: {
      memberId: gold.id,
      refundAmount: 10,
      refundMethod: "CASH",
      balanceBefore: 2230,
      balanceAfter: 2230,
      levelBefore: "GOLD",
    },
  });
  const refund = await dbLocal.refundRecord.create({
    data: { orderId: order.id, amount: 27, externalRefundAmount: 27, reason: "部分退款" },
  });
  await dbLocal.refundItem.create({
    data: {
      refundId: refund.id,
      orderItemId: orderItem.id,
      name: "鸡肉冻干",
      quantity: 1,
      amount: 27,
    },
  });
  await dbLocal.packageRedemption.create({
    data: { packageId: packageRow.id, redeemKind: "SERVICE", quantity: 1 },
  });
  const stocktake = await dbLocal.stocktake.create({ data: { stocktakeNo: "ST20260808001" } });
  await dbLocal.stocktakeItem.create({
    data: {
      stocktakeId: stocktake.id,
      productId: product.id,
      skuId: sku.id,
      bookQty: 10,
      actualQty: 9,
      diff: -1,
    },
  });
  await dbLocal.expense.create({
    data: { category: "房租", amount: 3000, occurredAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  });
  const template = await dbLocal.couponTemplate.create({
    data: {
      name: "满100减10",
      type: "FIXED_AMOUNT",
      threshold: 100,
      value: 10,
      startAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      endAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
  const coupon = await dbLocal.coupon.create({
    data: {
      templateId: template.id,
      code: "CP-TEST-001",
      memberId: gold.id,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
  const period = await dbLocal.commissionPeriod.create({
    data: {
      staffId: staff.id,
      period: "2026-12",
      status: "DRAFT",
      serviceCount: 1,
      revenue: 100,
      commission: 30,
    },
  });
  await dbLocal.commissionPeriodItem.create({
    data: {
      periodId: period.id,
      orderItemId: orderItem.id,
      orderNo: order.orderNo,
      occurredAt: new Date(),
      staffId: staff.id,
      serviceName: "测试服务",
      quantity: 1,
      effectiveQuantity: 1,
      unitPrice: 100,
      revenue: 100,
      commissionType: "PERCENT",
      commissionRate: 30,
      commission: 30,
    },
  });

  // 云端库：切 DATABASE_URL 后加载 handler（其 "@/lib/prisma" 单例连云端库）
  process.env.DATABASE_URL = cloud.url;
  const { createPrismaClient } = await import("../src/lib/prisma-factory");
  const dbCloud = createPrismaClient({ url: cloud.url });

  // 云端目标门店：只建注册时的元数据 + 设置行（业务表必须为空）
  const cloudStore = await dbCloud.store.create({ data: { name: "云端空店", status: "ACTIVE" } });
  const cloudUser = await dbCloud.user.create({
    data: {
      name: "云端老板",
      phone: "13900003001",
      email: "13900003001@petera.local",
      username: "13900003001",
      active: true,
    },
  });
  await dbCloud.storeMember.create({
    data: {
      storeId: cloudStore.id,
      userId: cloudUser.id,
      role: "OWNER",
      status: "ACTIVE",
      acceptedAt: new Date(),
    },
  });
  await dbCloud.storeSettings.create({ data: { storeId: cloudStore.id, storeName: "云端空店" } });

  const localExport = await import("../electron/backend/local-import-export");
  const tenantImport = await import("../electron/backend/tenant-import");
  const { runWithRequestContext } = await import("../src/lib/request-context");
  const { IMPORT_TABLES, IMPORT_SETTINGS_FIELDS } = await import("../src/lib/contract/tenant-import");
  type TenantImportManifest = import("../src/lib/contract/tenant-import").TenantImportManifest;
  const { computeImportMetrics, decimalToCents } = await import("../src/lib/contract/tenant-import-metrics");

  let passed = 0;
  const failures: string[] = [];
  async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      failures.push(`${name}\n    ${(e as Error).message}`);
      console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
    }
  }

  const ctx = { userId: cloudUser.id, storeId: cloudStore.id, mode: "CLOUD" as const, token: "t" };
  const call = <T,>(fn: (args: unknown, c: typeof ctx) => Promise<T>, args: unknown) =>
    runWithRequestContext(ctx, () => fn(args, ctx));

  const localSettings = await dbLocal.storeSettings.findFirstOrThrow({ where: { storeId: "local-store" } });
  const localMemberCount = await dbLocal.member.count({ where: { storeId: "local-store" } });
  const localOrderCount = await dbLocal.order.count({ where: { storeId: "local-store" } });

  await check("本机状态：可读、有数据、未导入过", async () => {
    const s = await localExport.getLocalImportStatus();
    assert.equal(s.ok, true);
    if (!s.ok) return;
    assert.equal(s.available, true);
    assert.equal(s.hasData, true);
    assert.equal(s.imported, null);
    assert.ok(s.counts.members >= 2);
  });

  await check("云端预检：空店可导入，无阻断项", async () => {
    const r = await call(tenantImport.precheck, {});
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.empty, true);
    assert.equal(r.imported, false);
    assert.deepEqual(r.blockers, []);
  });

  let importId = "";
  let manifest!: TenantImportManifest;
  await check("本机导出开始：生成清单（35 张表）与分片", async () => {
    const r = await localExport.localImportBegin({ targetStoreId: cloudStore.id });
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    importId = r.importId;
    manifest = r.manifest;
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.tables.length, IMPORT_TABLES.length);
    assert.ok(manifest.totalChunks >= 1);
    assert.equal(manifest.localStoreName, localSettings.storeName);
    assert.ok(manifest.settings && typeof manifest.settings.storeName === "string");
    assert.ok(manifest.metrics.memberCount >= 2);
    const checkMetric = computeImportMetrics({
      Order: [{ actualAmount: "270.50", refundedAmount: "27.00" }],
    });
    assert.equal(checkMetric.orderActualCents, "27050");
    assert.equal(decimalToCents("0.1") + decimalToCents("0.2"), decimalToCents("0.3"));
  });

  await check("云端开始导入：创建暂存会话；非法分片被拒", async () => {
    const start = await call(tenantImport.start, { importId, manifest });
    assert.equal(start.ok, true, start.ok ? "" : start.error);
    const unknown = await call(tenantImport.uploadChunk, {
      importId: "no-such-import",
      seq: 0,
      data: JSON.stringify({ table: "Member", rows: [] }),
    });
    assert.equal(unknown.ok, false);
    const badTable = await call(tenantImport.uploadChunk, {
      importId,
      seq: 0,
      data: JSON.stringify({ table: "User", rows: [] }),
    });
    assert.equal(badTable.ok, false);
    assert.match(badTable.ok ? "" : badTable.error, /分片 0 数据格式非法/);
  });

  await check("分片上传：逐片经本机导出 → 云端暂存", async () => {
    for (let seq = 0; seq < manifest.totalChunks; seq++) {
      const piece = await localExport.localImportChunk({ importId, seq });
      assert.equal(piece.ok, true);
      if (!piece.ok) return;
      assert.ok(piece.data.length <= 512 * 1024 + 1024, "单片超过 512KB 预算");
      const up = await call(tenantImport.uploadChunk, { importId, seq, data: piece.data });
      assert.equal(up.ok, true, up.ok ? "" : up.error);
    }
    const outOfRange = await call(tenantImport.uploadChunk, {
      importId,
      seq: manifest.totalChunks,
      data: JSON.stringify({ table: "Member", rows: [] }),
    });
    assert.equal(outOfRange.ok, false);
  });

  let commitOk = false;
  await check("提交导入：落库成功，指标与清单一致，审计与提醒重建", async () => {
    // 预置一条升级设备凭据：迁移提交成功后应被服务端吊销
    await dbCloud.upgradeDeviceKey.create({
      data: { userId: cloudUser.id, storeId: cloudStore.id, tokenHash: "a".repeat(64) },
    });
    const r = await call(tenantImport.commit, { importId });
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    if (!r.ok) return;
    commitOk = true;
    assert.deepEqual(r.metrics, manifest.metrics);
    assert.equal(r.tables.length, IMPORT_TABLES.length);
    assert.ok(r.reminderCreated >= 1, "应重建至少一条提醒（疫苗到期）");
    const keys = await dbCloud.upgradeDeviceKey.findMany({ where: { storeId: cloudStore.id } });
    assert.equal(keys.length, 1);
    assert.ok(keys[0]?.revokedAt, "迁移成功后应吊销该门店的升级设备凭据");
  });

  await check("导入后云端各行 storeId 归属目标门店、行数与清单一致，副本关系完整", async () => {
    assert.equal(commitOk, true);
    for (const { table, rows } of manifest.tables) {
      const delegate = (dbCloud as unknown as Record<string, { count: (a: unknown) => Promise<number> }>)[
        table.charAt(0).toLowerCase() + table.slice(1)
      ];
      const cloudCount = await delegate.count({ where: { storeId: cloudStore.id } });
      assert.equal(cloudCount, rows, `${table} 云端行数应与清单一致`);
      const strayCount = await delegate.count({ where: { storeId: "local-store" } });
      assert.equal(strayCount, 0, `${table} 不应在云端库残留 local-store 行`);
    }
    assert.equal(await dbCloud.member.count({ where: { storeId: cloudStore.id } }), localMemberCount);
    assert.equal(await dbCloud.order.count({ where: { storeId: cloudStore.id } }), localOrderCount);
    // 本机库原数据未被修改
    assert.equal(await dbLocal.member.count({ where: { storeId: "local-store" } }), localMemberCount);
    assert.equal((await dbLocal.pet.findFirst({ where: { id: goldPet.id } }))?.storeId, "local-store");
    // 云端跨表关系保持
    assert.equal((await dbCloud.pet.findFirst({ where: { id: goldPet.id } }))?.storeId, cloudStore.id);
    assert.equal((await dbCloud.petVaccine.findFirst({ where: { id: vaccine.id } }))?.storeId, cloudStore.id);
    assert.equal((await dbCloud.coupon.findFirst({ where: { id: coupon.id } }))?.storeId, cloudStore.id);
    const cloudOrderItem = await dbCloud.orderItem.findFirst({ where: { orderId: order.id } });
    assert.ok(cloudOrderItem);
    const cloudRefundItem = await dbCloud.refundItem.findFirst({ where: { refundId: refund.id } });
    assert.ok(cloudRefundItem);
  });

  await check("StoreSettings 原地更新且不新增行；门店名同步；审计 LOCAL_IMPORT", async () => {
    assert.equal(commitOk, true);
    const settingsRows = await dbCloud.storeSettings.findMany({ where: { storeId: cloudStore.id } });
    assert.equal(settingsRows.length, 1);
    const s = settingsRows[0];
    assert.equal(s.storeName, localSettings.storeName);
    assert.notEqual(s.storeName, "云端空店");
    assert.equal(s.boardingDefaultDeposit.toString(), localSettings.boardingDefaultDeposit.toString());
    assert.equal(s.memberValidMonths, localSettings.memberValidMonths);
    assert.equal(s.backupDir, null, "本机备份路径不应被导入");
    for (const field of IMPORT_SETTINGS_FIELDS) assert.ok(field in s);
    const store = await dbCloud.store.findUniqueOrThrow({ where: { id: cloudStore.id } });
    assert.equal(store.name, localSettings.storeName);
    const audit = await dbCloud.auditLog.findFirst({ where: { storeId: cloudStore.id, action: "LOCAL_IMPORT" } });
    assert.ok(audit);
    assert.equal((audit?.detail as { importId?: string })?.importId, importId);
    assert.equal(await dbCloud.localImportJob.count(), 0);
    assert.equal(await dbCloud.localImportChunk.count(), 0);
  });

  await check("提醒重建：云端生成疫苗提醒，不导入旧 Reminder", async () => {
    const r = await dbCloud.reminder.findFirst({
      where: { storeId: cloudStore.id, refKey: `VACCINE:${vaccine.id}` },
    });
    assert.ok(r, "应按导入的疫苗记录重建提醒");
    assert.equal(r?.type, "VACCINE");
    assert.equal(
      await dbCloud.reminder.count({ where: { storeId: cloudStore.id, refKey: `VACCINE:${vaccine.id}` } }),
      1
    );
    assert.equal(await dbCloud.reminder.count({ where: { storeId: "local-store" } }), 0);
  });

  await check("本机导入标记写入；重复导出与云端重复导入被拒", async () => {
    const fin = await localExport.localImportFinish({
      importId,
      ok: true,
      targetStoreId: cloudStore.id,
      storeName: "云端空店",
    });
    assert.equal(fin.ok, true);
    const status = await localExport.getLocalImportStatus();
    assert.equal(status.ok, true);
    if (status.ok) {
      assert.equal(status.imported?.storeId, cloudStore.id);
      assert.equal(status.imported?.importId, importId);
    }
    const again = await localExport.localImportBegin({ targetStoreId: cloudStore.id });
    assert.equal(again.ok, false);
    assert.match(again.ok ? "" : again.error, /已导入到云端/);
    const pre = await call(tenantImport.precheck, {});
    assert.equal(pre.ok, true);
    if (pre.ok) {
      assert.equal(pre.imported, true);
      assert.equal(pre.empty, false);
      assert.ok(pre.blockers.some((b) => b.includes("已导入过")));
    }
    // 另一空店也无法再拿到本机数据（本地标记拦截，Q-6 一份本机数据只导一次）
    const store2 = await dbCloud.store.create({ data: { name: "第二空店", status: "ACTIVE" } });
    const begin2 = await localExport.localImportBegin({ targetStoreId: store2.id });
    assert.equal(begin2.ok, false);
  });

  await check("非空云端门店被服务端拦截（即使绕过本机入口直接调用）", async () => {
    const store2 = await dbCloud.store.create({ data: { name: "已有数据门店", status: "ACTIVE" } });
    await dbCloud.member.create({ data: { storeId: store2.id, name: "已有会员", phone: "13900009999" } });
    const ctx2 = { userId: cloudUser.id, storeId: store2.id, mode: "CLOUD" as const, token: "t" };
    const pre = await runWithRequestContext(ctx2, () => tenantImport.precheck({}, ctx2));
    assert.equal(pre.ok, true);
    if (pre.ok) {
      assert.equal(pre.empty, false);
      assert.ok(pre.blockers.some((b) => b.includes("已有业务数据")));
    }
    const start = await runWithRequestContext(ctx2, () =>
      tenantImport.start({ importId: "import_for_store2", manifest }, ctx2)
    );
    assert.equal(start.ok, false);
    assert.match(start.ok ? "" : start.error, /已有业务数据/);
  });

  await check("行校验：非法枚举 / 未知字段 / storeId 强制覆盖", async () => {
    const badEnum = tenantImport.validateImportRow(
      "Member",
      { id: "m1", name: "x", phone: "1", gender: "UNKNOWN_BAD", storeId: "hack" },
      cloudStore.id
    );
    assert.equal(badEnum.ok, false);
    assert.match(badEnum.ok ? "" : badEnum.error, /枚举值非法/);
    const badField = tenantImport.validateImportRow(
      "Member",
      { id: "m1", name: "x", phone: "1", hackField: 1 },
      cloudStore.id
    );
    assert.equal(badField.ok, false);
    const okRow = tenantImport.validateImportRow(
      "Member",
      { id: "m1", name: "x", phone: "1", storeId: "hack" },
      cloudStore.id
    );
    assert.equal(okRow.ok, true);
    if (okRow.ok) assert.equal(okRow.row.storeId, cloudStore.id);
  });

  await check("本机已绑定其他门店时拒绝导入（绑定保护）", async () => {
    const bound = await createSchemaDb("petera-local-import-bind-");
    const cfg2 = join(bound.dir, "config.json");
    writeFileSync(
      cfg2,
      JSON.stringify({ localBinding: { userId: "u-old", storeId: "bound-store-a" } }),
      "utf8"
    );
    initRuntime({ database: { url: bound.url }, configFile: cfg2, dbFile: bound.dbPath });
    const dbB = getPrisma();
    await dbB.member.create({
      data: { storeId: "bound-store-a", name: "绑定门店会员", phone: "13900008888" },
    });
    const status = await localExport.getLocalImportStatus();
    assert.equal(status.ok && status.hasData, true);
    const r = await localExport.localImportBegin({ targetStoreId: "other-cloud-store" });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /已绑定其他门店/);
  });

  await check("升级设备凭据：签发 → 换取 15 分钟短会话 → 吊销后失效（免登录一键升级）", async () => {
    // cloud-auth 通过 runtime 的原始 Prisma 访问账号体系表：切到云端库
    initRuntime({ database: { url: cloud.url }, configFile, dbFile: cloud.dbPath });
    const cloudAuth = await import("../electron/backend/cloud-auth");
    const issued = await cloudAuth.issueUpgradeKey(
      {},
      { userId: cloudUser.id, storeId: cloudStore.id }
    );
    assert.equal(issued.ok, true, issued.ok ? "" : issued.error);
    if (!issued.ok) return;
    assert.match(issued.key, /^[a-f0-9]{64}$/);

    // 非法/不存在凭据被拒
    const bad = await cloudAuth.exchangeUpgradeKey({ key: "0".repeat(64) });
    assert.equal(bad.ok, false);

    // 正常换取短会话：15 分钟有效、绑定门店可被 cloud:getSession 复核
    const exchanged = await cloudAuth.exchangeUpgradeKey({ key: issued.key });
    assert.equal(exchanged.ok, true, exchanged.ok ? "" : exchanged.error);
    if (!exchanged.ok) return;
    assert.equal(exchanged.storeId, cloudStore.id);
    assert.equal(exchanged.storeName, localSettings.storeName); // 导入时已同步门店名
    const ttl = new Date(exchanged.expiresAt).getTime() - Date.now();
    assert.ok(ttl > 10 * 60 * 1000 && ttl <= 15 * 60 * 1000 + 5000, `短会话有效期应约 15 分钟，实际 ${ttl}`);
    const session = await cloudAuth.cloudGetSession(exchanged.token);
    assert.equal(session.ok, true);
    if (session.ok) assert.equal(session.user.storeId, cloudStore.id);

    // 非成员/错误门店无法签发
    const wrongStore = await cloudAuth.issueUpgradeKey(
      {},
      { userId: cloudUser.id, storeId: "not-my-store" }
    );
    assert.equal(wrongStore.ok, false);

    // 吊销后无法再换取
    const keyRow = await dbCloud.upgradeDeviceKey.findFirst({
      where: { storeId: cloudStore.id, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(keyRow);
    await dbCloud.upgradeDeviceKey.update({
      where: { id: keyRow!.id },
      data: { revokedAt: new Date() },
    });
    const rejected = await cloudAuth.exchangeUpgradeKey({ key: issued.key });
    assert.equal(rejected.ok, false);
    assert.match(rejected.ok ? "" : rejected.error, /失效/);
  });

  console.log(`\n单机数据导入验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
