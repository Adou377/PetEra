// 云端 PostgreSQL 数据源工厂（由 scripts/esbuild-cloud-server.cjs 通过 alias 锁定）。
// 与桌面端 src/lib/prisma-factory.ts 对称：桌面锁定 libSQL/SQLite，云端锁定 PG。
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma-pg/client";

export type DatabaseConfig = {
  /** PostgreSQL 连接串（CLOUD_DATABASE_URL） */
  url: string;
};

export function createPrismaClient(cfg: DatabaseConfig): PrismaClient {
  if (!cfg.url) throw new Error("云端数据源配置缺少 url");
  const adapter = new PrismaPg({ connectionString: cfg.url });
  return new PrismaClient({ adapter });
}
