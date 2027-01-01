// 桌面端 HttpTransport 接线端到端验证（D-10）：
// A. 混合路由：按运行模式 / 信道前缀在 IPC 与 HTTP 之间选择，未配置 API 地址时明确报错；
// B. 「本机使用」绑定：云端身份 → 本地最小身份镜像、旧单机租户数据迁移、本地长期会话、重复绑定保护。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  // ---------- A. 混合路由 ----------
  const storage = new Map<string, string>();
  const sessionStore = new Map<string, string>();
  const calls: Array<{ kind: "http" | "ipc"; channel: string }> = [];
  let savedCloudToken: string | null = null;
  let cloudSessionCalls = 0;
  const mockWindow: Record<string, unknown> = {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    sessionStorage: {
      getItem: (k: string) => sessionStore.get(k) ?? null,
      setItem: (k: string, v: string) => void sessionStore.set(k, v),
      removeItem: (k: string) => void sessionStore.delete(k),
    },
    desktop: {
      isDesktop: true,
      platform: "win32",
      cloudApiUrl: "http://127.0.0.1:3001",
      api: {
        invoke: async (channel: string) => {
          calls.push({ kind: "ipc", channel });
          return { via: "ipc", channel };
        },
      },
      cloudSession: {
        save: async (token: string) => {
          cloudSessionCalls += 1;
          savedCloudToken = token;
          return { ok: true };
        },
        load: async () => {
          cloudSessionCalls += 1;
          return savedCloudToken ? { ok: true, token: savedCloudToken } : { ok: false };
        },
        clear: async () => {
          cloudSessionCalls += 1;
          savedCloudToken = null;
          return { ok: true };
        },
      },
    },
  };
  (globalThis as unknown as { window: unknown }).window = mockWindow;
  const nav = { onLine: true };
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const channel = decodeURIComponent(String(url).split("/api/app/")[1] ?? "");
    calls.push({ kind: "http", channel });
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: { via: "http", channel } }),
    } as unknown as Response;
  }) as typeof fetch;
  delete process.env.NEXT_PUBLIC_CLOUD_API_URL;

  const { invoke, setSessionToken } = await import("../src/lib/ipc/client");
  const { setDesktopMode } = await import("../src/lib/desktop-mode");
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
  const lastCall = () => calls[calls.length - 1];

  await check("未选定模式：cloud:* 走 HTTP，业务信道走 IPC", async () => {
    setDesktopMode(null);
    setSessionToken("local-token");
    calls.length = 0;
    const r1 = await invoke<{ via: string }>(Channel.cloudSignIn, { account: "1", password: "x" });
    assert.equal(r1.via, "http");
    assert.equal(lastCall()?.kind, "http");
    const r2 = await invoke<{ via: string }>(Channel.memberList, {});
    assert.equal(r2.via, "ipc");
    assert.equal(lastCall()?.kind, "ipc");
  });

  await check("CLOUD 模式：业务信道走 HTTP，auth/storage/离线凭据仍走 IPC", async () => {
    setDesktopMode("CLOUD");
    calls.length = 0;
    assert.equal((await invoke<{ via: string }>(Channel.memberList, {})).via, "http");
    assert.equal((await invoke<{ via: string }>(Channel.storeSwitch, { storeId: "s2" })).via, "http");
    assert.equal((await invoke<{ via: string }>(Channel.authGetSession)).via, "ipc");
    assert.equal((await invoke<{ via: string }>(Channel.storageInfo)).via, "ipc");
    assert.equal((await invoke<{ via: string }>(Channel.cloudIssueOfflineCredential, { cloudToken: "t" })).via, "ipc");
  });

  await check("LOCAL 模式：业务信道走 IPC，云端账号信道仍走 HTTP", async () => {
    setDesktopMode("LOCAL");
    calls.length = 0;
    assert.equal((await invoke<{ via: string }>(Channel.memberList, {})).via, "ipc");
    assert.equal((await invoke<{ via: string }>(Channel.cloudGetSession)).via, "http");
    assert.equal(lastCall()?.kind, "http");
  });

  await check("桌面端未配置云端 API 地址：cloud:* 明确报错，不静默落到本地 IPC", async () => {
    setDesktopMode(null);
    (mockWindow.desktop as { cloudApiUrl: string }).cloudApiUrl = "";
    await assert.rejects(() => invoke(Channel.cloudSignIn, {}), /未配置云端 API 地址/);
    (mockWindow.desktop as { cloudApiUrl: string }).cloudApiUrl = "http://127.0.0.1:3001";
  });

  await check("浏览器环境：配置 API 基址后走 HTTP", async () => {
    const prevDesktop = (mockWindow as { desktop?: unknown }).desktop;
    delete (mockWindow as { desktop?: unknown }).desktop;
    (mockWindow as { __PETERA_CLOUD_API_URL__?: string }).__PETERA_CLOUD_API_URL__ =
      "http://127.0.0.1:3001";
    calls.length = 0;
    const r = await invoke<{ via: string }>(Channel.memberList, {});
    assert.equal(r.via, "http");
    (mockWindow as { desktop?: unknown }).desktop = prevDesktop;
    delete (mockWindow as { __PETERA_CLOUD_API_URL__?: string }).__PETERA_CLOUD_API_URL__;
  });

  // ---------- A2. 桌面云端会话持久化 ----------
  const { setCloudToken, persistCloudToken, restoreCloudToken, CLOUD_TOKEN_KEY } =
    await import("../src/lib/tenant-cache");

  await check("桌面端云端 token 持久化：保存 → 清空 sessionStorage 后可恢复", async () => {
    sessionStore.clear();
    savedCloudToken = null;
    setCloudToken("cloud-tok-1");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(sessionStore.get(CLOUD_TOKEN_KEY), "cloud-tok-1");
    assert.equal(savedCloudToken, "cloud-tok-1");
    // 模拟应用重启：sessionStorage 清空，从安全存储恢复
    sessionStore.delete(CLOUD_TOKEN_KEY);
    assert.equal(await restoreCloudToken(), "cloud-tok-1");
    assert.equal(sessionStore.get(CLOUD_TOKEN_KEY), "cloud-tok-1");
  });

  await check("桌面端云端登出（清除 token）同时清理持久化", async () => {
    setCloudToken(null);
    await persistCloudToken(null);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(sessionStore.get(CLOUD_TOKEN_KEY), undefined);
    assert.equal(savedCloudToken, null);
    sessionStore.delete(CLOUD_TOKEN_KEY);
    assert.equal(await restoreCloudToken(), "");
  });

  await check("浏览器端不调用安全存储：仅 sessionStorage 会话级", async () => {
    const prevDesktop = (mockWindow as { desktop?: unknown }).desktop;
    delete (mockWindow as { desktop?: unknown }).desktop;
    const before = cloudSessionCalls;
    sessionStore.clear();
    setCloudToken("browser-tok");
    await persistCloudToken("browser-tok");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(cloudSessionCalls, before);
    assert.equal(sessionStore.get(CLOUD_TOKEN_KEY), "browser-tok");
    sessionStore.delete(CLOUD_TOKEN_KEY);
    assert.equal(await restoreCloudToken(), "");
    (mockWindow as { desktop?: unknown }).desktop = prevDesktop;
  });

  globalThis.fetch = prevFetch;

  // ---------- B. 本机使用绑定（local-bind） ----------
  const dir = mkdtempSync(join(tmpdir(), "petera-local-bind-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");
  const configFile = join(dir, "config.json");
  writeFileSync(configFile, JSON.stringify({ betterAuthSecret: "test-secret" }), "utf8");
  const sql = execSync(
    "npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script",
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
  initRuntime({
    database: { url: `file:${dbPath}` },
    secret: "test-secret",
    baseURL: "http://localhost",
    configFile,
  });
  const localBind = await import("../electron/backend/local-bind");
  const authService = await import("../electron/backend/auth-service");
  const db = getPrisma();

  // 模拟单机老数据：默认设置行 + local-store 的业务行 + 本机老账号（同手机号）
  await db.storeSettings.create({
    data: { id: 1, storeName: "本机宠物店", storeId: "local-store" },
  });
  await db.member.create({
    data: { storeId: "local-store", name: "老会员", phone: "13900002222", balance: 100 },
  });
  const oldUser = await db.user.create({
    data: {
      name: "本机老板",
      username: "13900002222",
      email: "13900002222@petera.local",
      emailVerified: true,
      phone: "13900002222",
      active: true,
    },
  });

  const identity = {
    userId: "cloud_user_1",
    name: "云端老板",
    username: "13900002222",
    phone: "13900002222",
    storeId: "cloud_store_1",
    storeName: "云端门店",
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  };

  let firstLocalToken = "";

  await check("首次绑定：复用同手机号本地用户，迁移 local-store 数据到云端租户", async () => {
    const r = await localBind.bindLocalTenantToCloudStore(identity);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    firstLocalToken = r.localToken;
    assert.equal(r.localUserId, oldUser.id);
    assert.equal(await db.user.count(), 1);
    const settings = await db.storeSettings.findUnique({ where: { id: 1 } });
    assert.equal(settings?.storeId, "cloud_store_1");
    assert.equal(settings?.storeName, "云端门店");
    const member = await db.member.findFirst({ where: { name: "老会员" } });
    assert.equal(member?.storeId, "cloud_store_1");
    const binding = localBind.getLocalBinding();
    assert.deepEqual(
      { userId: binding?.userId, storeId: binding?.storeId },
      { userId: "cloud_user_1", storeId: "cloud_store_1" }
    );
  });

  await check("本地长期会话可被 verifyToken 校验（LOCAL + storeId + 用户有效）", async () => {
    const user = await authService.verifyToken(firstLocalToken);
    assert.ok(user);
    assert.equal(user?.id, oldUser.id);
    assert.equal(user?.storeId, "cloud_store_1");
    assert.equal(user?.mode, "LOCAL");
    const session = await db.session.findUnique({ where: { token: firstLocalToken } });
    assert.equal(session?.storeId, "cloud_store_1");
    assert.equal(session?.mode, "LOCAL");
  });

  await check("同门店重复绑定幂等：仅保留最新本地会话，不重复建用户", async () => {
    const r = await localBind.bindLocalTenantToCloudStore(identity);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.notEqual(r.localToken, firstLocalToken);
    assert.equal(await db.user.count(), 1);
    assert.equal(await db.session.count({ where: { storeId: "cloud_store_1", mode: "LOCAL" } }), 1);
    assert.equal(await authService.verifyToken(firstLocalToken), null);
    const ok = await authService.verifyToken(r.localToken);
    assert.equal(ok?.storeId, "cloud_store_1");
  });

  await check("本机已绑定其他账号/门店时拒绝重复绑定", async () => {
    const other = await localBind.bindLocalTenantToCloudStore({
      ...identity,
      storeId: "cloud_store_2",
      storeName: "另一家店",
    });
    assert.equal(other.ok, false);
    assert.match(other.ok ? "" : other.error, /已绑定/);
    const otherUser = await localBind.bindLocalTenantToCloudStore({
      ...identity,
      userId: "cloud_user_2",
    });
    assert.equal(otherUser.ok, false);
  });

  await check("无本地用户的新环境：自动创建最小身份行与设置单例", async () => {
    const dir2 = mkdtempSync(join(tmpdir(), "petera-local-bind2-"));
    const db2Path = join(dir2, "test.db").replace(/\\/g, "/");
    const cfg2 = join(dir2, "config.json");
    writeFileSync(cfg2, JSON.stringify({ betterAuthSecret: "test-secret" }), "utf8");
    execSync(`npx prisma db execute --file "${sqlPath}"`, {
      encoding: "utf-8",
      env: { ...process.env, DATABASE_URL: `file:${db2Path}` },
    });
    initRuntime({
      database: { url: `file:${db2Path}` },
      secret: "test-secret",
      baseURL: "http://localhost",
      configFile: cfg2,
    });
    const db2 = getPrisma();
    const r = await localBind.bindLocalTenantToCloudStore({
      userId: "cloud_user_9",
      name: "新老板",
      username: "13900009999",
      phone: "13900009999",
      storeId: "cloud_store_9",
      storeName: "新门店",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const u = await db2.user.findUnique({ where: { username: "13900009999" } });
    assert.equal(u?.phone, "13900009999");
    const settings = await db2.storeSettings.findFirst({ where: { storeId: "cloud_store_9" } });
    assert.equal(settings?.storeName, "新门店");
    const s = await db2.session.findUnique({ where: { token: r.localToken } });
    assert.equal(s?.userId, u?.id);
    assert.equal(s?.storeId, "cloud_store_9");
  });

  console.log(`\n桌面端 HttpTransport 接线验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
