// 数据存储：本地库信息、备份与恢复。
// 备份使用 SQLite 的 VACUUM INTO 生成一致性快照，避免直接复制 WAL 活库。
// 备份目录可在设置中自定义（持久化到 StoreSettings.backupDir）；null 表示默认目录。
import { app, BrowserWindow, dialog, shell } from "electron";
import type { OpenDialogOptions } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@libsql/client";
import { getPrisma, getRuntime } from "./runtime";
import { currentSchemaVersion } from "@/lib/db/migrate";
import { deriveDataUpdatedAt as deriveDataUpdatedAtFromTables } from "@/lib/db/data-updated-at";
import {
  backupFileName,
  backupVersionOf,
  compareBackupVersion,
} from "@/lib/db/schema-version";
import type {
  StorageInfo,
  BackupEntry,
  RestoreBackupInput,
  StorageOpResult,
} from "@/lib/contract/storage";

const SETTINGS_ID = 1;

function getLocalDbFile(): string {
  const rt = getRuntime();
  if (!rt.config.dbFile) {
    throw new Error("本地数据库路径未初始化");
  }
  return rt.config.dbFile;
}

/** 默认备份目录：保持历史行为，升级后未自定义的用户仍写这里 */
function defaultBackupDir(): string {
  return path.join(app.getPath("userData"), "backups");
}

/** 读取生效备份目录：StoreSettings.backupDir 为空时回落到默认目录 */
async function getConfiguredBackupDir(): Promise<{ dir: string; isDefault: boolean }> {
  const s = await getPrisma().storeSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { backupDir: true },
  });
  const custom = s?.backupDir?.trim();
  if (custom) return { dir: path.resolve(custom), isDefault: false };
  return { dir: defaultBackupDir(), isDefault: true };
}

