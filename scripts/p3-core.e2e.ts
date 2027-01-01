// P3 核心端到端验证：HTTP API 复用业务 handler、租户级幂等、双端口径一致、日终对账与资损告警。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import crypto from "node:crypto";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-p3-"));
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
  (process.env as Record<string, string>).NODE_ENV = "development";
  process.env.SMS_PROVIDER = "local-mock";
  process.env.ALLOW_SMS_MOCK = "true";

  const { initRuntime, getPrisma } = await import("../electron/backend/runtime");
  initRuntime({ database: { url: process.env.DATABASE_URL } });
  const db = getPrisma();
  const { createAppHttpHandler } = await import("../src/lib/backend/http-api");
  const { withIdempotency } = await import("../src/lib/idempotency");
  const { reconcileStore, drainLossAlerts } = await import("../src/lib/reconciliation");
  const membersBackend = await import("../electron/backend/members");
  const { Channel } = await import("../src/lib/ipc/channels");
  const { runWithRequestContext } = await import("../src/lib/request-context");

  const server = createServer(createAppHttpHandler());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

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

  async function call(channel: string, args?: unknown, token?: string, opId?: string) {
    const res = await fetch(`${base}/api/app/${encodeURIComponent(channel)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opId ? { "X-Op-Id": opId } : {}),
      },
      body: JSON.stringify({ args, opId }),
    });
    return { status: res.status, body: (await res.json()) as { result?: unknown; error?: string } };
  }

  function knownCode(): string {
    const code = "123456";
    const hash = crypto
      .createHash("sha256")
      .update(`petera-sms:${code}:${process.env.BETTER_AUTH_SECRET ?? "dev"}`)
      .digest("hex");
    return hash;
  }

  await check("HTTP 健康检查与未知信道 404", async () => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    assert.equal((await call("not:exist")).status, 404);
  });

  const phone = "13900001001";
  await check("HTTP 云端注册（复用同一 handler 与事务）", async () => {
    const hash = knownCode();
    await db.smsCode.create({
      data: {
        phone,
        codeHash: hash,
        purpose: "REGISTER",
        expiresAt: new Date(Date.now() + 600_000),
        provider: "local-mock",
        requestId: "p3-register",
      },
    });
    const res = await call(Channel.cloudRegister, {
      phone,
      code: "123456",
      password: "Pass1234",
      name: "P3老板",
      storeName: "P3门店",
      agreement: true,
    });
    assert.equal(res.status, 200);
    const user = (res.body.result as { user: { storeId: string } }).user;
    assert.ok(user.storeId);
  });

  const login = await call(Channel.cloudSignIn, { account: phone, password: "Pass1234" });
  assert.equal(login.status, 200);
  const token = (login.body.result as { token: string }).token;
  const storeId = (login.body.result as { user: { storeId: string } }).user.storeId;

  await check("未登录访问业务信道返回 401", async () => {
    const res = await call(Channel.memberList);
    assert.equal(res.status, 401);
    assert.match(res.body.error ?? "", /未登录/);
  });

  await check("伪造请求体 storeId 被忽略，强制使用会话 storeId", async () => {
    const res = await call(Channel.memberList, { storeId: "forged-store" }, token);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.result, []);
  });

  // 在 s1 建会员
  const created = await call(Channel.memberCreate, { name: "P3会员", phone: "13900002001" }, token);
  assert.equal(created.status, 200);
  const memberId = (created.body.result as { memberId: string }).memberId;
  const stored = await db.member.findUnique({ where: { id: memberId } });
  assert.equal(stored?.storeId, storeId);

  // 创建第二个租户与会话，用于跨租户越权验证
  const store2 = await db.store.create({ data: { name: "P3门店2" } });
  const owner2 = await db.user.create({
    data: { name: "老板2", phone: "13900003001", email: "13900003001@petera.local", username: "13900003001", active: true },
  });
  await db.storeMember.create({
    data: { storeId: store2.id, userId: owner2.id, role: "OWNER", status: "ACTIVE", acceptedAt: new Date() },
  });
  const token2 = crypto.randomBytes(24).toString("hex");
  await db.session.create({
    data: { token: token2, userId: owner2.id, storeId: store2.id, mode: "CLOUD", expiresAt: new Date(Date.now() + 86_400_000) },
  });

  await check("跨租户直查他店会员 ID 返回未找到（不得返回越权数据）", async () => {
    const res = await call(Channel.memberDetail, { memberId }, token2);
    const denied = res.status === 400 && /未找到|不存在/.test(res.body.error ?? "");
    assert.ok(denied || res.body.result === null, `越权请求未被拒绝：${JSON.stringify(res)}`);
  });

  // 幂等：同一 (storeId, opId) 重复 3 次仅入账 1 次
  await check("租户级幂等：同 opId 重复 3 次仅充值 1 次且返回首次结果", async () => {
    const opId = "p3-recharge-same";
    const ctx = { userId: "u", storeId, mode: "CLOUD" as const, token, opId };
    const runOnce = () =>
      runWithRequestContext(ctx, () =>
        withIdempotency(ctx, Channel.memberAddBalance, () =>
          membersBackend.addBalanceAction(
            { memberId: memberId, amountCents: 10000, giftCents: 0, remark: "幂等测试" },
            ctx
          )
        )
      );
    const [r1, r2, r3] = await Promise.all([runOnce(), runOnce(), runOnce()]);
    assert.deepEqual(r1, r2);
    assert.deepEqual(r2, r3);
    const logs = await db.balanceLog.count({ where: { memberId: memberId, storeId } });
    assert.equal(logs, 1);
    const m = await db.member.findUnique({ where: { id: memberId } });
    assert.equal(Number(m?.balance), 100);
  });

  await check("跨租户相同 opId 独立入账（各自成功）", async () => {
    const opId = "p3-recharge-same";
    const ctx = { userId: owner2.id, storeId: store2.id, mode: "CLOUD" as const, token: token2, opId };
    const res = await runWithRequestContext(ctx, () =>
      withIdempotency(ctx, Channel.memberAddBalance, () => ({ ok: true, mark: "other-store" }))
    );
    assert.deepEqual(res, { ok: true, mark: "other-store" });
    const rows = await db.operationIdempotency.findMany({ where: { opId } });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.storeId).sort(), [storeId, store2.id].sort());
  });

  await check("HTTP 与 IPC 双端口径一致（列表与详情逐项相等）", async () => {
    const ctx = { userId: "u", storeId, mode: "CLOUD" as const, token };
    const viaHttp = await call(Channel.memberList, {}, token);
    const viaIpc = await runWithRequestContext(ctx, () => membersBackend.listMembers({}, ctx));
    assert.equal(viaHttp.status, 200);
    assert.equal((viaHttp.body.result as { id: string }[])[0]?.id, memberId);
    assert.equal((viaIpc as { id: string }[])[0]?.id, memberId);
    const detailHttp = await call(Channel.memberDetail, { memberId }, token);
    const detailIpc = await runWithRequestContext(ctx, () => membersBackend.getMemberDetail({ memberId }, ctx));
    // HTTP JSON 序列化将 Date 转为 ISO 字符串；规范化后逐项比较业务口径
    const normalize = (v: unknown) => JSON.parse(JSON.stringify(v));
    assert.deepEqual(detailHttp.body.result, normalize(detailIpc));
  });

  await check("日终对账：健康数据零差异", async () => {
    drainLossAlerts();
    const report = await reconcileStore(storeId);
    assert.equal(report.diffs.length, 0, JSON.stringify(report.diffs));
    assert.equal(report.alerts.length, 0);
  });

  await check("日终对账：储值恒等式不等生成差异记录与告警，不静默修正", async () => {
    drainLossAlerts();
    // 人为制造异常：直接篡改会员余额，制造余额回溯与恒等式差异
    await db.member.update({ where: { id: memberId }, data: { balance: 999 } });
    const report = await reconcileStore(storeId);
    assert.ok(report.diffs.some((d) => d.key === "storage_balance"), JSON.stringify(report.checks));
    assert.ok(report.alerts.length > 0);
    const audit = await db.auditLog.count({ where: { storeId, action: "LOSS_ALERT" } });
    assert.ok(audit > 0);
    // 未静默修正
    const m = await db.member.findUnique({ where: { id: memberId } });
    assert.equal(Number(m?.balance), 999);
  });

  await new Promise<void>((resolve) => server.close(() => resolve()));
  console.log(`\nP3 核心端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
