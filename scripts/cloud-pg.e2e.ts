// 真实 PostgreSQL 云端回归（本地 docker compose PG 模拟生产环境）。
// 覆盖：生产配置 fail-fast、PNVS 真实发送/核验路径（本地 mock PNVS 验签）、
// 双租户同名基础数据、P1-1 七个嵌套写入流程、退款、提成、盘点、邀请发码/撤销/激活、
// 绑定联网复核、忘记密码专用通道、幂等、HTTP IP 频控、cloud-server 日终对账调度。
//
// 跑法：docker compose up -d postgres && npm run test:cloud-pg
// 脚本自建临时库 petera_cloud_pgtest（跑完删除），不影响开发库 petera_cloud。
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";

const ROOT = process.cwd();
const TEST_DB = "petera_cloud_pgtest";
const PG_HOST = "127.0.0.1";
const PG_PORT = 5432;
const SUPER_USER = "petera";
const SUPER_PASS = "petera-dev-only";
const APP_USER = "petera_app";
const APP_PASS = "petera-app-dev-only";
const AUTH_SECRET = "petera-pg-e2e-secret-0123456789abcdef";
const PNVS_KEY_ID = "test-ak-id";
const PNVS_KEY_SECRET = "test-ak-secret";
const PNVS_SIGN_NAME = "测试签名";
const CODE = "123456";

const ADMIN_URL = `postgresql://${SUPER_USER}:${SUPER_PASS}@${PG_HOST}:${PG_PORT}/postgres`;
const TEST_ADMIN_URL = `postgresql://${SUPER_USER}:${SUPER_PASS}@${PG_HOST}:${PG_PORT}/${TEST_DB}`;
const TEST_APP_URL = `postgresql://${APP_USER}:${APP_PASS}@${PG_HOST}:${PG_PORT}/${TEST_DB}?schema=public`;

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

function percentEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/\+/g, "%20")
    .replace(/\*/g, "%2A")
    .replace(/%7E/g, "~");
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => resolve(text));
    req.on("error", reject);
  });
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

// ===== 阿里云 PNVS 本地模拟服务：校验 RPC 签名、托管验证码下发与核验 =====
function startMockPnvs(): Promise<{ server: http.Server; port: number; sent: Array<Record<string, string>> }> {
  const sent: Array<Record<string, string>> = [];
  const codes = new Map<string, string>();
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const params = Object.fromEntries(new URLSearchParams(raw));
    const send = (body: unknown, status = 200) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST") return send({ Code: "MethodNotAllowed" }, 405);
    const { Signature, ...rest } = params;
    const canonical = Object.keys(rest)
      .sort()
      .map((k) => `${percentEncode(k)}=${percentEncode(rest[k] ?? "")}`)
      .join("&");
    const stringToSign = `POST&${percentEncode("/")}&${percentEncode(canonical)}`;
    const expected = crypto
      .createHmac("sha1", `${PNVS_KEY_SECRET}&`)
      .update(stringToSign)
      .digest("base64");
    if (!Signature || Signature !== expected || params.AccessKeyId !== PNVS_KEY_ID) {
      return send({ Code: "SignatureDoesNotMatch", Message: "签名不匹配", Success: false });
    }
    const action = params.Action;
    if (action === "SendSmsVerifyCode") {
      sent.push(params);
      if (!params.PhoneNumber || !params.SignName || !params.TemplateCode) {
        return send({ Code: "InvalidParameter", Message: "缺少必填参数", Success: false });
      }
      codes.set(params.PhoneNumber, CODE);
      return send({
        Code: "OK",
        Message: "OK",
        Success: true,
        RequestId: `req-${sent.length}`,
        Model: { BizId: `biz-${sent.length}` },
      });
    }
    if (action === "CheckSmsVerifyCode") {
      const expect = codes.get(params.PhoneNumber);
      const pass = Boolean(expect) && params.VerifyCode === expect;
      return send({
        Code: "OK",
        Message: "OK",
        Success: true,
        RequestId: `chk-${params.PhoneNumber}-${params.VerifyCode}`,
        Model: { VerifyResult: pass ? "PASS" : "FAIL" },
      });
    }
    return send({ Code: "UnsupportedAction", Message: `未知 Action ${action}`, Success: false });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === "object" && addr ? addr.port : 0, sent });
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // 尚未就绪
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`云端服务健康检查超时：${baseUrl}`);
}

