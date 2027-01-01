// 单机数据迁移云端契约（渲染进程 / Electron 主进程 / 云端 HTTP 共用纯类型与常量）。
// 设计要点：
// - 一次性整店快照复制，只导入业务表（IMPORT_TABLES，按外键依赖序），不含身份表/会话/审计；
// - 传输按分片（每片 ≤ 512KB JSON 文本）绕开云端 HTTP 2MB 请求体上限；
// - 关键汇总指标由同一纯函数 computeImportMetrics 在两端计算，导入后逐项对账。
import type { ImportMetrics } from "./tenant-import-metrics";

export type { ImportMetrics, ImportRowsByTable } from "./tenant-import-metrics";
export { computeImportMetrics, decimalToCents } from "./tenant-import-metrics";

/** 导入协议版本：字段/语义变更时递增，服务端拒绝旧版本快照 */
export const IMPORT_SCHEMA_VERSION = 1;

/** 单片 JSON 文本最大字符数（云端 HTTP 请求体上限 2MB，预算 512KB 字符，含信封余量充足） */
export const IMPORT_CHUNK_MAX_CHARS = 512 * 1024;

/** 单次导入快照总大小上限（字符数近似字节）：256MB */
export const IMPORT_MAX_TOTAL_CHARS = 256 * 1024 * 1024;

/** 暂存会话有效期：1 小时（超时清理，需重新开始） */
export const IMPORT_JOB_TTL_MS = 60 * 60 * 1000;

/** 暂存分片数上限（约 256MB / 512KB + 余量） */
export const IMPORT_MAX_CHUNKS = 4096;

/**
 * 导入业务表（Prisma 模型名），严格按外键依赖拓扑序排列：
 * 被引用表必须先写入。成环关系均为可空外键（OrderItem.packageId / Package.orderId、
 * Boarding.appointmentId / Appointment.orderId），已由本顺序解开。
 * 不包含：Reminder（派生数据，导入后重建）、User/Account/Session（云端账号体系）、
 * Store/StoreMember/StoreInvitation（注册已建）、OperationIdempotency、AuditLog、
 * 以及单独原地更新的 StoreSettings。
 */
export const IMPORT_TABLES = [
  "Staff",
  "ServiceCategory",
  "Service",
  "ProductCategory",
  "Brand",
  "Supplier",
  "Product",
  "ProductSku",
  "ProductBatch",
  "Member",
  "BalanceLog",
  "CardRefundLog",
  "Pet",
  "PetVaccine",
  "DewormRecord",
  "PackageType",
  "PackageItem",
  "Cage",
  "Order",
  "Appointment",
  "Package",
  "OrderItem",
  "PaymentRecord",
  "RefundRecord",
  "RefundItem",
  "PackageRedemption",
  "Boarding",
  "Stocktake",
  "StocktakeItem",
  "StockLog",
  "CouponTemplate",
  "Coupon",
  "Expense",
  "CommissionPeriod",
  "CommissionPeriodItem",
] as const;

export type ImportTableName = (typeof IMPORT_TABLES)[number];

export const IMPORT_TABLE_SET: ReadonlySet<string> = new Set(IMPORT_TABLES);

/** StoreSettings 允许从本机覆盖的字段（id/storeId 由服务端控制；backupDir 是本机绝对路径，不导入） */
export const IMPORT_SETTINGS_FIELDS = [
  "storeName",
  "phone",
  "boardingDefaultDeposit",
  "boardingSmallDailyRate",
  "boardingMediumDailyRate",
  "boardingLargeDailyRate",
  "reminderEnabled",
  "memberValidMonths",
  "suspendBenefitOnZeroBalance",
  "requireFullBalancePay",
  "renewRequireLevelThreshold",
  "memberExpiryReminderDays",
  "refundPrincipalOnly",
  "refundDeductUsedDiscount",
  "refundFeeRate",
  "memberLevelConfig",
] as const;

/** 本机 config.json 中的一次性导入标记（非破坏：原业务数据不动） */
export type LocalImportMark = {
  storeId: string;
  storeName: string;
  at: string;
  importId: string;
};

/** 本机导出状态（设置页入口首屏与认证入口提示用） */
export type LocalImportStatus =
  | {
      ok: true;
      available: boolean;
      reason?: string;
      hasData: boolean;
      localStoreName: string | null;
      localBinding: { userId: string; storeId: string } | null;
      imported: LocalImportMark | null;
      counts: {
        members: number;
        pets: number;
        orders: number;
        products: number;
      };
    }
  | { ok: false; error: string };

export type ImportTableCount = { table: ImportTableName; rows: number };

export type TenantImportManifest = {
  schemaVersion: number;
  /** 本机租户 ID（local-store 或历史绑定门店 ID），仅作审计记录 */
  sourceStoreId: string | null;
  localStoreName: string;
  localStorePhone: string | null;
  /** 本机 StoreSettings 中可迁移的业务设置字段（见 IMPORT_SETTINGS_FIELDS） */
  settings: Record<string, unknown> | null;
  totalChunks: number;
  totalChars: number;
  tables: ImportTableCount[];
  metrics: ImportMetrics;
  exportedAt: string;
};

/** 单机端开始导出：在 Electron 主进程内存生成分片快照 */
export type LocalImportBeginResult =
  | {
      ok: true;
      importId: string;
      manifest: TenantImportManifest;
    }
  | { ok: false; error: string };

/** 单机端取一片数据：data 为 JSON 文本 `{ table, rows }` */
export type LocalImportChunkResult =
  | { ok: true; seq: number; data: string }
  | { ok: false; error: string };

export type LocalImportFinishResult = { ok: true } | { ok: false; error: string };

/** 云端门店导入预检 */
export type TenantImportPrecheckResult =
  | {
      ok: true;
      storeId: string;
      storeName: string;
      empty: boolean;
      imported: boolean;
      importedAt: string | null;
      busy: boolean;
      blockers: string[];
    }
  | { ok: false; error: string };

export type TenantImportStartResult =
  | { ok: true; importId: string; expiresAt: string }
  | { ok: false; error: string };

export type TenantImportChunkResult =
  | { ok: true; seq: number }
  | { ok: false; error: string };

export type TenantImportCommitResult =
  | {
      ok: true;
      importedAt: string;
      metrics: ImportMetrics;
      tables: ImportTableCount[];
      reminderCreated: number;
    }
  | { ok: false; error: string };

export type TenantImportErrorCode = "NOT_EMPTY" | "ALREADY_IMPORTED" | "BUSY" | "INVALID" | "EXPIRED";

/** 桌面 safeStorage 中保存的升级设备凭据文件名（与 config.json 同目录） */
export const UPGRADE_KEY_FILE = "upgrade-key.enc";

/**
 * 本机模式一键升级：用绑定本机使用时的设备凭据换取 15 分钟短会话 token。
 * code: NO_KEY=本机没有设备凭据（旧版绑定/已导入）；REJECTED=凭据失效或被吊销；其余为环境/网络错误。
 */
export type LocalUpgradeTokenResult =
  | {
      ok: true;
      token: string;
      storeId: string;
      storeName: string;
      expiresAt: string;
    }
  | {
      ok: false;
      code: "NO_KEY" | "REJECTED" | "MISMATCH" | "NO_CONFIG" | "NETWORK" | "ERROR";
      error: string;
    };