/** 判断 child 是否位于 parent 内部（含相等） */
function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** 是否为真实目录（不跟随符号链接） */
async function isRealDirectory(dir: string): Promise<boolean> {
  try {
    const st = await fs.lstat(dir);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * 删除单个文件条目：先 lstat，目录一律跳过；符号链接只删链接本身，不跟随链接目标。
 * 用于清理探针文件、失败的部分备份，以及恢复后残留的 WAL/SHM。
 */
async function removeFileEntry(file: string): Promise<void> {
  try {
    const st = await fs.lstat(file);
    if (st.isDirectory()) return;
    await fs.rm(file, { force: true });
  } catch {
    /* 文件不存在则忽略 */
  }
}

/** 校验用户选择的目录：位置、存在性/可创建、真实目录、可写 */
async function validateBackupDir(dir: string): Promise<{ ok: true } | { ok: false; error: string }> {
  // 安装目录在升级/卸载时会被替换或删除，备份放进去随时可能丢；asar 也是只读的
  const installRoots = [app.getAppPath(), path.dirname(app.getPath("exe"))];
  for (const root of installRoots) {
    if (isInside(root, dir)) {
      return {
        ok: false,
        error: "不能选择应用安装目录或其子目录：应用升级/卸载时该目录会被删除，备份会一并丢失",
      };
    }
  }

  let st;
  try {
    st = await fs.lstat(dir);
  } catch {
    try {
      await fs.mkdir(dir, { recursive: true });
      st = await fs.lstat(dir);
    } catch {
      return { ok: false, error: "目录不存在且无法创建，请重新选择" };
    }
  }

  if (st.isSymbolicLink()) {
    return { ok: false, error: "不支持符号链接目录，请选择实际文件夹" };
  }
  if (!st.isDirectory()) {
    return { ok: false, error: "所选路径不是文件夹，请重新选择" };
  }

  // 实际写一次探针文件，避免只依赖权限位导致误判（尤其是 Windows）
  const probe = path.join(dir, `.petera-write-test-${process.pid}-${Date.now()}.tmp`);
  try {
    await fs.writeFile(probe, "petera", { flag: "wx" });
  } catch {
    return { ok: false, error: "目录不可写，请选择其他目录" };
  } finally {
    await removeFileEntry(probe);
  }

  return { ok: true };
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

/**
 * 数据库「最后更新」= 最近一次**业务数据**变更时间（从数据本身派生）。
 * 派生逻辑见 src/lib/db/data-updated-at.ts（零依赖，可被测试脚本直接复用）。
 */
async function deriveDataUpdatedAt(): Promise<string | null> {
  return deriveDataUpdatedAtFromTables(getPrisma());
}

export async function getInfo(_args: unknown): Promise<StorageInfo> {
  const dbFile = getLocalDbFile();
  const { dir, isDefault } = await getConfiguredBackupDir();
  const backupDirExists = await isRealDirectory(dir);
  const dataUpdatedAt = await deriveDataUpdatedAt();
  try {
    const st = await fs.stat(dbFile);
    return {
      path: dbFile,
      sizeBytes: st.size,
      updatedAt: dataUpdatedAt,
      backupDir: dir,
      backupDirIsDefault: isDefault,
      backupDirExists,
    };
  } catch {
    return {
      path: dbFile,
      sizeBytes: null,
      updatedAt: dataUpdatedAt,
      backupDir: dir,
      backupDirIsDefault: isDefault,
      backupDirExists,
    };
  }
}

async function runBackup(prefix: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  getLocalDbFile();
  const { dir } = await getConfiguredBackupDir();
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch {
    return { ok: false, error: `备份目录无法创建：${dir}` };
  }

  const version = currentSchemaVersion();
  const fileName = backupFileName(prefix, stamp(new Date()), version);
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
    // 失败时只清理本次生成的文件条目（不跟随符号链接）
    await removeFileEntry(target);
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

/** 列表只读当前生效目录，不跨目录扫描；跳过符号链接等非常规文件 */
export async function listBackups(_args: unknown): Promise<BackupEntry[]> {
  const { dir } = await getConfiguredBackupDir();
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
      const st = await fs.lstat(full);
      if (!st.isFile()) continue;
      rows.push({
        fileName: name,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        schemaVersion: backupVersionOf(name),
      });
    } catch {
      // 单个文件读取失败不影响列表
    }
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreBackup(args: RestoreBackupInput): Promise<StorageOpResult> {
  try {
    const dbFile = getLocalDbFile();
    const { dir } = await getConfiguredBackupDir();
    const resolvedDir = path.resolve(dir);
    const fileName = args?.fileName ?? "";
    // 只允许备份目录内的直接文件名，防止路径穿越
    if (!fileName || path.basename(fileName) !== fileName || !fileName.toLowerCase().endsWith(".db")) {
      return { ok: false, error: "备份文件不合法" };
    }
    const src = path.resolve(resolvedDir, fileName);
    if (path.dirname(src) !== resolvedDir) {
      return { ok: false, error: "备份文件不合法" };
    }
    // 不跟随符号链接：恢复源必须是备份目录中的真实文件
    const st = await fs.lstat(src);
    if (!st.isFile()) {
      return { ok: false, error: "备份文件不是常规文件（不支持符号链接）" };
    }

    // 兼容性校验：备份来自**更新版本**的应用 → 当前版本的代码读不了那份数据，
    // 强行恢复会得到一个半损坏的库（旧版本备份没问题 —— 恢复后 Electron 启动时
    // 会自动补跑缺失的 migration）。
    const backupVersion = backupVersionOf(fileName);
    const currentVersion = currentSchemaVersion();
    const relation = compareBackupVersion(backupVersion, currentVersion);
    if (relation === "newer") {
      return {
        ok: false,
        error: `该备份来自更新版本的应用（数据版本 ${backupVersion}，当前 ${currentVersion}），当前版本无法读取，请先升级应用再恢复`,
      };
    }

    // 恢复前先自动备份当前库；失败则中止恢复，避免数据不可逆丢失
    const safe = await runBackup("pre-restore-");
    if (!safe.ok) {
      return { ok: false, error: `恢复前自动备份失败：${safe.error}` };
    }

    await getPrisma().$disconnect();
    try {
      await fs.copyFile(src, dbFile);
      // 旧库的 WAL/SHM 不属于恢复后的库，必须清理（只删文件条目，不跟随符号链接）
      await removeFileEntry(`${dbFile}-wal`);
      await removeFileEntry(`${dbFile}-shm`);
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

    return {
      ok: true,
      message:
        relation === "older"
          ? "备份已恢复，应用将自动重启并升级数据结构"
          : "备份已恢复，应用将自动重启",
      path: dbFile,
    };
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

/** 打开当前生效的备份目录；不存在时明确返回 NOT_FOUND，交给 UI 提供出口 */
export async function openBackupDir(_args: unknown): Promise<StorageOpResult> {
  try {
    const { dir } = await getConfiguredBackupDir();
    if (!(await isRealDirectory(dir))) {
      return { ok: false, error: `备份目录不存在：${dir}`, code: "NOT_FOUND" };
    }
    const message = await shell.openPath(dir);
    if (message) return { ok: false, error: message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "无法打开备份目录" };
  }
}

/** 选择备份目录：系统目录选择框 → 校验 → 持久化；校验失败不保存 */
export async function chooseBackupDir(
  args: { currentDir?: string } | undefined
): Promise<StorageOpResult> {
  try {
    const options: OpenDialogOptions = {
      title: "选择备份目录",
      buttonLabel: "使用此目录",
      // 从当前生效目录打开选择框，减少用户逐级查找
      defaultPath: args?.currentDir,
      properties: ["openDirectory", "dontAddToRecent"],
    };
    const win = BrowserWindow.getFocusedWindow();
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, error: "已取消选择", code: "CANCELED" };
    }

    const dir = path.resolve(result.filePaths[0]);
    const checked = await validateBackupDir(dir);
    if (!checked.ok) return { ok: false, error: checked.error, code: "INVALID_DIR" };

    await getPrisma().storeSettings.upsert({
      where: { id: SETTINGS_ID },
      update: { backupDir: dir },
      create: { id: SETTINGS_ID, storeName: "宠物店", backupDir: dir },
    });

    return {
      ok: true,
      message: "备份目录已更新，新备份将写入该目录；旧目录中的备份仍保留在原处",
      path: dir,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "无法选择备份目录" };
  }
}

/** 恢复默认备份目录（backupDir = null），旧目录中的备份不迁移、不删除 */
export async function resetBackupDir(_args: unknown): Promise<StorageOpResult> {
  try {
    await getPrisma().storeSettings.upsert({
      where: { id: SETTINGS_ID },
      update: { backupDir: null },
      create: { id: SETTINGS_ID, storeName: "宠物店" },
    });
    return {
      ok: true,
      message: "已恢复默认备份目录",
      path: defaultBackupDir(),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "无法恢复默认备份目录" };
  }
}
