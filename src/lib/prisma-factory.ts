// 数据源工厂：应用唯一的数据源入口（无 server-only，供 Electron 主进程构建运行时实例）。
//
// 纯离线单机版：唯一数据源是本地 SQLite（file: 协议，数据存放于 userData/petmanager.db）。
// 业务 handler 只依赖 Prisma Client，未来若更换数据库实现，只需替换本文件的 adapter/client。
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@/generated/prisma/client";

export type DatabaseConfig = {
  /** 本地 SQLite 文件地址（file: 绝对路径） */
  url: string;
};

export function createPrismaClient(cfg: DatabaseConfig): PrismaClient {
  if (!cfg.url) {
    throw new Error("数据源配置缺少 url");
  }

  const adapter = new PrismaLibSql({ url: cfg.url });
  return new PrismaClient({ adapter });
}
