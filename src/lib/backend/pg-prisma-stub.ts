// 云端 HTTP 服务的 Prisma 入口（由 scripts/esbuild-cloud-server.cjs 通过 alias 锁定）。
// 使用 PostgreSQL Client + 严格租户上下文（requireContext:true），禁止回退 local-store；
// 每个 HTTP 业务请求由 runWithPgRls 绑定 PG RLS 事务（SET LOCAL app.store_id），
// 本模块把请求上下文中的事务客户端透传给全部业务 handler，保证查询与 RLS 上下文同连接。
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local" });

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma-pg/client";
import { asTransactionClient } from "@/lib/db/pg-rls";
import { getRequestContext } from "@/lib/request-context";
import { tenantScopedPrisma } from "@/lib/tenant-db";

const url = process.env.CLOUD_APP_DATABASE_URL || process.env.CLOUD_DATABASE_URL;
if (!url) throw new Error("[cloud] 缺少 CLOUD_APP_DATABASE_URL / CLOUD_DATABASE_URL，服务拒绝启动");

const adapter = new PrismaPg({ connectionString: url });
const raw = new PrismaClient({ adapter });

/** 严格模式：云端业务查询必须处在已绑定 RLS 的事务中，禁止落到无上下文的池连接 */
function resolveClient(): PrismaClient {
  const ctx = getRequestContext();
  if (ctx?.mode === "CLOUD") {
    if (!ctx.tx) {
      throw new Error("缺少 PG RLS 事务绑定：业务查询必须经 runWithPgRls 进入");
    }
    return asTransactionClient(ctx.tx as object, (inner) =>
      tenantScopedPrisma(inner, { requireContext: true })
    ) as PrismaClient;
  }
  return raw;
}

const contextBound = new Proxy(raw, {
  get(_target, prop) {
    const client = resolveClient();
    const value = Reflect.get(client, prop);
    return typeof value === "function" ? value.bind(client) : value;
  },
}) as PrismaClient;

export const prisma = tenantScopedPrisma(contextBound, { requireContext: true });
export default prisma;
