import { defineConfig, env } from "prisma/config";

// 加载 .env / .env.local（Prisma 7 不再自动加载）
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local" });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Electron 桌面端使用 SQLite；默认开发库位于 prisma/dev.db
    url: env("DATABASE_URL") ?? "file:./prisma/dev.db",
  },
});
