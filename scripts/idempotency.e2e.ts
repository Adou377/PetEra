// 幂等包装器本机端（SQLite）语义回归（WP2）：重放返回首次结果、失败释放占位、
// 非幂等信道直执行、本机 storeId 兜底。与云端 cloud-pg.e2e 的 HTTP 幂等回归互补。
// 跑法：npm run test:e2e（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-idempotency-"));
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

  const { withIdempotency } = await import("../src/lib/idempotency");
  const { Channel } = await import("../src/lib/ipc/channels");
  assert.ok(Channel.posSettleOrder, "Channel.posSettleOrder 应存在");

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

  const storeCtx = { storeId: "local-store" };

  await check("重放：同 (storeId, opId) 第二次调用返回首次结果且不再执行", async () => {
    let runs = 0;
    const first = await withIdempotency({ ...storeCtx, opId: "op-replay-1" }, Channel.posSettleOrder, async () => {
      runs += 1;
      return { orderId: "ord-1", total: 100 };
    });
    const second = await withIdempotency({ ...storeCtx, opId: "op-replay-1" }, Channel.posSettleOrder, async () => {
      runs += 1;
      return { orderId: "ord-2", total: 999 };
    });
    assert.deepEqual(second, { orderId: "ord-1", total: 100 }, "重放应返回首次结果");
    assert.equal(first.orderId, "ord-1");
    assert.equal(runs, 1, "第二次调用不得真正执行业务函数");
  });

  await check("失败释放：业务失败删除占位，同 opId 重试重新执行", async () => {
    let runs = 0;
    await assert.rejects(
      withIdempotency({ ...storeCtx, opId: "op-fail-1" }, Channel.orderRefund, async () => {
        runs += 1;
        throw new Error("库存不足");
      }),
      /库存不足/
    );
    const retried = await withIdempotency({ ...storeCtx, opId: "op-fail-1" }, Channel.orderRefund, async () => {
      runs += 1;
      return { ok: true };
    });
    assert.deepEqual(retried, { ok: true }, "失败释放占位后重试应成功");
    assert.equal(runs, 2, "失败一次 + 重试一次 = 执行两次");
    const leftover = await prisma.operationIdempotency.findMany({
      where: { storeId: "local-store", opType: Channel.orderRefund },
    });
    assert.equal(
      leftover.filter((r) => r.resultJson === null).length,
      0,
      "不得残留无结果的失败占位"
    );
    assert.equal(leftover.length, 1, "重试成功后恰留一条已写入结果的记录");
  });

  await check("并发重放：同 opId 并发请求只执行一次，其余等待首次结果", async () => {
    let runs = 0;
    const [a, b, c] = await Promise.all([
      withIdempotency({ ...storeCtx, opId: "op-conc-1" }, Channel.memberAddBalance, async () => {
        runs += 1;
        await new Promise((r) => setTimeout(r, 120));
        return { seq: runs };
      }),
      withIdempotency({ ...storeCtx, opId: "op-conc-1" }, Channel.memberAddBalance, async () => {
        runs += 1;
        return { seq: runs };
      }),
      withIdempotency({ ...storeCtx, opId: "op-conc-1" }, Channel.memberAddBalance, async () => {
        runs += 1;
        return { seq: runs };
      }),
    ]);
    assert.equal(runs, 1, "并发同 opId 只允许一次执行");
    assert.deepEqual(a, { seq: 1 });
    assert.deepEqual(b, { seq: 1 });
    assert.deepEqual(c, { seq: 1 });
  });

  await check("非幂等信道：带 opId 也直接执行", async () => {
    let runs = 0;
    const r = await withIdempotency({ ...storeCtx, opId: "op-nonidem-1" }, "member:list", async () => {
      runs += 1;
      return { via: "direct" };
    });
    assert.deepEqual(r, { via: "direct" });
    assert.equal(runs, 1);
    const r2 = await withIdempotency({ ...storeCtx, opId: "op-nonidem-2" }, "member:list", async () => {
      runs += 1;
      return { via: "direct-2" };
    });
    assert.deepEqual(r2, { via: "direct-2" });
    assert.equal(runs, 2, "非幂等信道每次都执行");
  });

  await check("缺 opId：幂等信道也直接执行（兼容既有单机调用）", async () => {
    let runs = 0;
    await withIdempotency(storeCtx, Channel.posSettleOrder, () => {
      runs += 1;
      return null;
    });
    await withIdempotency(storeCtx, Channel.posSettleOrder, () => {
      runs += 1;
      return null;
    });
    assert.equal(runs, 2);
  });

  await check("本机兜底：ctx.storeId 为空时回退当前租户上下文 / local-store", async () => {
    let runs = 0;
    const r1 = await withIdempotency({ storeId: null, opId: "op-fallback-1" }, Channel.posSettleOrder, () => {
      runs += 1;
      return { v: 1 };
    });
    const r2 = await withIdempotency({ storeId: null, opId: "op-fallback-1" }, Channel.posSettleOrder, () => {
      runs += 1;
      return { v: 2 };
    });
    assert.deepEqual(r1, { v: 1 });
    assert.deepEqual(r2, { v: 1 }, "空 storeId 应回退同一租户并命中首次结果");
    assert.equal(runs, 1);
  });

  await prisma.$disconnect();

  console.log(`\n幂等包装器本机端回归：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
