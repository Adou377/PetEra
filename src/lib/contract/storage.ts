// 数据存储契约：本地库信息、备份与恢复（渲染进程与主进程共享的纯类型）。

export type StorageInfo = {
  /** 本地 SQLite 绝对路径 */
  path: string;
  sizeBytes: number | null;
  /** 数据库文件最后修改时间（ISO） */
  updatedAt: string | null;
  /** 备份目录绝对路径 */
  backupDir: string;
};

export type BackupEntry = {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
};

export type RestoreBackupInput = {
  fileName: string;
};

export type StorageOpResult =
  | { ok: true; message?: string; path?: string }
  | { ok: false; error: string };
