// 注意：本文件同时被 Next 服务端（instrumentation）与脚本引用，不可 import "server-only"。
// 仅在 nodejs 运行时被动态 import，不会进入客户端 bundle。
import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Electron 桌面端启动时迁移执行器：
// 行为对齐 `prisma migrate deploy`——扫描 prisma/migrations 下的迁移目录，
// 将未记录到 _prisma_migrations 的 migration.sql 在事务中应用并登记。
// 这样打包后的桌面应用无需 Prisma CLI / PostgreSQL，即可在首次启动时自建本地 SQLite 库。
//
// 迁移 SQL 是运行时从磁盘读取的外部资源（生产环境由 PRISMA_MIGRATIONS_DIR 指定），
// 不属于服务端 bundle，故所有相关文件系统调用均以 turbopackIgnore 标注，
// 避免 Next 的文件追踪把整个项目纳入 standalone 产物。

const MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "checksum" TEXT NOT NULL,
    "finished_at" DATETIME,
    "migration_name" TEXT NOT NULL,
    "logs" TEXT,
    "rolled_back_at" DATETIME,
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

function cwdJoin(...segments: string[]): string {
  return path.join(
    /* turbopackIgnore: true */ process.cwd(),
    ...segments
  );
}

function isDirectory(p: string): boolean {
  try {
    return fs
      .statSync(/* turbopackIgnore: true */ p)
      .isDirectory();
  } catch {
    return false;
  }
}

function existsFile(p: string): boolean {
  try {
    return fs.existsSync(/* turbopackIgnore: true */ p);
  } catch {
    return false;
  }
}

function listDirectories(dir: string): string[] {
  return fs
    .readdirSync(/* turbopackIgnore: true */ dir)
    .filter((name) => !name.startsWith(".") && isDirectory(path.join(dir, name)))
    .sort();
}

function readTextFile(p: string): string {
  return fs.readFileSync(/* turbopackIgnore: true */ p, "utf8");
}

// 迁移目录候选：
// 1. PRISMA_MIGRATIONS_DIR（Electron 主进程按打包资源路径显式注入，优先级最高）
// 2. <cwd>/prisma/migrations（next dev / tsx 脚本，cwd 为 web/）
// 3. <cwd>/resources/prisma/migrations（打包备用布局）
function resolveMigrationsDir(): string | null {
  const candidates = [
    process.env.PRISMA_MIGRATIONS_DIR,
    cwdJoin("prisma", "migrations"),
    cwdJoin("resources", "prisma", "migrations"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (existsFile(candidate) && isDirectory(candidate)) {
      return candidate;
    }
  }
  return null;
}

export type MigrateResult = {
  applied: string[];
  skipped: number;
  migrationsDir: string | null;
};

/**
 * 当前应用的 schema 版本（最后一个 migration 目录名的时间戳前缀，yyyyMMddHHmmss）。
 *
 * 用于备份 / 恢复的兼容性判断：
 *   · 备份版本 **大于** 当前版本 → 备份来自更新的应用，当前版本读不了 → 拒绝恢复；
 *   · 备份版本 **小于** 当前版本 → 恢复后 Electron 启动时会自动补跑缺失的 migration，可安全恢复；
 *   · 版本未知（老备份没有版本段）→ 按兼容处理。
 */
export function currentSchemaVersion(): string | null {
  const dir = resolveMigrationsDir();
  if (!dir) return null;
  const folders = listDirectories(dir);
  if (folders.length === 0) return null;
  const last = folders[folders.length - 1]!;
  const m = /^(\d{14})/.exec(last);
  return m ? m[1] : null;
}

export async function runMigrations(
  url: string = process.env.DATABASE_URL ?? "file:./prisma/dev.db"
): Promise<MigrateResult> {
  const migrationsDir = resolveMigrationsDir();
  const result: MigrateResult = { applied: [], skipped: 0, migrationsDir };

  // 没有迁移目录（例如裁剪过的分发）时直接跳过，不阻断启动
  if (!migrationsDir) {
    return result;
  }

  const client: Client = createClient({ url });

  try {
    await client.execute(MIGRATIONS_TABLE_SQL);

    const folders = listDirectories(migrationsDir);

    for (const folder of folders) {
      const sqlFile = path.join(migrationsDir, folder, "migration.sql");
      if (!existsFile(sqlFile)) continue;

      const existing = await client.execute({
        sql: `SELECT "id" FROM "_prisma_migrations"
              WHERE "migration_name" = ? AND "rolled_back_at" IS NULL`,
        args: [folder],
      });
      if (existing.rows.length > 0) {
        result.skipped += 1;
        continue;
      }

      const sql = readTextFile(sqlFile);
      const checksum = crypto.createHash("sha256").update(sql).digest("hex");
      const id = crypto.randomUUID();

      // 每个迁移在一个事务内应用并登记（SQLite 的 DDL 支持事务，保证原子性）。
      // 单条 executeMultiple 内显式 BEGIN/COMMIT，避免交互式事务与多语句执行的嵌套问题。
      const recordSql = `INSERT INTO "_prisma_migrations"
        ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at")
        VALUES ('${id}', '${checksum}', CURRENT_TIMESTAMP, '${folder.replace(/'/g, "''")}', NULL, NULL, CURRENT_TIMESTAMP)`;
      try {
        await client.executeMultiple(
          ["BEGIN", sql, recordSql, "COMMIT"].join(";\n")
        );
      } catch (e) {
        // 出错时尽力回滚未提交的事务，再向上抛出阻断启动
        try {
          await client.execute("ROLLBACK");
        } catch {
          // 连接可能已随错误自动回滚，忽略
        }
        throw e;
      }

      result.applied.push(folder);
    }

    return result;
  } finally {
    client.close();
  }
}
