// 数据存储 · 渲染进程 wrapper（channel → contract → handler）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  StorageInfo,
  BackupEntry,
  RestoreBackupInput,
  StorageOpResult,
} from "@/lib/contract/storage";

export type { StorageInfo, BackupEntry, RestoreBackupInput, StorageOpResult } from "@/lib/contract/storage";

export function getStorageInfo(): Promise<StorageInfo> {
  return invoke<StorageInfo>(Channel.storageInfo);
}

export function createBackup(): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(Channel.storageBackup);
}

export function listBackups(): Promise<BackupEntry[]> {
  return invoke<BackupEntry[]>(Channel.storageListBackups);
}

export function restoreBackup(input: RestoreBackupInput): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(Channel.storageRestore, input);
}

export function openDataDir(): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(Channel.storageOpenDir);
}

export function openBackupDir(): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(Channel.storageOpenBackupDir);
}

/** 打开系统目录选择框并保存新的备份目录（校验失败不会保存） */
export function chooseBackupDir(currentDir?: string): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(
    Channel.storageChooseBackupDir,
    currentDir ? { currentDir } : undefined
  );
}

/** 恢复默认备份目录；自定义目录中的旧备份不迁移、不删除 */
export function resetBackupDir(): Promise<StorageOpResult> {
  return invoke<StorageOpResult>(Channel.storageResetBackupDir);
}
