// 数据库「最后更新」派生：从业务表的最大时间戳推导数据真实变更时刻。
//
// 为什么不用库文件 mtime：
//   文件 mtime 反映「文件最后一次被写入的时刻」，与「数据最后一次变化」不是一回事 ——
//   · 恢复备份后文件被整体替换，mtime 变成恢复时刻，但数据其实是旧数据；
//   · 迁移（migration）、VACUUM 等结构性写入也会刷新 mtime，与业务无关；
//   · journal 模式（delete / WAL）下主文件与 -wal 侧文件的 mtime 归属不同，
//     只看主文件可能漏掉写入。
// 改为查业务表的最大时间戳 —— 反映用户真正关心的「我的数据是什么时候变的」。
//
// 零依赖（不引 electron / prisma 类型），主进程与测试脚本都能直接用。

/** 参与「数据最后变更」判定的表与时间列。 */
export const DATA_TS_TABLES: { table: string; column: "createdAt" | "updatedAt" }[] = [
  { table: "Order", column: "updatedAt" },
  { table: "RefundRecord", column: "createdAt" },
  { table: "BalanceLog", column: "createdAt" },
  { table: "CardRefundLog", column: "createdAt" },
  { table: "Member", column: "updatedAt" },
  { table: "Pet", column: "updatedAt" },
  { table: "Boarding", column: "updatedAt" },
  { table: "Appointment", column: "updatedAt" },
  { table: "Expense", column: "createdAt" },
  { table: "StockLog", column: "createdAt" },
  { table: "Stocktake", column: "createdAt" },
  { table: "Product", column: "updatedAt" },
  { table: "ProductSku", column: "updatedAt" },
  { table: "ProductBatch", column: "createdAt" },
  { table: "Service", column: "updatedAt" },
  { table: "PackageType", column: "updatedAt" },
  { table: "Package", column: "updatedAt" },
  { table: "PackageRedemption", column: "createdAt" },
  { table: "CouponTemplate", column: "updatedAt" },
  { table: "Reminder", column: "createdAt" },
  { table: "CommissionPeriod", column: "updatedAt" },
  { table: "Staff", column: "updatedAt" },
];

/** 构造「各表最大时间戳」的 UNION ALL 查询。 */
export function buildDataTsSql(
  tables: { table: string; column: string }[] = DATA_TS_TABLES
): string {
  if (tables.length === 0) {
    throw new Error("数据时间戳表清单为空");
  }
  const union = tables
    .map((t) => `SELECT MAX("${t.column}") AS ts FROM "${t.table}"`)
    .join(" UNION ALL ");
  return `SELECT MAX(ts) AS ts FROM (${union})`;
}

/** 把 SQLite / Prisma 返回的时间值转成 ISO；无法解析返回 null。 */
export function toIsoOrNull(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** 最小查询接口（只要求能执行 raw SQL）。 */
export type RawQueryRunner = {
  $queryRawUnsafe: <T = unknown>(sql: string) => Promise<T>;
};

/**
 * 从业务表派生「数据最后变更时间」。
 * 查不到（表结构随版本变化、空库）返回 null —— 展示层降级，不影响其它功能。
 */
export async function deriveDataUpdatedAt(
  runner: RawQueryRunner,
  tables: { table: string; column: string }[] = DATA_TS_TABLES
): Promise<string | null> {
  try {
    const rows = await runner.$queryRawUnsafe<{ ts: unknown }[]>(
      buildDataTsSql(tables)
    );
    return toIsoOrNull(rows[0]?.ts);
  } catch {
    return null;
  }
}
