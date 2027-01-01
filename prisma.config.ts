import { defineConfig, env } from "prisma/config";

// 加载 .env / .env.local（Prisma 7 不再自动加载）
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local" });

// 双 schema 构建分离（硬约束）：
// - 默认（桌面单机版）：SQLite schema + prisma/migrations + DATABASE_URL
// - PETERA_DB_TARGET=cloud（联网版）：PostgreSQL schema + prisma/migrations-cloud + CLOUD_DATABASE_URL
// 也可通过 --schema 显式覆盖，但 migrations.path 与 datasource.url 仍随之切换。
const isCloud = process.env.PETERA_DB_TARGET === "cloud";

export default defineConfig({
  schema: isCloud ? "prisma/schema.cloud.prisma" : "prisma/schema.prisma",
  migrations: {
    path: isCloud ? "prisma/migrations-cloud" : "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // 迁移需要表所有者权限：优先用 MIGRATE_DATABASE_URL，避免与运行时 NOBYPASSRLS 账号混用
    url: isCloud
      ? process.env.MIGRATE_DATABASE_URL ?? env("CLOUD_DATABASE_URL")
      : env("DATABASE_URL") ?? "file:./prisma/dev.db",
    // 仅 migrate dev / migrate diff --from-migrations 需要；migrate deploy 不读取
    shadowDatabaseUrl: isCloud ? process.env.CLOUD_SHADOW_DATABASE_URL : undefined,
  },
});
