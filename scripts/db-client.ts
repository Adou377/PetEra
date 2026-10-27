// CLI 种子/脚本专用 Prisma 客户端：直连开发库 prisma/dev.db。
// 仅在 `npx prisma db seed` 等命令行场景使用；桌面端运行时请走
// electron/backend/runtime.ts（src/lib/prisma-factory.ts），不要复用本文件。
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local" });

import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "../src/generated/prisma/client";

const url = process.env.DATABASE_URL ?? "file:./prisma/dev.db";
const adapter = new PrismaLibSql({ url });
export const prisma = new PrismaClient({ adapter });