async function main() {
  console.log("\n▶ 真实 PostgreSQL 云端回归（docker PG 模拟生产）");

  // 重新构建云端产物，确保运行的是当前源码
  const build = spawnSync(process.execPath, [path.join(ROOT, "scripts", "esbuild-cloud-server.cjs")], {
    cwd: ROOT,
    encoding: "utf-8",
    timeout: 120000,
  });
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr);
    throw new Error("cloud:build 失败");
  }

  // ---------- 1. 生产配置 fail-fast ----------
  const serverEntry = path.join(ROOT, "dist", "cloud", "server.mjs");
  const baseProdEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    PORT: "39999",
    HOST: "127.0.0.1",
    CLOUD_APP_DATABASE_URL: TEST_APP_URL,
    CLOUD_DATABASE_URL: TEST_ADMIN_URL,
    BETTER_AUTH_SECRET: AUTH_SECRET,
    BETTER_AUTH_URL: "http://127.0.0.1:39999",
    ALLOW_SMS_MOCK: "false",
  };
  delete baseProdEnv.PNVS_ACCESS_KEY_ID;
  delete baseProdEnv.PNVS_ACCESS_KEY_SECRET;
  delete baseProdEnv.PNVS_SIGN_NAME;
  delete baseProdEnv.PNVS_ENDPOINT;

  await check("生产环境短信配置 fail-fast（mock/缺省/缺凭据/未支持通道均拒绝启动）", () => {
    assert.ok(fs.existsSync(serverEntry), "缺少 dist/cloud/server.mjs，请先 npm run cloud:build");
    const cases: Array<{ name: string; env: NodeJS.ProcessEnv; expect: RegExp }> = [
      {
        name: "local-mock",
        env: { ...baseProdEnv, SMS_PROVIDER: "local-mock" },
        expect: /生产环境禁止/,
      },
      {
        name: "缺省 provider",
        env: { ...baseProdEnv, SMS_PROVIDER: "" },
        expect: /必须显式配置 SMS_PROVIDER/,
      },
      {
        name: "aliyun-pnvs 缺凭据",
        env: { ...baseProdEnv, SMS_PROVIDER: "aliyun-pnvs" },
        expect: /缺少短信配置/,
      },
      {
        name: "不支持的 aliyun-sms",
        env: { ...baseProdEnv, SMS_PROVIDER: "aliyun-sms" },
        expect: /不支持的短信通道/,
      },
    ];
    for (const c of cases) {
      const r = spawnSync(process.execPath, [serverEntry], {
        cwd: ROOT,
        env: c.env,
        encoding: "utf-8",
        timeout: 8000,
      });
      assert.notEqual(r.status, 0, `${c.name} 应拒绝启动`);
      const output = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
      assert.match(output, c.expect, `${c.name} 启动错误信息不符：${output.slice(0, 400)}`);
    }
  });

  // ---------- 2. 临时测试库 + 迁移 + 授权 ----------
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
    [TEST_DB]
  );
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  const migrate = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "prisma-cloud.cjs"), "migrate", "deploy"],
    {
      cwd: ROOT,
      env: { ...process.env, CLOUD_DATABASE_URL: TEST_ADMIN_URL, MIGRATE_DATABASE_URL: TEST_ADMIN_URL },
      encoding: "utf-8",
      timeout: 120000,
    }
  );
  if (migrate.status !== 0) {
    console.error(migrate.stdout, migrate.stderr);
    throw new Error("云端迁移执行失败");
  }

  const testAdmin = new Client({ connectionString: TEST_ADMIN_URL });
  await testAdmin.connect();
  await testAdmin.query(`GRANT CONNECT ON DATABASE "${TEST_DB}" TO ${APP_USER}`);
  await testAdmin.query(`GRANT USAGE ON SCHEMA public TO ${APP_USER}`);
  await testAdmin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_USER}`);
  await testAdmin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_USER}`);

  const mock = await startMockPnvs();
  const cloudPort = await getFreePort();
  const cloudBase = `http://127.0.0.1:${cloudPort}`;
  const serverLog = path.join(os.tmpdir(), `petera-cloud-pg-e2e-${Date.now()}.log`);
  const outFd = fs.openSync(serverLog, "w");
  let child: ChildProcess | null = null;
  let testDb: Client | null = null;

  try {
    child = spawn(process.execPath, [serverEntry], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(cloudPort),
        HOST: "127.0.0.1",
        SMS_PROVIDER: "aliyun-pnvs",
        ALLOW_SMS_MOCK: "false",
        PNVS_ACCESS_KEY_ID: PNVS_KEY_ID,
        PNVS_ACCESS_KEY_SECRET: PNVS_KEY_SECRET,
        PNVS_SIGN_NAME: PNVS_SIGN_NAME,
        PNVS_ENDPOINT: `http://127.0.0.1:${mock.port}/`,
        CLOUD_APP_DATABASE_URL: TEST_APP_URL,
        CLOUD_DATABASE_URL: TEST_ADMIN_URL,
        BETTER_AUTH_SECRET: AUTH_SECRET,
        BETTER_AUTH_URL: cloudBase,
        CLOUD_ALLOWED_ORIGINS: "http://localhost:3000",
        RECONCILE_ENABLED: "true",
        RECONCILE_INITIAL_DELAY_MS: "1500",
        RECONCILE_INTERVAL_MS: "2000",
      },
      stdio: ["ignore", outFd, outFd],
    });
    try {
      await waitForHealth(cloudBase, 20000);
    } catch (e) {
      const log = fs.readFileSync(serverLog, "utf-8");
      throw new Error(`${e instanceof Error ? e.message : e}\n--- server log ---\n${log.slice(-3000)}`);
    }

    await check("生产模式云端服务启动成功且健康检查通过", async () => {
      const res = await fetch(`${cloudBase}/api/health`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
    });

    // ---------- HTTP 客户端工具 ----------
    type HttpResult<T = unknown> = {
      status: number;
      result: T;
      error?: string;
      code?: string;
    };
    async function call<T = Record<string, unknown>>(
      channel: string,
      args: unknown = {},
      token = "",
      opts: { opId?: string } = {}
    ): Promise<HttpResult<T>> {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (opts.opId) headers["X-Op-Id"] = opts.opId;
      const res = await fetch(`${cloudBase}/api/app/${encodeURIComponent(channel)}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ args, opId: opts.opId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        result?: T;
        error?: string;
        code?: string;
      };
      return {
        status: res.status,
        result: (body.result ?? {}) as T,
        error: body.error,
        code: body.code,
      };
    }
    async function ok<T extends { ok?: boolean; error?: string }>(
      channel: string,
      args: unknown,
      token: string,
      label: string,
      opts: { opId?: string } = {}
    ): Promise<T> {
      const r = await call<T>(channel, args, token, opts);
      assert.equal(r.status, 200, `${label} HTTP ${r.status}: ${r.error ?? ""}`);
      assert.equal(r.result?.ok, true, `${label} 业务失败：${r.result?.error ?? JSON.stringify(r.result)}`);
      return r.result;
    }
    async function raw<T>(
      channel: string,
      args: unknown,
      token: string,
      label: string
    ): Promise<T> {
      const r = await call<T>(channel, args, token);
      assert.equal(r.status, 200, `${label} HTTP ${r.status}: ${r.error ?? ""}`);
      return r.result;
    }

    testDb = new Client({ connectionString: TEST_ADMIN_URL });
    await testDb.connect();

    // ---------- 3. 注册（真实 PNVS 发送/核验路径） ----------
    const phoneA = "13999001001";
    const phoneB = "13999001002";
    const phoneD = "13999001003";
    const phoneE = "13999001004";

    async function sendCode(phone: string, purpose = "REGISTER", extra: Record<string, unknown> = {}) {
      return call<{ ok?: boolean; error?: string; requestId?: string; devCode?: string }>(
        "cloud:sendSmsCode",
        { phone, purpose, ...extra }
      );
    }

    let tokenA = "";
    let tokenB = "";
    let userA: { id: string; storeId: string } = { id: "", storeId: "" };
    let userB: { id: string; storeId: string } = { id: "", storeId: "" };
    let storeA = "";
    let storeB = "";

    await check("PNVS 真实发送通道（本地 mock 验签）：REGISTER 验证码发送成功且不下发明文", async () => {
      const r = await sendCode(phoneA);
      assert.equal(r.status, 200, r.error);
      assert.equal(r.result.ok, true, r.result.error);
      assert.ok(r.result.requestId, "应返回 requestId");
      assert.equal(r.result.devCode, undefined, "生产通道不得返回 devCode");
      const last = mock.sent[mock.sent.length - 1];
      assert.equal(last?.Action, "SendSmsVerifyCode");
      assert.equal(last?.TemplateCode, "100001");
      assert.equal(last?.TemplateParam, JSON.stringify({ code: "##code##", min: "5" }));
    });

    await check("同手机号 60 秒内重复发送被拒绝（跨 purpose 全局冷却）", async () => {
      const r = await sendCode(phoneA);
      assert.equal(r.result.ok, false);
      assert.match(r.result.error ?? "", /频繁/);
    });

    await check("任意 purpose 被运行时枚举校验拒绝", async () => {
      const r = await call<{ ok?: boolean; error?: string }>("cloud:sendSmsCode", {
        phone: "13999001099",
        purpose: "EVIL_PURPOSE",
      });
      assert.equal(r.status, 200);
      assert.equal(r.result.ok, false);
      assert.match(r.result.error ?? "", /用途无效/);
    });

    async function register(phone: string, name: string, storeName: string, alreadySent = false) {
      if (!alreadySent) {
        const sent = await sendCode(phone);
        assert.equal(sent.result.ok, true, sent.result.error);
      }
      const r = await call<{
        ok: boolean;
        token?: string;
        user?: { id: string; storeId: string };
        error?: string;
      }>("cloud:register", {
        phone,
        code: CODE,
        password: "Pass1234",
        name,
        storeName,
        agreement: true,
      });
      assert.equal(r.status, 200, r.error);
      assert.equal(r.result.ok, true, r.result.error);
      assert.ok(r.result.token && r.result.user);
      return r.result as { ok: true; token: string; user: { id: string; storeId: string } };
    }

    await check("租户 A 注册成功（PNVS CheckSmsVerifyCode PASS 一次性消费）", async () => {
      const reg = await register(phoneA, "PG老板A", "PG模拟门店A", true);
      tokenA = reg.token;
      userA = reg.user;
      storeA = reg.user.storeId;
      assert.ok(tokenA && storeA);
    });

    await check("租户 B 注册成功", async () => {
      const reg = await register(phoneB, "PG老板B", "PG模拟门店B");
      tokenB = reg.token;
      userB = reg.user;
      storeB = reg.user.storeId;
      assert.notEqual(storeA, storeB);
    });

    // ---------- 4. 双租户同名/同号基础数据（P1-2） ----------
    let serviceA = "";
    let memberA = "";
    let memberB = "";
    let cageA = "";
    let staffAId = "";

    await check("P1-2 两租户可并行创建同名分类/品牌/供应商/笼位/同手机号会员/同条码商品/同日盘点单", async () => {
      for (const [label, token] of [
        ["A", tokenA],
        ["B", tokenB],
      ] as const) {
        const sc = await ok<{ ok: true; id: string }>(
          "service:createCategory",
          { name: "洗护" },
          token,
          `${label} 服务分类`
        );
        const svc = await ok<{ ok: true; id: string }>(
          "service:createService",
          {
            categoryId: sc.id,
            name: "基础洗护",
            standardPrice: 50,
            durationMin: 30,
            commissionType: "FIXED",
            commissionFixed: 10,
          },
          token,
          `${label} 服务`
        );
        if (label === "A") serviceA = svc.id;
        assert.ok(svc.id);

        const pc = await ok<{ ok: true; id: string }>(
          "inventory:createCategory",
          { name: "主粮" },
          token,
          `${label} 商品分类`
        );
        await ok("inventory:createBrand", { name: "通用品牌" }, token, `${label} 品牌`);
        await ok("inventory:createSupplier", { name: "通用供应商" }, token, `${label} 供应商`);
        await ok(
          "boarding:createCage",
          { code: "A01", size: "SMALL", dailyRateCents: 5000 },
          token,
          `${label} 笼位`
        );
        // 同手机号在两个租户各建会员
        const mem = await raw<{ memberId?: string; error?: string }>(
          "member:create",
          { name: "同名会员", phone: "13911112222" },
          token,
          `${label} 会员`
        );
        assert.ok(mem.memberId, `${label} 会员创建失败：${mem.error ?? JSON.stringify(mem)}`);
        if (label === "A") memberA = mem.memberId;
        else memberB = mem.memberId;

        // 同条码商品 + 同条码规格
        await ok(
          "inventory:createProduct",
          {
            categoryId: pc.id,
            name: "同条码商品",
            barcode: "690000000001",
            warningThreshold: 2,
            skus: [
              {
                name: "小包",
                barcode: "690000000002",
                costPrice: 5,
                retailPrice: 10,
                stock: 10,
              },
            ],
          },
          token,
          `${label} 商品`
        );
        // 同日盘点单：两租户都能生成 PD<当日>-001
        const st = await ok<{ ok: true; id: string }>(
          "inventory:createStocktake",
          { remark: "同日盘点" },
          token,
          `${label} 盘点单`
        );
        assert.ok(st.id);
      }
      // 同名分类在两个租户下都只有 1 条且互不可见
      const catA = await raw<Array<{ name: string }>>("service:categories", {}, tokenA, "A 服务分类列表");
      assert.ok(catA.some((c) => c.name === "洗护"));
      // 同日盘点单号相同（各自租户内序号 001）
      const rows = await testDb!.query<{ storeId: string; stocktakeNo: string }>(
        'SELECT "storeId", "stocktakeNo" FROM "Stocktake" ORDER BY "storeId"'
      );
      const dA = rows.rows.filter((r) => r.storeId === storeA);
      const dB = rows.rows.filter((r) => r.storeId === storeB);
      assert.equal(dA.length, 1);
      assert.equal(dB.length, 1);
      assert.equal(dA[0]?.stocktakeNo, dB[0]?.stocktakeNo, "两租户同日盘点单号应相同且互不冲突");
    });

    // ---------- 5. P1-1 七个嵌套写入流程 ----------
    await check("准备：租户 A 创建员工（供结算提成使用）", async () => {
      await ok(
        "settings:staffCreate",
        { name: "PG美容师", position: "美容师", hireDate: "2026-01-01", baseSalary: 3000, active: true },
        tokenA,
        "创建员工"
      );
      const staffList = await raw<Array<{ id: string; name: string }>>(
        "settings:staffList",
        {},
        tokenA,
        "员工列表"
      );
      const staff = staffList.find((s) => s.name === "PG美容师");
      assert.ok(staff, "应能查到新建员工");
      staffAId = staff.id;
    });

    let settledOrderId = "";
    let pendingOrderId = "";
    let refundOrderItemId = "";
    let appointmentOrderId = "";
    let boardingOrderId = "";
    let stocktakeAId = "";

    await check("P1-1① 挂单：Order + 嵌套 OrderItem 云端创建成功", async () => {
      const r = await ok<{ ok: true; data: { id: string; orderNo: string } }>(
        "pos:pendingCreate",
        {
          memberId: memberA,
          items: [
            {
              kind: "SERVICE",
              refId: serviceA,
              name: "基础洗护",
              unitPriceCents: 5000,
              quantity: 1,
              discount: 1,
            },
          ],
        },
        tokenA,
        "挂单"
      );
      pendingOrderId = r.data.id;
      assert.ok(pendingOrderId);
    });

    await check("P1-1② 结算：待结算单结算成功并生成订单明细", async () => {
      const r = await ok<{ ok: true; data: { orderId: string; orderNo: string } }>(
        "pos:settleOrder",
        {
          orderId: pendingOrderId,
          memberId: memberA,
          lines: [
            {
              kind: "SERVICE",
              refId: serviceA,
              name: "基础洗护",
              unitPriceCents: 5000,
              quantity: 1,
              discount: 1,
              staffId: staffAId || null,
            },
          ],
          payments: [{ method: "CASH", cents: 5000 }],
        },
        tokenA,
        "结算"
      );
      settledOrderId = r.data.orderId;
      assert.ok(settledOrderId);
      const detail = await raw<{ items: Array<{ id: string; kind: string }> }>(
        "order:detail",
        { orderId: settledOrderId },
        tokenA,
        "订单详情"
      );
      const svcItem = detail.items.find((i) => i.kind === "SERVICE");
      assert.ok(svcItem, "结算后应有服务明细");
      refundOrderItemId = svcItem.id;
    });

    await check("P1-1③ 退款：RefundRecord + 嵌套 RefundItem 创建成功", async () => {
      const r = await ok<{ ok: true; data: { refundCents: number } }>(
        "order:refund",
        {
          orderId: settledOrderId,
          items: [{ orderItemId: refundOrderItemId, quantity: 0, refundCents: 1000 }],
          reason: "PG 模拟生产退款",
        },
        tokenA,
        "退款"
      );
      assert.equal(r.data.refundCents, 1000);
    });

    await check("P1-1④ 预约签到：预约 → 签到生成订单 + 嵌套 OrderItem", async () => {
      const start = new Date(Date.now() + 2 * 86400000);
      start.setHours(10, 0, 0, 0);
      const end = new Date(start.getTime() + 30 * 60000);
      const appt = await ok<{ ok: true; id: string }>(
        "appointment:create",
        {
          kind: "SERVICE",
          memberId: memberA,
          serviceId: serviceA,
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          note: "PG 预约",
        },
        tokenA,
        "创建预约"
      );
      const ci = await ok<{ ok: true; orderId?: string }>(
        "appointment:checkIn",
        { appointmentId: appt.id },
        tokenA,
        "预约签到"
      );
      assert.ok(ci.orderId, "签到应生成待结算订单");
      appointmentOrderId = ci.orderId;
    });

    await check("P1-1⑤ 寄养离店：入住 → 离店生成订单 + 嵌套 OrderItem", async () => {
      const pet = await raw<{ petId?: string; error?: string }>(
        "member:createPet",
        { memberId: memberA, name: "小白" },
        tokenA,
        "创建宠物"
      );
      assert.ok(pet.petId, pet.error ?? "宠物创建失败");
      const cages = await raw<Array<{ id: string; code: string }>>(
        "boarding:cages",
        {},
        tokenA,
        "笼位列表"
      );
      const cage = cages.find((c) => c.code === "A01");
      assert.ok(cage, "应存在 A01 笼位");
      cageA = cage.id;
      const checkInAt = new Date(Date.now() - 3600000);
      const expected = new Date(Date.now() + 86400000);
      const ci = await ok<{ ok: true; boardingId: string }>(
        "boarding:checkIn",
        {
          memberId: memberA,
          petId: pet.petId,
          cageId: cageA,
          checkInAt: checkInAt.toISOString(),
          expectedCheckOutAt: expected.toISOString(),
          dailyRateCents: 5000,
          depositCents: 5000,
        },
        tokenA,
        "寄养入住"
      );
      const co = await ok<{ ok: true; data: { orderId: string } }>(
        "boarding:registerCheckOut",
        {
          boardingId: ci.boardingId,
          actualCheckOutAt: new Date().toISOString(),
          discountCents: 0,
          extraFeeCents: 0,
        },
        tokenA,
        "寄养离店"
      );
      assert.ok(co.data.orderId);
      boardingOrderId = co.data.orderId;
    });

    await check("P1-1⑥ 创建套餐：PackageType + 嵌套 PackageItem 创建成功", async () => {
      const r = await ok<{ ok: true; id: string }>(
        "package:create",
        {
          kind: "COUNT",
          name: "洗护 10 次卡",
          price: 300,
          validMonths: 12,
          items: [{ kind: "SERVICE", refId: serviceA, quantity: 10 }],
        },
        tokenA,
        "创建套餐"
      );
      assert.ok(r.id);
    });

    await check("P1-1⑦ 提成结算：已结算服务订单 → CommissionPeriod + 嵌套明细", async () => {
      const period = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
      const r = await ok<{ ok: true; id: string }>(
        "commission:generatePeriod",
        { staffId: staffAId, period, note: "PG 提成" },
        tokenA,
        "生成提成结算单"
      );
      assert.ok(r.id);
    });

    await check("P1-1⑧ 创建盘点单：Stocktake + 嵌套 StocktakeItem（含规格行）创建成功", async () => {
      const r = await ok<{ ok: true; id: string }>(
        "inventory:createStocktake",
        { remark: "PG 盘点" },
        tokenA,
        "创建盘点单"
      );
      stocktakeAId = r.id;
      const detail = await raw<{ items: Array<{ productName: string; skuName?: string | null }> }>(
        "inventory:stocktakeDetail",
        { stocktakeId: stocktakeAId },
        tokenA,
        "盘点单详情"
      );
      assert.ok(detail.items.length > 0, "盘点单应含明细行");
      assert.ok(detail.items.some((i) => i.skuName), "多规格商品应按规格建行");
    });

    await check("P1-1 SQL 复核：子表 storeId 全部与父表一致且无 local-store 泄漏", async () => {
      const pairs: Array<[string, string]> = [
        ["OrderItem", 'SELECT COUNT(*)::int AS c FROM "OrderItem" i JOIN "Order" p ON p.id = i."orderId" WHERE i."storeId" <> p."storeId"'],
        ["RefundItem", 'SELECT COUNT(*)::int AS c FROM "RefundItem" i JOIN "RefundRecord" p ON p.id = i."refundId" WHERE i."storeId" <> p."storeId"'],
        ["CommissionPeriodItem", 'SELECT COUNT(*)::int AS c FROM "CommissionPeriodItem" i JOIN "CommissionPeriod" p ON p.id = i."periodId" WHERE i."storeId" <> p."storeId"'],
        ["PackageItem", 'SELECT COUNT(*)::int AS c FROM "PackageItem" i JOIN "PackageType" p ON p.id = i."packageTypeId" WHERE i."storeId" <> p."storeId"'],
        ["StocktakeItem", 'SELECT COUNT(*)::int AS c FROM "StocktakeItem" i JOIN "Stocktake" p ON p.id = i."stocktakeId" WHERE i."storeId" <> p."storeId"'],
        ["AppointmentOrder", 'SELECT COUNT(*)::int AS c FROM "Appointment" a JOIN "Order" o ON o.id = a."orderId" WHERE o."storeId" <> a."storeId"'],
        ["BoardingOrder", 'SELECT COUNT(*)::int AS c FROM "Boarding" b JOIN "Order" o ON o.id = b."orderId" WHERE o."storeId" <> b."storeId"'],
      ];
      const counts: Record<string, number> = {};
      for (const [name, sql] of pairs) {
        const { rows } = await testDb!.query<{ c: number }>(sql);
        counts[name] = rows[0]?.c ?? -1;
        assert.equal(rows[0]?.c, 0, `${name} 存在父子 storeId 不一致`);
      }
      const totals = await testDb!.query<{
        orderitem: number;
        refunditem: number;
        commissionitem: number;
        packageitem: number;
        stocktakeitem: number;
      }>(
        `SELECT
          (SELECT COUNT(*)::int FROM "OrderItem") AS orderitem,
          (SELECT COUNT(*)::int FROM "RefundItem") AS refunditem,
          (SELECT COUNT(*)::int FROM "CommissionPeriodItem") AS commissionitem,
          (SELECT COUNT(*)::int FROM "PackageItem") AS packageitem,
          (SELECT COUNT(*)::int FROM "StocktakeItem") AS stocktakeitem`
      );
      const t = totals.rows[0]!;
      assert.ok(t.orderitem > 0, "OrderItem 应有数据");
      assert.ok(t.refunditem > 0, "RefundItem 应有数据");
      assert.ok(t.commissionitem > 0, "CommissionPeriodItem 应有数据");
      assert.ok(t.packageitem > 0, "PackageItem 应有数据");
      assert.ok(t.stocktakeitem > 0, "StocktakeItem 应有数据");
    });

    // ---------- 6. 邀请、撤销、专用发码通道 ----------
    const inviteCtx = { id: "", inviteKey: "" };
    await check("P2-8 邀请列表、撤销、重新邀请（同手机号可再次创建）", async () => {
      const created = await ok<{ ok: true; inviteKey: string }>(
        "owner:invite",
        { phone: phoneD, name: "受邀老板D" },
        tokenA,
        "创建邀请"
      );
      inviteCtx.inviteKey = created.inviteKey;
      const preview = await raw<{ ok: boolean; status?: string; userExists?: boolean }>(
        "invitation:preview",
        { inviteKey: created.inviteKey },
        "",
        "邀请预览"
      );
      assert.equal(preview.ok, true);
      assert.equal(preview.status, "VALID");
      const list1 = await raw<Array<{ id: string; inviteKey: string; phoneMasked: string }>>(
        "owner:listInvitations",
        {},
        tokenA,
        "邀请列表"
      );
      const item = list1.find((i) => i.inviteKey === created.inviteKey);
      assert.ok(item, "列表应包含新建邀请");
      inviteCtx.id = item.id;
      // 重复邀请仍被拒
      const dup = await call<{ ok: boolean; error?: string }>(
        "owner:invite",
        { phone: phoneD, name: "受邀老板D" },
        tokenA
      );
      assert.equal(dup.result.ok, false);
      assert.match(dup.result.error ?? "", /已有有效邀请/);
      // 撤销
      await ok("owner:revokeInvitation", { id: item.id }, tokenA, "撤销邀请");
      const preview2 = await raw<{ ok: boolean; status?: string }>(
        "invitation:preview",
        { inviteKey: created.inviteKey },
        "",
        "撤销后预览"
      );
      assert.equal(preview2.status, "REVOKED");
      const list2 = await raw<Array<{ inviteKey: string }>>(
        "owner:listInvitations",
        {},
        tokenA,
        "撤销后列表"
      );
      assert.ok(!list2.some((i) => i.inviteKey === created.inviteKey));
      // 撤销后可重新邀请同手机号
      const again = await ok<{ ok: true; inviteKey: string }>(
        "owner:invite",
        { phone: phoneD, name: "受邀老板D" },
        tokenA,
        "重新创建邀请"
      );
      inviteCtx.inviteKey = again.inviteKey;
    });

    let tokenD = "";
    let userD = { id: "", storeId: "" };
    await check("P1-3 邀请激活：invitation:sendCode → invitation:accept 全流程成功", async () => {
      const sent = await ok<{ ok: true }>(
        "invitation:sendCode",
        { inviteKey: inviteCtx.inviteKey, phone: phoneD },
        "",
        "邀请发码"
      );
      assert.equal(sent.ok, true);
      const accepted = await call<{
        ok: boolean;
        token?: string;
        user?: { id: string; storeId: string };
        error?: string;
      }>(
        "invitation:accept",
        {
          inviteKey: inviteCtx.inviteKey,
          phone: phoneD,
          code: CODE,
          name: "受邀老板D",
          password: "Pass1234",
        },
        ""
      );
      assert.equal(accepted.status, 200, accepted.error);
      assert.equal(accepted.result.ok, true, accepted.result.error);
      assert.equal(accepted.result.user?.storeId, storeA);
      tokenD = accepted.result.token!;
      userD = accepted.result.user!;
    });

    await check("P1-3 通用短信通道携带 inviteKey 也会解析为邀请主键（cloud:sendSmsCode INVITE_ACCEPT）", async () => {
      const inv = await ok<{ ok: true; inviteKey: string }>(
        "owner:invite",
        { phone: phoneE, name: "受邀老板E" },
        tokenA,
        "创建邀请E"
      );
      const sent = await ok<{ ok: true }>(
        "cloud:sendSmsCode",
        { phone: phoneE, purpose: "INVITE_ACCEPT", invitationId: inv.inviteKey },
        "",
        "邀请E发码"
      );
      assert.equal(sent.ok, true);
      const accepted = await call<{ ok: boolean; token?: string; user?: { storeId: string }; error?: string }>(
        "invitation:accept",
        { inviteKey: inv.inviteKey, phone: phoneE, code: CODE, name: "受邀老板E", password: "Pass1234" },
        ""
      );
      assert.equal(accepted.result.ok, true, accepted.result.error);
      assert.equal(accepted.result.user?.storeId, storeA);
    });

    // ---------- 6b. WP4 改价信任边界（云端口径）：OWNER 改价放行并写审计，非 OWNER 拒绝 ----------
    await check("WP4 云端改价：OWNER 提交 finalPriceCents 上浮改价放行并写 PRICE_OVERRIDE 审计", async () => {
      const r = await ok<{ ok: true; data: { orderId: string; totalCents: number } }>(
        "pos:settleOrder",
        {
          memberId: memberA,
          lines: [
            {
              kind: "SERVICE",
              refId: serviceA,
              name: "基础洗护",
              unitPriceCents: 5000,
              quantity: 1,
              discount: 1,
              finalPriceCents: 888800, // 上浮改价 8888 元（贵宾单）
            },
          ],
          payments: [{ method: "CASH", cents: 888800 }],
        },
        tokenA,
        "OWNER 上浮改价结算"
      );
      assert.equal(r.data.totalCents, 888800, "改价后应付应为改后价");
      const deadline = Date.now() + 5000;
      let found = 0;
      while (Date.now() < deadline && found === 0) {
        const { rows } = await testDb!.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM "AuditLog"
           WHERE "storeId" = $1 AND action = 'PRICE_OVERRIDE'
             AND "actorUserId" = $2 AND detail::text LIKE '%888800%'`,
          [storeA, userA.id]
        );
        found = rows[0]?.c ?? 0;
        if (found === 0) await new Promise((r2) => setTimeout(r2, 300));
      }
      assert.equal(found, 1, "OWNER 改价应写 PRICE_OVERRIDE 审计（含改后价）");
    });

    await check("WP4 云端改价：非 OWNER 拒绝路径由 gate 函数回归覆盖（账号模型当前全为 OWNER，降级即掉会话）", async () => {
      // 当前产品形态：StoreMember 全部 role=OWNER（activeStores 按 OWNER 过滤），
      // 降级角色会直接导致会话 401，无法在 HTTP 层构造非 OWNER 会话。
      // 拒绝语义（assertCanOverridePrices）在本机 price-anchor.e2e 的 gate 级用例覆盖。
      const roles = await testDb!.query<{ role: string }>(
        `SELECT DISTINCT role FROM "StoreMember" WHERE "storeId" = $1`,
        [storeA]
      );
      assert.ok(roles.rows.every((r) => r.role === "OWNER"), "当前账号模型应全为 OWNER");
    });

    // ---------- 7. 绑定复核 + 移除自己保护 ----------
    await check("P2-7 绑定联网复核：有效成员 ok / 停用账号或移除成员失败", async () => {
      const good = await raw<{ ok: boolean }>(
        "cloud:verifyBinding",
        { userId: userA.id, storeId: storeA },
        "",
        "绑定复核-有效"
      );
      assert.equal(good.ok, true);
      const bad = await raw<{ ok: boolean; error?: string }>(
        "cloud:verifyBinding",
        { userId: "not-exist-user", storeId: storeA },
        "",
        "绑定复核-无效"
      );
      assert.equal(bad.ok, false);
      const dGood = await raw<{ ok: boolean }>(
        "cloud:verifyBinding",
        { userId: userD.id, storeId: storeA },
        "",
        "绑定复核-D"
      );
      assert.equal(dGood.ok, true);
    });

    await check("P3-15 移除成员：禁止移除当前登录本人；移除后其绑定复核失败", async () => {
      const self = await call<{ ok: boolean; error?: string }>(
        "owner:remove",
        { userId: userA.id },
        tokenA
      );
      assert.equal(self.result.ok, false);
      assert.match(self.result.error ?? "", /不能移除当前登录的老板本人/);
      // 移除 D（此时店内有 A、D、E 三名老板）
      await ok("owner:remove", { userId: userD.id }, tokenA, "移除 D");
      const dAfter = await raw<{ ok: boolean; error?: string }>(
        "cloud:verifyBinding",
        { userId: userD.id, storeId: storeA },
        "",
        "绑定复核-移除D后"
      );
      assert.equal(dAfter.ok, false);
      // D 的会话应被吊销
      const dCall = await call("member:list", {}, tokenD);
      assert.equal(dCall.status, 401);
    });

    // ---------- 8. 幂等 + 跨租户隔离 ----------
    let memberBId = "";
    await check("P1-5 云端 HTTP 幂等：同 opId 重复充值仅入账一次", async () => {
      // memberB 来自租户 B 的同手机号会员；上面循环中最后赋值给 memberB 的是 B 的会员
      memberBId = memberB;
      assert.ok(memberBId);
      const args = { memberId: memberBId, amountCents: 10000, remark: "PG幂等充值" };
      const r1 = await ok<{ ok: true }>("member:addBalance", args, tokenB, "充值1", {
        opId: "pg-idem-recharge-1",
      });
      const r2 = await ok<{ ok: true }>("member:addBalance", args, tokenB, "充值2（重试）", {
        opId: "pg-idem-recharge-1",
      });
      assert.equal(r1.ok, r2.ok);
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "BalanceLog" WHERE "memberId" = $1 AND type = $2',
        [memberBId, "RECHARGE"]
      );
      assert.equal(rows[0]?.c, 1, "重复 opId 只允许一条充值流水");
    });

    // ---------- 8b. 幂等全信道回归（WP2）：重放返回首次结果 + 失败释放占位 + 跨租户不冲突 ----------
    await check("幂等·结算：pos:settleOrder 同 opId 重放仅入账一次且返回首次结果", async () => {
      const pend = await ok<{ ok: true; data: { id: string } }>(
        "pos:pendingCreate",
        {
          memberId: memberA,
          items: [{ kind: "SERVICE", refId: serviceA, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1 }],
        },
        tokenA,
        "幂等-挂单"
      );
      const settleArgs = {
        orderId: pend.data.id,
        memberId: memberA,
        lines: [
          { kind: "SERVICE", refId: serviceA, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1, staffId: staffAId || null },
        ],
        payments: [{ method: "CASH", cents: 5000 }],
      };
      const r1 = await ok<{ ok: true; data: { orderId: string } }>(
        "pos:settleOrder", settleArgs, tokenA, "幂等-结算1", { opId: "pg-idem-settle-1" }
      );
      const r2 = await ok<{ ok: true; data: { orderId: string } }>(
        "pos:settleOrder", settleArgs, tokenA, "幂等-结算2（重放）", { opId: "pg-idem-settle-1" }
      );
      assert.equal(r2.data.orderId, r1.data.orderId, "重放应返回首次结算的订单");
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "Order" WHERE id = $1 AND status = $2',
        [r1.data.orderId, "PAID"]
      );
      assert.equal(rows[0]?.c, 1, "重放后订单仍只有一条且已支付");
    });

    await check("幂等·退款：order:refund 同 opId 重放仅产生一条退款记录", async () => {
      const pend = await ok<{ ok: true; data: { id: string } }>(
        "pos:pendingCreate",
        {
          memberId: memberA,
          items: [{ kind: "SERVICE", refId: serviceA, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1 }],
        },
        tokenA,
        "幂等-退款挂单"
      );
      const settled = await ok<{ ok: true; data: { orderId: string } }>(
        "pos:settleOrder",
        {
          orderId: pend.data.id,
          memberId: memberA,
          lines: [{ kind: "SERVICE", refId: serviceA, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1 }],
          payments: [{ method: "CASH", cents: 5000 }],
        },
        tokenA,
        "幂等-退款结算"
      );
      const detail = await raw<{ items: Array<{ id: string; kind: string }> }>(
        "order:detail", { orderId: settled.data.orderId }, tokenA, "幂等-退款详情"
      );
      const svcItem = detail.items.find((i) => i.kind === "SERVICE");
      assert.ok(svcItem);
      const refundArgs = {
        orderId: settled.data.orderId,
        items: [{ orderItemId: svcItem.id, quantity: 0, refundCents: 2000 }],
        reason: "幂等回归退款",
      };
      const r1 = await ok<{ ok: true; data: { refundCents: number } }>(
        "order:refund", refundArgs, tokenA, "幂等-退款1", { opId: "pg-idem-refund-1" }
      );
      const r2 = await ok<{ ok: true; data: { refundCents: number } }>(
        "order:refund", refundArgs, tokenA, "幂等-退款2（重放）", { opId: "pg-idem-refund-1" }
      );
      assert.equal(r2.data.refundCents, r1.data.refundCents, "重放应返回首次退款结果");
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "RefundRecord" WHERE "orderId" = $1',
        [settled.data.orderId]
      );
      assert.equal(rows[0]?.c, 1, "重放后退款记录仍只有一条");
    });

    await check("幂等·寄养离店：boarding:registerCheckOut 同 opId 重放返回同一订单", async () => {
      const pet = await raw<{ petId?: string; error?: string }>(
        "member:createPet", { memberId: memberA, name: "幂等小白" }, tokenA, "幂等-宠物"
      );
      assert.ok(pet.petId, pet.error ?? "宠物创建失败");
      const ci = await ok<{ ok: true; boardingId: string }>(
        "boarding:checkIn",
        {
          memberId: memberA,
          petId: pet.petId,
          cageId: cageA,
          checkInAt: new Date(Date.now() - 3600000).toISOString(),
          expectedCheckOutAt: new Date(Date.now() + 86400000).toISOString(),
          dailyRateCents: 5000,
          depositCents: 5000,
        },
        tokenA,
        "幂等-入住"
      );
      const coArgs = {
        boardingId: ci.boardingId,
        actualCheckOutAt: new Date().toISOString(),
        discountCents: 0,
        extraFeeCents: 0,
      };
      const r1 = await ok<{ ok: true; data: { orderId: string } }>(
        "boarding:registerCheckOut", coArgs, tokenA, "幂等-离店1", { opId: "pg-idem-co-1" }
      );
      const r2 = await ok<{ ok: true; data: { orderId: string } }>(
        "boarding:registerCheckOut", coArgs, tokenA, "幂等-离店2（重放）", { opId: "pg-idem-co-1" }
      );
      assert.equal(r2.data.orderId, r1.data.orderId, "重放应返回首次离店的订单");
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "Boarding" WHERE id = $1',
        [ci.boardingId]
      );
      assert.equal(rows[0]?.c, 1);
    });

    await check("幂等·提成锁定/支付：confirmPeriod + markPaid 同 opId 重放", async () => {
      const period = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
      const gen = await ok<{ ok: true; id: string }>(
        "commission:generatePeriod", { staffId: staffAId, period }, tokenA, "幂等-生成（复用）"
      );
      const c1 = await ok<{ ok: true }>(
        "commission:confirmPeriod", { id: gen.id }, tokenA, "幂等-锁定1", { opId: "pg-idem-confirm-1" }
      );
      const c2 = await ok<{ ok: true }>(
        "commission:confirmPeriod", { id: gen.id }, tokenA, "幂等-锁定2（重放）", { opId: "pg-idem-confirm-1" }
      );
      assert.equal(c2.ok, c1.ok, "重放应返回首次锁定结果而非再次执行");
      const p1 = await ok<{ ok: true }>(
        "commission:markPaid", { id: gen.id }, tokenA, "幂等-支付1", { opId: "pg-idem-paid-1" }
      );
      const p2 = await ok<{ ok: true }>(
        "commission:markPaid", { id: gen.id }, tokenA, "幂等-支付2（重放）", { opId: "pg-idem-paid-1" }
      );
      assert.equal(p2.ok, p1.ok);
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "CommissionPeriod" WHERE id = $1 AND status = $2',
        [gen.id, "PAID"]
      );
      assert.equal(rows[0]?.c, 1, "结算单应恰为一条且已支付");
    });

    await check("幂等·盘点确认：inventory:confirmStocktake 同 opId 重放库存只应用一次", async () => {
      const st = await ok<{ ok: true; id: string }>(
        "inventory:createStocktake", { remark: "幂等盘点" }, tokenA, "幂等-建盘点单"
      );
      // 制造非零盘盈（快照后改明细实盘数），否则「首次确认实际应用差异」断言无意义
      const bumped = await testDb!.query<{ c: number }>(
        'WITH rows AS (UPDATE "StocktakeItem" SET "actualQty" = "actualQty" + 3 WHERE "stocktakeId" = $1 AND "skuId" IS NOT NULL RETURNING 1) SELECT COUNT(*)::int AS c FROM rows',
        [st.id]
      );
      assert.ok((bumped.rows[0]?.c ?? 0) > 0, "盘点单应有规格维度明细行可制造盘盈");
      const sumSql = 'SELECT COALESCE(SUM(stock), 0)::bigint AS s FROM "ProductSku" WHERE "storeId" = $1';
      const before = await testDb!.query<{ s: string }>(sumSql, [storeA]);
      const r1 = await ok<{ ok: true }>(
        "inventory:confirmStocktake", { stocktakeId: st.id }, tokenA, "幂等-盘点确认1", { opId: "pg-idem-stocktake-1" }
      );
      const mid = await testDb!.query<{ s: string }>(sumSql, [storeA]);
      const r2 = await ok<{ ok: true }>(
        "inventory:confirmStocktake", { stocktakeId: st.id }, tokenA, "幂等-盘点确认2（重放）", { opId: "pg-idem-stocktake-1" }
      );
      const after = await testDb!.query<{ s: string }>(sumSql, [storeA]);
      assert.equal(r2.ok, r1.ok);
      assert.equal(
        Number(mid.rows[0]?.s), Number(after.rows[0]?.s),
        "重放不得再次应用库存差异"
      );
      assert.notEqual(
        Number(before.rows[0]?.s), Number(mid.rows[0]?.s),
        "首次确认应实际应用库存差异（差异为 0 的种子数据会使本断言失去意义）"
      );
    });

    await check("幂等·取消挂单：order:cancelPending 同 opId 重放返回首次结果", async () => {
      const pend = await ok<{ ok: true; data: { id: string } }>(
        "pos:pendingCreate",
        {
          memberId: memberA,
          items: [{ kind: "SERVICE", refId: serviceA, name: "基础洗护", unitPriceCents: 5000, quantity: 1, discount: 1 }],
        },
        tokenA,
        "幂等-取消挂单"
      );
      const args = { orderId: pend.data.id };
      const r1 = await ok<{ ok: true }>(
        "order:cancelPending", args, tokenA, "幂等-取消1", { opId: "pg-idem-cancel-1" }
      );
      const r2 = await ok<{ ok: true }>(
        "order:cancelPending", args, tokenA, "幂等-取消2（重放）", { opId: "pg-idem-cancel-1" }
      );
      assert.equal(r2.ok, r1.ok, "重放应返回首次取消结果（再次执行会因已取消报错）");
      const { rows } = await testDb!.query<{ c: number }>(
        'SELECT COUNT(*)::int AS c FROM "Order" WHERE id = $1 AND status = $2',
        [pend.data.id, "CANCELLED"]
      );
      assert.equal(rows[0]?.c, 1);
    });

    await check("幂等·退卡：member:refundCard 同 opId 重放仅清户一次", async () => {
      const mem = await raw<{ memberId: string; error?: string }>(
        "member:create", { name: "幂等退卡员", phone: "13900001111" }, tokenA, "幂等-建会员"
      );
      assert.ok(mem.memberId, mem.error ?? "会员创建失败");
      await ok<{ ok: true }>(
        "member:addBalance",
        { memberId: mem.memberId, amountCents: 10000, remark: "退卡前充值" },
        tokenA,
        "幂等-退卡充值"
      );
      const args = { memberId: mem.memberId, refundMethod: "CASH" };
      const r1 = await ok<{ ok: true }>(
        "member:refundCard", args, tokenA, "幂等-退卡1", { opId: "pg-idem-refundcard-1" }
      );
      const r2 = await ok<{ ok: true }>(
        "member:refundCard", args, tokenA, "幂等-退卡2（重放）", { opId: "pg-idem-refundcard-1" }
      );
      assert.equal(r2.ok, r1.ok, "重放应返回首次退卡结果（再次执行会因余额不足报错）");
      const { rows } = await testDb!.query<{ logs: number }>(
        'SELECT COUNT(*)::int AS logs FROM "CardRefundLog" WHERE "memberId" = $1',
        [mem.memberId]
      );
      assert.equal(rows[0]?.logs, 1, "重放后退卡记录仍只有一条");
      const bal = await testDb!.query<{ b: string }>(
        'SELECT COALESCE(MAX(balance), 0)::text AS b FROM "Member" WHERE id = $1',
        [mem.memberId]
      );
      assert.equal(Number(bal.rows[0]?.b), 0, "退卡后余额应为 0");
    });

    await check("幂等·失败语义：业务失败被缓存（同 opId 返回首次失败）；换新 opId 重试成功", async () => {
      // 真实语义：handler 把业务失败统一转成 {ok:false} 返回 → 包装器将其缓存为首次结果。
      // 与客户端配套：客户端收到 {ok:false} 即释放 opId，下次重试生成新 opId（重新执行）；
      // 仅传输层抛错才保留 opId，而传输层抛错时服务端 fn 异常会删除占位（本机端 idempotency.e2e 已覆盖）。
      const st = await ok<{ ok: true; id: string }>(
        "inventory:createStocktake", { remark: "失败语义盘点" }, tokenA, "失败语义-建单"
      );
      const bad = await call<{ ok: boolean; error?: string }>(
        "inventory:confirmStocktake",
        { stocktakeId: "non-exist-stocktake" },
        tokenA,
        { opId: "pg-idem-fail-2" }
      );
      assert.equal(bad.result.ok, false, "不存在的盘点单应确认失败");
      const cached = await call<{ ok: boolean; error?: string }>(
        "inventory:confirmStocktake",
        { stocktakeId: "non-exist-stocktake" },
        tokenA,
        { opId: "pg-idem-fail-2" }
      );
      assert.equal(cached.result.ok, false, "同 opId 重放应返回缓存的首次失败结果");
      assert.equal(cached.result.error, bad.result.error, "缓存失败结果应与首次一致");
      const good = await ok<{ ok: true }>(
        "inventory:confirmStocktake", { stocktakeId: st.id }, tokenA, "失败语义-换新 opId 重试", { opId: "pg-idem-fail-3" }
      );
      assert.equal(good.ok, true, "客户端换新 opId 后重试应执行成功");
    });

    await check("幂等·跨租户：相同 opId 在 A/B 两店互不冲突各自入账", async () => {
      assert.ok(memberBId, "前置用例应已取得 B 店会员");
      await ok<{ ok: true }>(
        "member:addBalance",
        { memberId: memberA, amountCents: 700, remark: "跨租户幂等A" },
        tokenA, "幂等-跨租户A", { opId: "pg-idem-cross-1" }
      );
      await ok<{ ok: true }>(
        "member:addBalance",
        { memberId: memberBId, amountCents: 700, remark: "跨租户幂等B" },
        tokenB, "幂等-跨租户B", { opId: "pg-idem-cross-1" }
      );
      const { rows } = await testDb!.query<{ a: number; b: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM "BalanceLog" WHERE "memberId" = $1 AND remark = '跨租户幂等A') AS a,
           (SELECT COUNT(*)::int FROM "BalanceLog" WHERE "memberId" = $2 AND remark = '跨租户幂等B') AS b`,
        [memberA, memberBId]
      );
      assert.equal(rows[0]?.a, 1, "A 店应恰好入账一次");
      assert.equal(rows[0]?.b, 1, "B 店应恰好入账一次（同 opId 跨租户不互相吞并）");
    });

    await check("跨租户隔离：B 不能读取 A 的订单详情（含预约/寄养生成的订单）", async () => {
      for (const orderId of [settledOrderId, appointmentOrderId, boardingOrderId]) {
        const r = await call<unknown>("order:detail", { orderId }, tokenB);
        assert.equal(r.status, 400, `越权读取订单 ${orderId} 应失败`);
        assert.match(r.error ?? "", /订单不存在/);
      }
    });

    // ---------- 9. 日终对账调度（真实 PG 事务 + RLS） ----------
    await check("P2-13 cloud-server 定时对账在真实 PG（petera_app + RLS）执行成功并写入资损告警", async () => {
      // 制造储值余额回溯差异：直接篡改会员余额（superuser 绕过 RLS）
      await testAdmin.query('UPDATE "Member" SET balance = balance + 999 WHERE id = $1', [memberBId]);
      const deadline = Date.now() + 20000;
      let found = 0;
      while (Date.now() < deadline) {
        const { rows } = await testDb!.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM "AuditLog"
           WHERE "storeId" = $1 AND action = 'LOSS_ALERT'
             AND detail::text LIKE '%储值余额回溯%'`,
          [storeB]
        );
        found = rows[0]?.c ?? 0;
        if (found > 0) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      const log = fs.readFileSync(serverLog, "utf-8");
      assert.ok(!/\[reconcile\].*对账失败/.test(log), `对账调度报错：${log.slice(-1500)}`);
      assert.ok(found > 0, "定时对账应写入储值差异 LOSS_ALERT 审计");
    });

    // ---------- 10. 忘记密码专用通道 ----------
    await check("P2-9 忘记密码：未注册/停用账号被拒；重置成功吊销全部会话；停用账号不可重置", async () => {
      const unknown = await call<{ ok: boolean; error?: string }>(
        "cloud:requestPasswordReset",
        { account: "13999009999" }
      );
      assert.equal(unknown.result.ok, false);
      assert.match(unknown.result.error ?? "", /未注册/);

      await testDb!.query('UPDATE "SmsCode" SET "createdAt" = "createdAt" - interval \'5 minutes\' WHERE phone = $1', [phoneA]);
      const sent = await ok<{ ok: true }>(
        "cloud:requestPasswordReset",
        { account: phoneA },
        "",
        "找回密码发码"
      );
      assert.equal(sent.ok, true);
      // 错误验证码走 PNVS CheckSmsVerifyCode FAIL 分支，不消费
      const wrong = await call<{ ok: boolean; error?: string }>("cloud:resetPassword", {
        account: phoneA,
        code: "000000",
        newPassword: "NewPass123",
        confirmPassword: "NewPass123",
      });
      assert.equal(wrong.result.ok, false);
      assert.match(wrong.result.error ?? "", /验证码不正确/);
      const reset = await ok<{ ok: true }>(
        "cloud:resetPassword",
        {
          account: phoneA,
          code: CODE,
          newPassword: "NewPass123",
          confirmPassword: "NewPass123",
        },
        "",
        "重置密码"
      );
      assert.equal(reset.ok, true);
      // 旧会话立即失效
      const old = await call("member:list", {}, tokenA);
      assert.equal(old.status, 401, "重置密码后旧会话应失效");

      // 停用账号：发码与重置均被拒
      await testAdmin.query('UPDATE "User" SET active = false WHERE id = $1', [userB.id]);
      try {
        const reqDisabled = await call<{ ok: boolean; error?: string }>(
          "cloud:requestPasswordReset",
          { account: phoneB }
        );
        assert.equal(reqDisabled.result.ok, false);
        assert.match(reqDisabled.result.error ?? "", /停用/);
        const resetDisabled = await call<{ ok: boolean; error?: string }>("cloud:resetPassword", {
          account: phoneB,
          code: CODE,
          newPassword: "NewPass456",
          confirmPassword: "NewPass456",
        });
        assert.equal(resetDisabled.result.ok, false);
        assert.match(resetDisabled.result.error ?? "", /停用/);
      } finally {
        await testAdmin.query('UPDATE "User" SET active = true WHERE id = $1', [userB.id]);
      }
    });

    // ---------- 11. 短信 IP 频控 ----------
    await check("P2-10 短信 IP 频控：同一来源 IP 超过 20 次/小时后被拒（载荷伪造 ip 无效）", async () => {
      let successes = 0;
      let limited = false;
      for (let i = 0; i < 30; i += 1) {
        const phone = `1398800${String(i).padStart(4, "0")}`;
        const r = await call<{ ok?: boolean; error?: string }>("cloud:sendSmsCode", {
          phone,
          purpose: "REGISTER",
          ip: `203.0.113.${i + 10}`, // 伪造载荷 IP，应被忽略
        });
        assert.equal(r.status, 200, r.error);
        if (r.result.ok) {
          successes += 1;
        } else if (/请求过于频繁/.test(r.result.error ?? "")) {
          limited = true;
          break;
        } else {
          throw new Error(`非预期错误：${r.result.error}`);
        }
      }
      assert.ok(successes > 0, "频控额度内应允许发送");
      assert.ok(limited, "超过 IP 频控上限应返回请求过于频繁");
    });

    // ---------- 12. 服务日志无异常 ----------
    await check("云端服务日志无 reconcile/未预期异常", () => {
      const log = fs.readFileSync(serverLog, "utf-8");
      assert.ok(!/\[reconcile\].*对账失败/.test(log), "reconcile 调度失败");
      assert.ok(!/缺少 PG RLS 事务绑定/.test(log), "存在未绑定 PG RLS 事务的业务查询");
      assert.ok(!/UnhandledPromiseRejection|TypeError:|PrismaClientKnownRequestError/.test(log), "服务日志存在未处理异常");
    });
  } finally {
    if (child) {
      child.kill();
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          try {
            child?.kill("SIGKILL");
          } catch {
            // ignore
          }
          resolve();
        }, 3000);
        child!.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    try {
      fs.closeSync(outFd);
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => mock.server.close(() => resolve()));
    if (testDb) await testDb.end().catch(() => {});
    await testAdmin.end().catch(() => {});
    try {
      await admin.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
        [TEST_DB]
      );
      await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    } catch (e) {
      console.error(`清理临时库失败（可手动 DROP DATABASE ${TEST_DB}）：${e instanceof Error ? e.message : e}`);
    }
    await admin.end().catch(() => {});
  }

  console.log(`\n真实 PostgreSQL 云端回归：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
