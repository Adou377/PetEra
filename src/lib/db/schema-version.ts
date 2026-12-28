// 备份 / 恢复的 schema 版本兼容判断（纯函数，零依赖 —— 渲染层与主进程共用）。
//
// 备份文件名带版本段：`petera-<prefix><stamp>-v<yyyyMMddHHmmss>.db`
//   · 备份版本 **大于** 当前版本 → 备份来自更新的应用，当前版本的代码读不了那份数据
//     → 强行恢复会得到一个半损坏的库，必须拒绝；
//   · 备份版本 **小于** 当前版本 → 恢复后 Electron 启动时会自动补跑缺失的 migration
//     （见 src/lib/db/migrate.ts 的 runMigrations），可安全恢复；
//   · 版本未知（老备份文件名没有版本段）→ 按兼容处理。
//
// 版本号取最后一个 migration 目录名的时间戳前缀，定长 14 位，字典序即数值序。

export const BACKUP_VERSION_PATTERN = /-v([0-9]{14}|unknown)\.db$/;

/** 从备份文件名解析 schema 版本；解析不出（老备份 / 无版本段）返回 null */
export function backupVersionOf(fileName: string): string | null {
  const m = BACKUP_VERSION_PATTERN.exec(fileName);
  if (!m) return null;
  const v = m[1]!;
  return v === "unknown" ? null : v;
}

export type BackupVersionRelation = "unknown" | "older" | "same" | "newer";

/** 备份版本相对当前版本的关系 */
export function compareBackupVersion(
  backupVersion: string | null,
  currentVersion: string | null
): BackupVersionRelation {
  if (!backupVersion || !currentVersion) return "unknown";
  if (backupVersion === currentVersion) return "same";
  return backupVersion > currentVersion ? "newer" : "older";
}

/** 生成带版本段的备份文件名 */
export function backupFileName(prefix: string, stamp: string, version: string | null): string {
  return `petera-${prefix}${stamp}-v${version ?? "unknown"}.db`;
}
