// 请求级租户上下文单测：AsyncLocalStorage 隔离、强制注入与伪造 storeId 覆盖
// 跑法：npm run test:unit
import assert from "node:assert/strict";
import {
  getRequestContext,
  requireStoreId,
  runWithRequestContext,
  tenantWhere,
} from "../src/lib/request-context";

async function main() {
  // 1. 上下文外无租户，requireStoreId 必须抛错（禁止静默回退默认门店）
  assert.equal(getRequestContext(), null);
  assert.throws(() => requireStoreId(), /缺少租户上下文/);

  // 2. 同步执行与跨 await 异步传递
  const syncValue = runWithRequestContext(
    { userId: "u1", storeId: "s1", mode: "LOCAL", token: "t1" },
    () => requireStoreId()
  );
  assert.equal(syncValue, "s1");

  const asyncValue = await runWithRequestContext(
    { userId: "u1", storeId: "s2", mode: "CLOUD", token: "t2" },
    async () => {
      await new Promise((r) => setTimeout(r, 1));
      return {
        storeId: requireStoreId(),
        ctx: getRequestContext(),
      };
    }
  );
  assert.equal(asyncValue.storeId, "s2");
  assert.equal(asyncValue.ctx?.userId, "u1");
  assert.equal(asyncValue.ctx?.mode, "CLOUD");
  assert.equal(asyncValue.ctx?.token, "t2");

  // 3. 并发请求上下文互不串扰
  const [a, b] = await Promise.all([
    runWithRequestContext({ userId: "u1", storeId: "sA", mode: "CLOUD" }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return requireStoreId();
    }),
    runWithRequestContext({ userId: "u2", storeId: "sB", mode: "CLOUD" }, async () => {
      await new Promise((r) => setTimeout(r, 1));
      return requireStoreId();
    }),
  ]);
  assert.equal(a, "sA");
  assert.equal(b, "sB");

  // 4. tenantWhere 强制覆盖调用方伪造的 storeId
  const forged = runWithRequestContext(
    { userId: "u1", storeId: "s1", mode: "CLOUD" },
    () => tenantWhere({ id: "member-x", storeId: "s2" })
  );
  assert.deepEqual(forged, { id: "member-x", storeId: "s1" });

  // 5. 上下文结束自动清除
  assert.equal(getRequestContext(), null);
  assert.throws(() => requireStoreId(), /缺少租户上下文/);

  console.log("[request-context.test] PASS · 10 项断言");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
