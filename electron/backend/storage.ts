// 数据存储：本地库信息、备份与恢复。
// 备份使用 SQLite 的 VACUUM INTO 生成一致性快照，避免直接复制 WAL 活库。
import { app, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@libsql/client";
import { getPrisma, getRuntime } from "./runtime";
import type {
  StorageInfo,
  BackupEntry,
  RestoreBackupInput,
  StorageOpResult,
} from "@/lib/contract/storage";

function getLocalDbFile(): string {
  const rt = getRuntime();
  if (!rt.config.dbFile) {
    throw new Error("本地数据库路径未初始化");
  }
  return rt.config.dbFile;
}

function getBackupDir(): string {
  return path.join(app.getPath("userData"), "backups");
}

/** SQLite 路径字面量：正斜杠 + 单引号转义 */
function toSqlPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/'/g, "''");
}

function stamp(d: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes()
  )}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
}

export async function getInfo(_args: unknown): Promise<StorageInfo> {
  const dbFile = getLocalDbFile();
  try {
    const st = await fs.stat(dbFile);
    return {
      path: dbFile,
      sizeBytes: st.size,
      updatedAt: st.mtime.toISOString(),
      backupDir: getBackupDir(),
    };
  } catch {
    return {
      path: dbFile,
      sizeBytes: null,
      updatedAt: null,
      backupDir: getBackupDir(),
    };
  }
}

async function runBackup(prefix: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  getLocalDbFile();
  const dir = getBackupDir();
  await fs.mkdir(dir, { recursive: true });

  const fileName = `petera-${prefix}${stamp(new Date())}.db`;
  const target = path.join(dir, fileName);

  const client = createClient({ url: getRuntime().config.database.url });
  try {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        // VACUUM INTO 生成一致性快照（包含 WAL 中已提交数据），目标文件必须不存在
        await client.execute(`VACUUM INTO '${toSqlPath(target)}'`);
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        const msg = e instanceof Error ? e.message : String(e);
        if (!/BUSY|locked/i.test(msg)) break;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    if (lastError) {
      throw lastError;
    }
    return { ok: true, path: target };
  } catch (e) {
    // 失败时清理可能生成的不完整文件
    await fs.rm(target, { force: true }).catch(() => undefined);
    return { ok: false, error: e instanceof Error ? e.message : "备份失败" };
  } finally {
    client.close();
  }
}

export async function createBackup(_args: unknown): Promise<StorageOpResult> {
  try {
    const r = await runBackup("");
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, message: "备份完成", path: r.path };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "备份失败" };
  }
}

export async function listBackups(_args: unknown): Promise<BackupEntry[]> {
  const dir = getBackupDir();
  let names: string[] = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }

  const rows: BackupEntry[] = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".db")) continue;
    const full = path.join(dir, name);
    try {
      const st = await fs.stat(full);
      if (!st.isFile()) continue;
      rows.push({ fileName: name, sizeBytes: st.size, createdAt: st.mtime.toISOString() });
    } catch {
      // 单个文件读取失败不影响列表
    }
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreBackup(args: RestoreBackupInput): Promise<StorageOpResult> {
  try {
    const dbFile = getLocalDbFile();
    const dir = path.resolve(getBackupDir());
    const fileName = args?.fileName ?? "";
    // 只允许备份目录内的直接文件名，防止路径穿越
    if (!fileName || path.basename(fileName) !== fileName || !fileName.toLowerCase().endsWith(".db")) {
      return { ok: false, error: "备份文件不合法" };
    }
    const src = path.resolve(dir, fileName);
    if (path.dirname(src) !== dir) {
      return { ok: false, error: "备份文件不合法" };
    }
    await fs.access(src);

    // 恢复前先自动备份当前库；失败则中止恢复，避免数据不可逆丢失
    const safe = await runBackup("pre-restore-");
    if (!safe.ok) {
      return { ok: false, error: `恢复前自动备份失败：${safe.error}` };
    }

    await getPrisma().$disconnect();
    try {
      await fs.copyFile(src, dbFile);
      // 旧库的 WAL/SHM 不属于恢复后的库，必须清理
      await fs.rm(`${dbFile}-wal`, { force: true });
      await fs.rm(`${dbFile}-shm`, { force: true });
    } catch (e) {
      // 数据库连接已断开，无法在本次运行中恢复；提示用户重启后重试
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: `恢复失败（数据库连接已断开，请重启应用后重试）：${msg}` };
    }

    // 让 IPC 结果先返回渲染进程，再重启应用加载恢复后的数据
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 600);

    return { ok: true, message: "备份已恢复，应用将自动重启", path: dbFile };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "恢复失败" };
  }
}

export async function openDataDir(_args: unknown): Promise<StorageOpResult> {
  try {
    const dbFile = getLocalDbFile();
    const message = await shell.openPath(path.dirname(dbFile));
    if (message) return { ok: false, error: message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "无法打开数据目录" };
  }
}
