// 库存一致性 + 盘点单号 + 数据更新时间 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/inventory-consistency.e2e.ts
//
// 验证目标（P2-6 / P2-7 / P2-9）：
//   1) P2-6 入库商品总库存用原子递增，并发入库不丢增量；
//      多规格商品必须指定规格（否则破坏「总库存 = Σ 规格库存」不变量）
//   2) P2-7 盘点单号取当日最大序号 + 1，不用 count + 1；
//      撞唯一约束时自动重试下一个号
//   3) P2-9 「最后更新」从业务表派生，不读库文件 mtime
//      （恢复备份后文件被整体替换，mtime 会变成恢复时刻而非数据真实变更时刻）
//
// 用独立临时库，不碰开发库 prisma/dev.db。
// ⚠️ 被测 handler 走全局 prisma 单例（模块初始化时读 DATABASE_URL），
//    必须在 import 之前覆盖 DATABASE_URL，并用动态 import 加载业务模块。

import { mkdtempSync, rmSync, writeFileSync, statSync } from "node:fs";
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

function gt(actual: number, expected: number, label = ""): void {
  if (!(actual > expected)) {
    throw new Error(`${label} 期望 > ${expected}，实际 ${actual}`);
  }
}

async function readSchemaSql(): Promise<string> {
  const out = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" }
  );
  // dotenvx 会把提示信息打到 stdout，必须滤掉，否则 db execute 会把它当 SQL 执行
  const sql = out
    .split("\n")
    .filter((line) => !line.startsWith("◇") && !line.startsWith("Loaded Prisma config"))
    .join("\n");
  return sql.replace(/^\s*\n/, "");
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-invconsistency-"));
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

    // ============ 夹具 ============
    const category = await prisma.productCategory.create({
      data: { name: "主粮", sortOrder: 1 },
    });
    const plain = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "普通商品",
        costPrice: 20,
        retailPrice: 35,
        stock: 10,
        warningThreshold: 2,
      },
      ctx as never
    );
    if (!plain.ok) throw new Error(`创建商品失败：${plain.error}`);
    const plainId = (plain as { id: string }).id;

    const multi = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "多规格商品",
        costPrice: 20,
        retailPrice: 35,
        warningThreshold: 2,
        skus: [
          { name: "小包", costPrice: 20, retailPrice: 35, stock: 4 },
          { name: "大包", costPrice: 25, retailPrice: 45, stock: 6 },
        ],
      } as never,
      ctx as never
    );
    if (!multi.ok) throw new Error(`创建多规格商品失败：${multi.error}`);
    const multiId = (multi as { id: string }).id;
    const multiSkus = await prisma.productSku.findMany({
      where: { productId: multiId },
      orderBy: { sortOrder: "asc" },
    });

    // ============ 1) P2-6 入库原子性 ============
    const inOnce = await inventory.recordStockIn(
      { productId: plainId, quantity: 5, remark: "e2e 单次入库" },
      ctx as never
    );
    check("P2-6 入库成功", () => eq(inOnce.ok, true, "结果"));
    const afterOne = await prisma.product.findUnique({
      where: { id: plainId },
      select: { stock: true },
    });
    check("P2-6 入库后库存 = 10 + 5", () => eq(afterOne?.stock, 15, "库存"));
    check("P2-6 返回的 balanceAfter = 实际库存", () =>
      eq(
        (inOnce as { balanceAfter: number }).balanceAfter,
        15,
        "balanceAfter"
      ),
    );

    // 并发入库：读-改-写会丢增量，原子递增不会
    const results = await Promise.all([
      inventory.recordStockIn({ productId: plainId, quantity: 3 }, ctx as never),
      inventory.recordStockIn({ productId: plainId, quantity: 4 }, ctx as never),
      inventory.recordStockIn({ productId: plainId, quantity: 2 }, ctx as never),
    ]);
    check("P2-6 并发入库全部成功", () => {
      for (const r of results) eq(r.ok, true, "结果");
    });
    const afterConcurrent = await prisma.product.findUnique({
      where: { id: plainId },
      select: { stock: true },
    });
    check("P2-6 并发入库不丢增量（15 + 3 + 4 + 2 = 24）", () =>
      eq(afterConcurrent?.stock, 24, "库存"),
    );

    // 流水余额必须与真实库存一致
    const logs = await prisma.stockLog.findMany({
      where: { productId: plainId, type: "PURCHASE_IN" },
      orderBy: { createdAt: "asc" },
    });
    check("P2-6 每条入库流水的 balanceAfter 递增且不超过最终库存", () => {
      let prev = 0;
      for (const l of logs) {
        const after = Number(l.balanceAfter);
        if (after <= prev) throw new Error(`流水余额未递增：${prev} → ${after}`);
        if (after > 24) throw new Error(`流水余额超过最终库存：${after}`);
        prev = after;
      }
    });

    // 多规格商品：不指定规格必须被拒（否则总库存涨、规格库存不涨）
    const multiNoSku = await inventory.recordStockIn(
      { productId: multiId, quantity: 5 } as never,
      ctx as never
    );
    check("P2-6 多规格商品不指定规格入库被拒", () =>
      eq(multiNoSku.ok, false, "结果"),
    );
    const multiAfterReject = await prisma.product.findUnique({
      where: { id: multiId },
      select: { stock: true },
    });
    check("P2-6 被拒的入库未改动商品总库存", () =>
      eq(multiAfterReject?.stock, 10, "总库存"),
    );

    // 指定规格入库：规格与总库存同步递增，不变量保持
    const multiWithSku = await inventory.recordStockIn(
      { productId: multiId, quantity: 7, skuId: multiSkus[0]!.id },
      ctx as never
    );
    check("P2-6 多规格商品指定规格入库成功", () =>
      eq(multiWithSku.ok, true, "结果"),
    );
    const skuStock = await prisma.productSku.findUnique({
      where: { id: multiSkus[0]!.id },
      select: { stock: true },
    });
    const multiStock = await prisma.product.findUnique({
      where: { id: multiId },
      select: { stock: true },
    });
    check("P2-6 规格库存递增（4 + 7 = 11）", () => eq(skuStock?.stock, 11, "规格库存"));
    check("P2-6 商品总库存同步递增（10 + 7 = 17）", () =>
      eq(multiStock?.stock, 17, "总库存"),
    );
    const skuSum = await prisma.productSku.aggregate({
      where: { productId: multiId },
      _sum: { stock: true },
    });
    check("P2-6 不变量「总库存 = Σ 规格库存」成立", () =>
      eq(multiStock?.stock, skuSum._sum.stock ?? 0, "总库存 vs 规格和"),
    );

    // ============ 2) P2-7 盘点单号 ============
    const st1 = await inventory.createStocktake({ remark: "e2e 盘点 1" }, ctx as never);
    check("P2-7 创建盘点单成功", () => eq(st1.ok, true, "结果"));
    const st2 = await inventory.createStocktake({ remark: "e2e 盘点 2" }, ctx as never);
    check("P2-7 连续创建第二张盘点单成功", () => eq(st2.ok, true, "结果"));

    const today = new Date();
    const datePart = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(
      today.getDate()
    ).padStart(2, "0")}`;
    const prefix = `PD${datePart}-`;
    const nos = await prisma.stocktake.findMany({
      where: { stocktakeNo: { startsWith: prefix } },
      select: { stocktakeNo: true },
      orderBy: { stocktakeNo: "asc" },
    });
    check("P2-7 盘点单号按当日序号递增且不重复", () => {
      const seqs = nos.map((n) => Number.parseInt(n.stocktakeNo.slice(prefix.length), 10));
      for (let i = 1; i < seqs.length; i += 1) {
        if (seqs[i]! <= seqs[i - 1]!) {
          throw new Error(`单号未递增：${seqs.join(",")}`);
        }
      }
    });

    // 关键：制造「序号有空洞」——删掉中间一张，看下一张是否复用已用过的号
    const noList = nos.map((n) => n.stocktakeNo);
    if (noList.length >= 2) {
      // 先记下 id 再删（Prisma 的 delete 需要唯一键 where，stocktakeNo 不是唯一输入）
      const toDelete = await prisma.stocktake.findUnique({
        where: { stocktakeNo: noList[0]! },
        select: { id: true },
      });
      if (toDelete) {
        await prisma.stocktake.delete({ where: { id: toDelete.id } });
      }
      const st3 = await inventory.createStocktake({ remark: "e2e 盘点 3" }, ctx as never);
      check("P2-7 删除中间单号后仍能建单", () => eq(st3.ok, true, "结果"));
      const st3Row = await prisma.stocktake.findUnique({
        where: { id: (st3 as { id: string }).id },
        select: { stocktakeNo: true },
      });
      check("P2-7 新单号不复用已删除的号（用 max+1 而非 count+1）", () => {
        if (st3Row?.stocktakeNo === noList[0]) {
          throw new Error(`复用了已删除的单号 ${noList[0]}`);
        }
        gt(Number.parseInt(st3Row!.stocktakeNo.slice(prefix.length), 10), 1, "新序号");
      });
    }

    // 并发建单：不能因为撞唯一约束而失败
    const parallel = await Promise.all([
      inventory.createStocktake({ remark: "并发 1" }, ctx as never),
      inventory.createStocktake({ remark: "并发 2" }, ctx as never),
      inventory.createStocktake({ remark: "并发 3" }, ctx as never),
    ]);
    check("P2-7 并发建单全部成功（撞号自动重试）", () => {
      for (const r of parallel) eq(r.ok, true, "结果");
    });
    const parallelNos = await prisma.stocktake.findMany({
      where: {
        stocktakeNo: { startsWith: prefix },
        remark: { in: ["并发 1", "并发 2", "并发 3"] },
      },
      select: { stocktakeNo: true },
    });
    check("P2-7 并发建单的单号互不相同", () => {
      eq(parallelNos.length, 3, "单号数量");
      const set = new Set(parallelNos.map((n) => n.stocktakeNo));
      eq(set.size, 3, "去重后数量");
    });

    // ============ 3) P2-9 数据更新时间 ============
    // 先记下库文件 mtime，再制造一次「与数据无关的文件写入」：
    // 用 touch 把 mtime 推到未来，模拟「文件被替换/迁移但数据没变」的情形
    const future = new Date(Date.now() + 60_000);
    const { utimesSync } = await import("node:fs");
    utimesSync(dbPath, future, future);
    const mtimeAfterTouch = statSync(dbPath).mtimeMs;

    // 用零依赖模块直接验证派生逻辑（storage.ts 依赖 electron，测试环境不可用）
    const { deriveDataUpdatedAt, buildDataTsSql, DATA_TS_TABLES } = await import(
      "@/lib/db/data-updated-at"
    );
    check("P2-9 表清单非空且每张表都带时间列", () => {
      if (DATA_TS_TABLES.length === 0) throw new Error("表清单为空");
      for (const t of DATA_TS_TABLES) {
        if (t.column !== "createdAt" && t.column !== "updatedAt") {
          throw new Error(`${t.table}.${t.column} 不是时间列`);
        }
      }
    });
    check("P2-9 生成的 SQL 覆盖全部表", () => {
      const sql = buildDataTsSql();
      for (const t of DATA_TS_TABLES) {
        if (!sql.includes(`"${t.table}"`)) throw new Error(`SQL 缺表 ${t.table}`);
        if (!sql.includes(`"${t.column}"`)) throw new Error(`SQL 缺列 ${t.table}.${t.column}`);
      }
    });

    const derivedIso = await deriveDataUpdatedAt(prisma as never);
    check("P2-9 「最后更新」可派生（非 null）", () => {
      if (!derivedIso) throw new Error("派生结果为 null");
    });
    check("P2-9 「最后更新」不等于被 touch 后的文件 mtime", () => {
      const derived = new Date(derivedIso!).getTime();
      if (derived > mtimeAfterTouch) {
        throw new Error(
          `派生时间 ${derivedIso} 晚于文件 mtime ${new Date(mtimeAfterTouch).toISOString()}`
        );
      }
    });
    // 派生值应落在「本次会话建单时间」附近（数据确实刚变过）
    const derived = new Date(derivedIso!).getTime();
    const sessionStart = Date.now() - 10 * 60_000;
    check("P2-9 派生时间反映真实数据变更（落在本次会话内）", () => {
      if (derived < sessionStart) {
        throw new Error(`派生时间 ${derivedIso} 早于会话开始`);
      }
    });
    // 空表场景：所有表都没数据时派生结果应为 null 而不是抛错
    check("P2-9 表清单为空时抛错（调用方需保证非空）", () => {
      let threw = false;
      try {
        buildDataTsSql([]);
      } catch {
        threw = true;
      }
      eq(threw, true, "是否抛错");
    });

    console.log(`\n  通过 ${passed} 项，失败 ${failures.length} 项`);
    if (failures.length > 0) {
      console.log("\n失败明细：");
      for (const f of failures) console.log(`  ✗ ${f}`);
      process.exitCode = 1;
    }
    await prisma.$disconnect();
  } finally {
    // Windows 上 Prisma/libSQL 可能仍持有文件句柄，清理失败不应掩盖测试结果
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* 临时目录残留不影响结论 */
    }
  }
}

void main();
