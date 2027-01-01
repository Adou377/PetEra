// PG RLS 事务绑定回归：验证 withPgRlsContext / runWithPgRls / asTransactionClient 口径，
// 并守住 HTTP 入口必须经 runWithPgRls 进入的基础约束。
// 跑法：npm test（纯内存，不依赖数据库）
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  asTransactionClient,
  runWithPgRls,
  withPgRlsContext,
} from "../src/lib/db/pg-rls";
import { getRequestContext } from "../src/lib/request-context";

async function main() {
  let passed = 0;
  async function check(name: string, fn: () => void | Promise<void>) {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  }

  await check("withPgRlsContext 在事务内执行 SET LOCAL app.store_id", async () => {
    const calls: unknown[][] = [];
    await withPgRlsContext(
      {
        $queryRawUnsafe: async (...args: unknown[]) => {
          calls.push(args);
          return [];
        },
      },
      "store-abc"
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.[0], "SELECT set_config('app.store_id', $1, true)");
    assert.equal(calls[0]?.[1], "store-abc");
  });

  await check("withPgRlsContext 拒绝空 storeId", async () => {
    let threw = false;
    try {
      await withPgRlsContext({ $queryRawUnsafe: async () => [] }, "");
    } catch {
      threw = true;
    }
    assert.equal(threw, true);
  });

  await check("runWithPgRls 在单事务中绑定 storeId 与 tx 上下文", async () => {
    const calls: unknown[][] = [];
    const tx = {
      $queryRawUnsafe: async (...args: unknown[]) => {
        calls.push(args);
        return [];
      },
      marker: "bound-tx",
    };
    let nestedCalls = 0;
    const result = await runWithPgRls(
      {
        $transaction: async (fn) => {
          nestedCalls += 1;
          return fn(tx);
        },
      },
      { userId: "u1", storeId: "store-xyz", mode: "CLOUD" },
      "store-xyz",
      () => getRequestContext()
    );
    assert.equal(nestedCalls, 1);
    assert.equal(calls[0]?.[1], "store-xyz");
    assert.equal(result?.tx, tx);
    assert.equal(result?.storeId, "store-xyz");
    assert.equal(getRequestContext(), null);
  });

  await check("asTransactionClient 复用外层事务（回调形式不嵌套）", async () => {
    let nested = 0;
    const tx = {
      $transaction: async () => {
        nested += 1;
        return "nested";
      },
      marker: "outer",
    };
    const bound = asTransactionClient(tx) as unknown as {
      $transaction: (fn: (t: unknown) => unknown) => Promise<unknown>;
    };
    const inner = await bound.$transaction((t) => t);
    assert.equal(inner, tx);
    assert.equal(nested, 0);
  });

  await check("asTransactionClient 数组形式直接并发执行", async () => {
    let nested = 0;
    const tx = {
      $transaction: async () => {
        nested += 1;
        return [];
      },
    };
    const bound = asTransactionClient(tx) as unknown as {
      $transaction: (jobs: Promise<number>[]) => Promise<number[]>;
    };
    const res = await bound.$transaction([
      Promise.resolve(1),
      Promise.resolve(2),
    ]);
    assert.deepEqual(res, [1, 2]);
    assert.equal(nested, 0);
  });

  await check("HTTP 入口与建店 handler 均接入 RLS 绑定", () => {
    const httpApi = readFileSync("src/lib/backend/http-api.ts", "utf-8");
    assert.ok(httpApi.includes("runWithPgRls("));
    for (const file of [
      "electron/backend/cloud-auth.ts",
      "electron/backend/store-members.ts",
    ]) {
      assert.ok(readFileSync(file, "utf-8").includes("withPgRlsContext("));
    }
    const runtime = readFileSync("electron/backend/runtime.ts", "utf-8");
    assert.ok(runtime.includes("asTransactionClient"));
  });

  console.log(`\n通过 ${passed} 项，失败 0 项`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
