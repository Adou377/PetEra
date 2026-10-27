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
