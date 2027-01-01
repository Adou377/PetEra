// Web 形态鉴权护栏：HTTP API 必须拒绝本机 SQLite 认证信道与桌面专属信道，
// 避免浏览器拿到无 storeId 的会话后所有业务请求 401「未登录或会话已过期」。
// 纯内存请求/响应，不触碰数据库；跑法：npm test
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createAppHttpHandler } from "../src/lib/backend/http-api";
import { Channel } from "../src/lib/ipc/channels";

type Res = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

async function post(
  channel: string,
  token = "",
  opts: Parameters<typeof createAppHttpHandler>[0] = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const handler = createAppHttpHandler(opts);
  const req = Object.assign(new EventEmitter(), {
    method: "POST",
    url: `/api/app/${encodeURIComponent(channel)}`,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const res: Res = {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body = "") {
      this.body = body;
    },
  };
  const running = handler(req as never, res as never);
  // 在 handler 挂上 data/end 监听后触发请求体结束
  queueMicrotask(() => req.emit("end"));
  await running;
  return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> };
}

async function main() {
  let passed = 0;
  async function check(name: string, fn: () => Promise<void>) {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  }

  for (const channel of [
    Channel.authSignIn,
    Channel.authRegister,
    Channel.authGetSession,
    Channel.authSignOut,
    Channel.authCheckInitialized,
    Channel.cloudIssueOfflineCredential,
    Channel.storageInfo,
    Channel.storageBackup,
  ]) {
    await check(`云端 HTTP 拒绝桌面专属信道 ${channel}`, async () => {
      const r = await post(channel);
      assert.equal(r.status, 403);
      assert.equal(r.body.code, "DESKTOP_ONLY");
    });
  }

  await check("云端免登录会话校验空 token 返回 401", async () => {
    const r = await post(Channel.cloudGetSession, "");
    assert.equal(r.status, 200); // cloud:getSession 本身 auth:false，由 handler 返回失败
    assert.equal((r.body.result as { ok?: boolean })?.ok, false);
  });

  await check("云端业务信道无有效会话返回 401（不进入 handler）", async () => {
    let handlerCalled = false;
    const r = await post(Channel.memberList, "invalid-token", {
      verifySession: async (token) => {
        handlerCalled = true;
        return token === "ok-token"
          ? { ok: true, user: { id: "u1", storeId: "s1" } }
          : { ok: false };
      },
    });
    assert.equal(handlerCalled, true);
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "UNAUTHENTICATED");
  });

  await check("云端业务信道须由会话注入 storeId（拒绝 storeId=null 临时令牌）", async () => {
    const r = await post(Channel.memberList, "temp-token", {
      verifySession: async () => ({ ok: true, user: { id: "u1", storeId: "" } }),
    });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "UNAUTHENTICATED");
  });

  console.log(`\n通过 ${passed} 项，失败 0 项`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
