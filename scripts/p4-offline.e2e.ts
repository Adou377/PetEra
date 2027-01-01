// P4 单机离线凭据与联网只读缓存端到端验证。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";

async function main() {
  // 模拟浏览器 localStorage / navigator
  const mem = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    },
  };
  const nav = { onLine: true };
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });

  const { issueOfflineCredential, verifyOfflineCredential } = await import("../src/lib/offline-credential");
  const {
    setActiveCacheStoreId,
    saveReadOnlySnapshot,
    loadReadOnlySnapshot,
    clearReadOnlySnapshot,
    OFFLINE_WRITE_MESSAGE,
  } = await import("../src/lib/offline-cache");
  const { HttpTransport } = await import("../src/lib/ipc/client");
  const { currentStoreId, setLocalTenantBinding } = await import("../src/lib/tenant-db");
  const { Channel } = await import("../src/lib/ipc/channels");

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

  const secret = "p4-test-secret";
  const cred = issueOfflineCredential(
    { userId: "u1", storeId: "store-1", storeName: "门店1", userName: "老板", phone: "13800000001" },
    secret
  );

  await check("离线凭据签发与本地验签通过", () => {
    const r = verifyOfflineCredential(JSON.stringify(cred), secret);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.credential.storeId, "store-1");
  });

  await check("离线凭据篡改 storeId / 签名被拒", () => {
    const forged = { ...cred, storeId: "store-2" };
    assert.equal(verifyOfflineCredential(forged, secret).ok, false);
    assert.equal(verifyOfflineCredential({ ...cred, signature: "00".repeat(32) }, secret).ok, false);
    assert.equal(verifyOfflineCredential(cred, "wrong-secret").ok, false);
  });

  await check("离线凭据过期 / 篡改停用状态被拒", () => {
    const now = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000);
    assert.match(
      (verifyOfflineCredential(cred, secret, now) as { error?: string }).error ?? "",
      /过期/
    );
    // active/memberActive 参与签名，篡改后验签失败（无法绕过停用/移除检查）
    assert.equal(verifyOfflineCredential({ ...cred, active: false }, secret).ok, false);
    assert.equal(verifyOfflineCredential({ ...cred, memberActive: false }, secret).ok, false);
  });

  await check("本地库绑定 (userId, storeId) 后无上下文使用绑定租户", () => {
    setLocalTenantBinding(null);
    assert.equal(currentStoreId(), "local-store");
    setLocalTenantBinding("store-1");
    assert.equal(currentStoreId(), "store-1");
    setLocalTenantBinding(null);
  });

  const transport = new HttpTransport("http://127.0.0.1:9", () => "test-token");
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ result: [{ id: "m1" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  await check("在线只读查询自动按 storeId 分区缓存", async () => {
    setActiveCacheStoreId("store-1");
    const res = await transport.invoke(Channel.memberList);
    assert.deepEqual(res, [{ id: "m1" }]);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(loadReadOnlySnapshot("store-1", Channel.memberList), [{ id: "m1" }]);
    assert.equal(loadReadOnlySnapshot("store-2", Channel.memberList), null);
    saveReadOnlySnapshot("store-2", Channel.memberList, [{ id: "m2" }]);
    assert.deepEqual(loadReadOnlySnapshot("store-1", Channel.memberList), [{ id: "m1" }]);
  });

  await check("断网只读查询返回缓存快照，不发起请求", async () => {
    nav.onLine = false;
    const before = fetchCalls;
    const res = await transport.invoke(Channel.memberList);
    assert.deepEqual(res, [{ id: "m1" }]);
    assert.equal(fetchCalls, before);
  });

  await check("断网写操作直接拒绝且不发起注定失败的写请求", async () => {
    const before = fetchCalls;
    await assert.rejects(
      () => transport.invoke(Channel.memberAddBalance, { memberId: "m1", amountCents: 100 }),
      /网络已断开/
    );
    assert.equal(fetchCalls, before);
    await assert.rejects(
      () => transport.invoke(Channel.posSettleOrder, {}),
      new RegExp(OFFLINE_WRITE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    );
    assert.equal(fetchCalls, before);
  });

  await check("切换门店后旧门店缓存不可见（租户分区隔离）", async () => {
    setActiveCacheStoreId("store-2");
    nav.onLine = false;
    const res = await transport.invoke(Channel.memberList);
    assert.deepEqual(res, [{ id: "m2" }]);
    clearReadOnlySnapshot("store-1");
    assert.equal(loadReadOnlySnapshot("store-1", Channel.memberList), null);
  });

  globalThis.fetch = originalFetch;
  nav.onLine = true;
  setActiveCacheStoreId(null);

  console.log(`\nP4 离线凭据与只读缓存验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
