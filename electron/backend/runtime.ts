// Electron 主进程运行时：可变持有 Prisma + better-auth 实例。
// 必须在加载任何依赖 prisma 单例的业务模块之前调用 initRuntime（见 main.ts 的动态 import 顺序）。
import type { PrismaClient } from "@/generated/prisma/client";
import {
  createPrismaClient,
  type DatabaseConfig,
} from "@/lib/prisma-factory";
import { createAuth } from "@/lib/auth/factory";

export type { DatabaseConfig } from "@/lib/prisma-factory";

export type RuntimeConfig = {
  /** 数据源（本地 SQLite） */
  database: DatabaseConfig;
  /** 本地库绝对路径（供数据存储面板展示/备份） */
  dbFile?: string;
  secret?: string;
  baseURL?: string;
  /** userData/config.json 绝对路径（配置持久化） */
  configFile?: string;
};

export type Runtime = {
  prisma: PrismaClient;
  auth: ReturnType<typeof createAuth>;
  config: RuntimeConfig;
};

let current: Runtime | null = null;

export function getRuntime(): Runtime {
  if (!current) throw new Error("运行时尚未初始化");
  return current;
}

export function getPrisma(): PrismaClient {
  return getRuntime().prisma;
}

export function getAuth() {
  return getRuntime().auth;
}

/** 同步初始化（PrismaClient 构造为惰性连接，不发起真实连接；连接在校验/查询时建立） */
export function initRuntime(cfg: RuntimeConfig): void {
  current = buildRuntime(cfg);
}

function buildRuntime(cfg: RuntimeConfig): Runtime {
  const prisma = createPrismaClient(cfg.database);
  const auth = createAuth(prisma, {
    secret: cfg.secret,
    baseURL: cfg.baseURL,
  });
  return { prisma, auth, config: cfg };
}
