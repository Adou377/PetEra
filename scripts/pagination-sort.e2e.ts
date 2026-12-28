// 列表分页 + 查档排序 端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/pagination-sort.e2e.ts
//
// 验证目标（P2-12 / P2-17 查档排序）：
//   1) P2-12 库存流水 / 批次列表分页：skip/take 生效、total 是总数而非本页条数
//   2) P2-17 查档排序与检索用同一套大小写规则：
//      ASCII 不区分大小写（与 SQLite LIKE 一致），非 ASCII 区分大小写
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
  const dir = mkdtempSync(join(tmpdir(), "petera-pagesort-"));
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
    const memberLookup = await import("../electron/backend/member-lookup");

    // ============ 夹具：造 25 条流水 + 25 个批次 ============
    const category = await prisma.productCategory.create({
      data: { name: "主粮", sortOrder: 1 },
    });
    const created = await inventory.createProduct(
      {
        categoryId: category.id,
        name: "测试商品",
        costPrice: 20,
        retailPrice: 35,
        stock: 30,
        warningThreshold: 2,
      },
      ctx as never
    );
    if (!created.ok) throw new Error(`创建商品失败：${created.error}`);
    const productId = (created as { id: string }).id;

    // 25 次入库 → 25 条流水
    for (let i = 0; i < 25; i += 1) {
      await inventory.recordStockIn(
        { productId, quantity: 1, remark: `入库 ${i}` },
        ctx as never
      );
    }
    // 25 个批次（同号不同规格不适用，这里用不同 batchNo）
    for (let i = 0; i < 25; i += 1) {
      await prisma.productBatch.create({
        data: { productId, batchNo: `B-${String(i).padStart(3, "0")}`, quantity: 1 },
      });
    }

    // ============ 1) P2-12 流水分页 ============
    const logsAll = await inventory.listStockLogs({ productId }, ctx as never);
    await check("P2-12 流水 total 是全部条数（25 条入库 + 1 条初始建档）", () => {
      eq(logsAll.total, 26, "total");
    });
    await check("P2-12 流水默认每页取 take 条，条数少于 total", () => {
      if (logsAll.logs.length >= logsAll.total) {
        throw new Error(`本页 ${logsAll.logs.length} 条 >= total ${logsAll.total}`);
      }
    });

    const page1 = await inventory.listStockLogs({ productId, skip: 0, take: 10 }, ctx as never);
    const page2 = await inventory.listStockLogs({ productId, skip: 10, take: 10 }, ctx as never);
    const page3 = await inventory.listStockLogs({ productId, skip: 20, take: 10 }, ctx as never);
    await check("P2-12 流水分页：第 1 页 10 条", () => eq(page1.logs.length, 10, "第 1 页"));
    await check("P2-12 流水分页：第 2 页 10 条", () => eq(page2.logs.length, 10, "第 2 页"));
    await check("P2-12 流水分页：第 3 页 6 条（余数）", () => eq(page3.logs.length, 6, "第 3 页"));
    await check("P2-12 流水分页：每页 total 相同（都是总数）", () => {
      eq(page1.total, 26, "第 1 页 total");
      eq(page2.total, 26, "第 2 页 total");
      eq(page3.total, 26, "第 3 页 total");
    });
    await check("P2-12 流水分页：各页记录不重复（按 id 去重后仍为 26）", () => {
      const ids = new Set([
        ...page1.logs.map((l) => l.id),
        ...page2.logs.map((l) => l.id),
        ...page3.logs.map((l) => l.id),
      ]);
      eq(ids.size, 26, "去重后条数");
    });
    const outOfRange = await inventory.listStockLogs({ productId, skip: 999, take: 10 }, ctx as never);
    await check("P2-12 流水分页：越界页返回空数组且 total 不变", () => {
      eq(outOfRange.logs.length, 0, "越界页条数");
      eq(outOfRange.total, 26, "越界页 total");
    });

    // ============ 2) P2-12 批次分页 ============
    const batchesAll = await inventory.listBatches({ productId }, ctx as never);
    await check("P2-12 批次 total 是全部批次数（25 次入库各建一批 + 25 个手工批次 + 建档默认批次）", () => {
      eq(batchesAll.total, 51, "total");
    });
    const bPage1 = await inventory.listBatches({ productId, skip: 0, take: 10 }, ctx as never);
    const bPage2 = await inventory.listBatches({ productId, skip: 10, take: 10 }, ctx as never);
    await check("P2-12 批次分页：每页条数正确", () => {
      eq(bPage1.batches.length, 10, "第 1 页");
      eq(bPage2.batches.length, 10, "第 2 页");
    });
    await check("P2-12 批次分页：各页记录不重复", () => {
      const ids = new Set([
        ...bPage1.batches.map((b) => b.id),
        ...bPage2.batches.map((b) => b.id),
      ]);
      eq(ids.size, 20, "去重后条数");
    });
    await check("P2-12 批次分页：每页 total 相同", () => {
      eq(bPage1.total, 51, "第 1 页 total");
      eq(bPage2.total, 51, "第 2 页 total");
    });

    // ============ 3) P2-17 查档排序 ============
    // 大小写不同的同名会员：搜「TOM」应把 toml 排到 tomx 之前（ASCII 不敏感）
    await prisma.member.create({ data: { name: "tomx", phone: "13900000001" } });
    await prisma.member.create({ data: { name: "TOM", phone: "13900000002" } });
    await prisma.member.create({ data: { name: "Tommy", phone: "13900000003" } });

    const rows = await memberLookup.queryMemberDirectory("TOM");
    const names = rows.map((r) => r.name);
    await check("P2-17 搜 TOM 能查到大小写不同的记录（ASCII 不敏感）", () => {
      if (!names.includes("tomx") || !names.includes("TOM")) {
        throw new Error(`未查到大小写变体：${names.join(",")}`);
      }
    });
    await check("P2-17 精确匹配（TOM）排在前缀匹配（Tommy）之前", () => {
      const iTom = names.indexOf("TOM");
      const iTommy = names.indexOf("Tommy");
      if (iTom < 0 || iTommy < 0) throw new Error(`缺少对照项：${names.join(",")}`);
      if (iTom > iTommy) throw new Error(`排序错误：${names.join(",")}`);
    });
    await check("P2-17 大小写变体（tomx）与 Tommy 同为前缀匹配，按创建时间倒序", () => {
      // tomx 不是 TOM 的精确匹配（长度不同），只能是前缀匹配 → rank 1
      // Tommy 同样是前缀匹配 → rank 1；同组按 createdAt desc，先建的 Tommy 在前
      const iTomx = names.indexOf("tomx");
      const iTommy = names.indexOf("Tommy");
      if (iTomx < 0 || iTommy < 0) throw new Error(`缺少对照项：${names.join(",")}`);
      if (iTommy > iTomx) throw new Error(`同组排序错误：${names.join(",")}`);
      // 两者都必须排在精确匹配 TOM 之后
      const iTom = names.indexOf("TOM");
      if (iTom > iTomx) throw new Error(`精确匹配未排最前：${names.join(",")}`);
    });

    // 非 ASCII：SQLite LIKE 区分大小写，排序也必须区分
    await prisma.member.create({ data: { name: "Ärger", phone: "13900000004" } });
    await prisma.member.create({ data: { name: "ärger", phone: "13900000005" } });
    const deRows = await memberLookup.queryMemberDirectory("Ärger");
    const deNames = deRows.map((r) => r.name);
    await check("P2-17 非 ASCII 区分大小写（与 SQLite LIKE 一致）", () => {
      // SQLite LIKE '%Ärger%' 只命中 'Ärger'，不命中 'ärger'
      if (!deNames.includes("Ärger")) throw new Error("未命中 Ärger");
      if (deNames.includes("ärger")) {
        throw new Error(`不该命中 ärger（SQLite LIKE 区分非 ASCII 大小写）：${deNames.join(",")}`);
      }
    });

    // 纯函数断言（与 SQLite LIKE 规则一致）
    const { asciiLower, memberMatchRank } = await import("@/lib/member-lookup-rank");
    await check("P2-17 asciiLower 只折叠 ASCII 字母", () => {
      eq(asciiLower("ABC"), "abc", "ASCII");
      eq(asciiLower("ÄÖÜ"), "ÄÖÜ", "非 ASCII 保持原样");
    });
    await check("P2-17 memberMatchRank：ASCII 精确 → 0，前缀 → 1，宠物 → 2，其余 → 3", () => {
      eq(memberMatchRank("TOM", [], "tom"), 0, "ASCII 精确");
      eq(memberMatchRank("Tommy", [], "tom"), 1, "前缀");
      eq(memberMatchRank("张三", ["小咪"], "小咪"), 2, "宠物命中");
      eq(memberMatchRank("张三", [], "138"), 3, "其余");
    });
    await check("P2-17 memberMatchRank：非 ASCII 区分大小写（Ärger ≠ äger）", () => {
      eq(memberMatchRank("Ärger", [], "Ärger"), 0, "完全一致");
      eq(memberMatchRank("ärger", [], "Ärger"), 3, "大小写不同不算精确");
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
