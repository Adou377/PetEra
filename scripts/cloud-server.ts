// 云端 HTTP API 服务入口：复用 electron/backend 的同一套业务 handler 与信道注册表。
// 运行形态固定为打包产物 dist/cloud/server.mjs（esbuild-cloud-server.cjs 通过 alias
// 锁定 PostgreSQL Client + 严格租户上下文）；在 tsx 直跑会解析到桌面端 SQLite 别名，禁止这样启动。
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local" });

import { createServer } from "node:http";
import { assertSmsConfig } from "../src/lib/sms-code";
import { createAppHttpHandler } from "../src/lib/backend/http-api";
import { initRuntime } from "../electron/backend/runtime";
import { startReconciliationScheduler } from "../src/lib/reconciliation-scheduler";

assertSmsConfig();

// 部分 handler（云端账号 / 成员 / 合规等）经 getPrisma() 取数；
// 打包产物里 runtime 的工厂别名已锁定为 PG，这里必须显式初始化，否则报「运行时尚未初始化」。
// 运行时应使用非表所有者、NOBYPASSRLS 账号（CLOUD_APP_DATABASE_URL 优先，兼容旧配置直接用 CLOUD_DATABASE_URL）
const dbUrl = process.env.CLOUD_APP_DATABASE_URL || process.env.CLOUD_DATABASE_URL;
if (!dbUrl) throw new Error("[cloud] 缺少 CLOUD_APP_DATABASE_URL / CLOUD_DATABASE_URL，服务拒绝启动");
initRuntime({
  database: { url: dbUrl },
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
});

const port = Number(process.env.PORT ?? 3001);
const handler = createAppHttpHandler();
const host = process.env.HOST ?? "127.0.0.1";
createServer(handler).listen(port, host, () => {
  console.log(`[cloud] API 已启动：http://${host}:${port}`);
  // P2-13：日终对账定时调度（按门店在 runWithPgRls 事务内执行）
  startReconciliationScheduler();
});
