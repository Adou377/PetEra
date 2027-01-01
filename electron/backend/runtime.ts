// Electron 主进程运行时：可变持有 Prisma + better-auth 实例。
// 必须在加载任何依赖 prisma 单例的业务模块之前调用 initRuntime（见 main.ts 的动态 import 顺序）。
import type { PrismaClient } from "@/generated/prisma/client";
import {
  createPrismaClient,
  type DatabaseConfig,
} from "@/lib/prisma-factory";
import { createAuth } from "@/lib/auth/factory";
import { asTransactionClient } from "@/lib/db/pg-rls";
import { getRequestContext } from "@/lib/request-context";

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
  /** 云端 HTTP API 基址（桌面混合路由 D-10：cloud:* 与 CLOUD 模式业务信道走此地址） */
  cloudApiUrl?: string;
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
  // HTTP 业务请求内复用 runWithPgRls 绑定的事务客户端，保证 RLS 与查询同连接；
  // 桌面单机/未绑定事务的云端认证链路仍走 runtime 常驻实例。
  const tx = getRequestContext()?.tx as PrismaClient | undefined;
  return tx ? asTransactionClient(tx) : getRuntime().prisma;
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
