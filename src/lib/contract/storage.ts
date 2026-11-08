// 数据存储契约：本地库信息、备份与恢复（渲染进程与主进程共享的纯类型）。

export type StorageInfo = {
  /** 本地 SQLite 绝对路径 */
  path: string;
  sizeBytes: number | null;
  /** 数据库文件最后修改时间（ISO） */
  updatedAt: string | null;
  /** 当前生效的备份目录绝对路径（自定义目录或默认目录） */
  backupDir: string;
  /** 是否使用默认目录（<userData>/backups）；false 表示用户自定义 */
  backupDirIsDefault: boolean;
  /** 当前备份目录是否存在且为真实文件夹（非符号链接） */
  backupDirExists: boolean;
};

export type BackupEntry = {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
};

export type RestoreBackupInput = {
  fileName: string;
};

export type StorageOpErrorCode =
  /** 目录或文件不存在 */
  | "NOT_FOUND"
  /** 目录存在但不可写 */
  | "NOT_WRITABLE"
  /** 所选路径不是可用目录（含安装目录、符号链接等） */
  | "INVALID_DIR"
  /** 用户在系统目录选择框中取消 */
  | "CANCELED";

export type StorageOpResult =
  | { ok: true; message?: string; path?: string }
  | { ok: false; error: string; code?: StorageOpErrorCode };
