import "server-only";

import { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/prisma-factory";
import { tenantScopedPrisma } from "@/lib/tenant-db";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// 默认开发库（相对项目根目录）；Electron 生产环境由主进程 runtime 持有数据源实例。
const DEFAULT_DATABASE_URL = "file:./prisma/dev.db";

function createClient() {
  return createPrismaClient({
    url: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  });
}

export const prisma = tenantScopedPrisma(globalForPrisma.prisma ?? createClient());

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
