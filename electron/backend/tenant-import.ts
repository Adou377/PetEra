// 云端「单机数据导入」handler：
// - 预检 target 门店是否为空店 / 已导入 / 有进行中的导入；
// - start：锁 Store 行、二次校验空店与未导入、创建暂存 Job（以 importId 为主键）；
// - chunk：分片写入 LocalImportChunk（≤512KB JSON 文本，单请求远低于 HTTP 2MB 上限）；
// - commit：在 HTTP 外层 PG RLS 事务内，按依赖序批量写入 35 张业务表 + 原地更新 StoreSettings、
//   写 LOCAL_IMPORT 审计、重建提醒、清理暂存；任一失败抛错让外层事务整体回滚。
// 安全边界：storeId 只取服务端会话 ctx.storeId；请求载荷中的 storeId 一律被覆盖。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { scanReminders } from "@/lib/reminders";
import type { Ctx } from "../src/ipc";
import {
  IMPORT_CHUNK_MAX_CHARS,
  IMPORT_JOB_TTL_MS,
  IMPORT_MAX_CHUNKS,
  IMPORT_MAX_TOTAL_CHARS,
  IMPORT_SCHEMA_VERSION,
  IMPORT_SETTINGS_FIELDS,
  IMPORT_TABLES,
  IMPORT_TABLE_SET,
  computeImportMetrics,
  type ImportRowsByTable,
  type ImportTableCount,
  type TenantImportChunkResult,
  type TenantImportCommitResult,
  type TenantImportManifest,
  type TenantImportPrecheckResult,
  type TenantImportStartResult,
} from "@/lib/contract/tenant-import";
import {
  IMPORT_ENUM_FIELDS,
  IMPORT_ENUM_VALUES,
  IMPORT_FIELD_TYPES,
} from "@/lib/contract/tenant-import-schema";

type Row = Record<string, unknown>;

type Delegate = {
  findMany: (args?: unknown) => Promise<Row[]>;
  findFirst: (args?: unknown) => Promise<Row | null>;
  count: (args?: unknown) => Promise<number>;
  create: (args: unknown) => Promise<unknown>;
  createMany: (args: { data: Row[] }) => Promise<{ count: number }>;
  updateMany: (args: unknown) => Promise<{ count: number }>;
  deleteMany: (args?: unknown) => Promise<{ count: number }>;
  upsert: (args: unknown) => Promise<unknown>;
};

const delegateOf = (table: string): string => table.charAt(0).toLowerCase() + table.slice(1);
const dbDel = (table: string): Delegate =>
  (prisma as unknown as Record<string, Delegate>)[delegateOf(table)];

const WRITE_BATCH_SIZE = 500;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function requireCloudSession(
  ctx: Ctx
): { ok: true; storeId: string; userId: string } | { ok: false; error: string } {
  if (ctx.mode !== "CLOUD") return { ok: false, error: "本机数据导入仅支持云端模式" };
  if (!ctx.userId || !ctx.storeId) return { ok: false, error: "未登录或会话未绑定门店" };
  return { ok: true, storeId: ctx.storeId, userId: ctx.userId };
}

// ============ 校验：字段白名单 / 枚举白名单 / 类型 ============

const FIELD_TYPE_MAP = IMPORT_FIELD_TYPES as unknown as Record<string, Record<string, string>>;
const ENUM_FIELD_MAP = IMPORT_ENUM_FIELDS as unknown as Record<string, Record<string, string>>;
const ENUM_VALUE_MAP = IMPORT_ENUM_VALUES as unknown as Record<string, readonly string[]>;

function isPlainObject(value: unknown): value is Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 行校验与清洗（导出供单测）：
 * - 只允许 schema 声明的标量字段，未知字段直接拒绝；
 * - 枚举字段必须在 schema 枚举值白名单内（防脏值导致 where:{status} 静默漏数）；
 * - 按标量类型做基础类型检查；
 * - storeId 强制覆盖为目标门店（服务端会话注入，不信本机库中的值）。
 */
export function validateImportRow(
  table: string,
  row: unknown,
  targetStoreId: string,
  allowedFields?: readonly string[]
): { ok: true; row: Row } | { ok: false; error: string } {
  if (!isPlainObject(row)) return { ok: false, error: `表 ${table} 存在非对象数据行` };
  const fields = FIELD_TYPE_MAP[table];
  if (!fields) return { ok: false, error: `未知数据表：${table}` };
  const allowed = new Set<string>(allowedFields ?? Object.keys(fields));
  const enumFields = ENUM_FIELD_MAP[table] ?? {};
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (!allowed.has(key)) {
      return { ok: false, error: `表 ${table} 存在不允许的字段：${key}` };
    }
    const type = fields[key];
    if (type === undefined) return { ok: false, error: `表 ${table} 存在未知字段：${key}` };
    if (value === null) {
      out[key] = null;
      continue;
    }
    if (value === undefined) continue;
    if (type === "string") {
      if (typeof value !== "string") return { ok: false, error: `表 ${table}.${key} 应为字符串` };
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { ok: false, error: `表 ${table}.${key} 应为数字` };
      }
    } else if (type === "boolean") {
      if (typeof value !== "boolean") return { ok: false, error: `表 ${table}.${key} 应为布尔值` };
    } else if (type === "unknown") {
      if (typeof value === "function" || typeof value === "symbol") {
        return { ok: false, error: `表 ${table}.${key} 数据格式非法` };
      }
    }
    const enumType = enumFields[key];
    if (enumType) {
      const allowedValues = ENUM_VALUE_MAP[enumType] ?? [];
      if (typeof value !== "string" || !allowedValues.includes(value)) {
        return {
          ok: false,
          error: `表 ${table}.${key} 枚举值非法：${String(value)}`,
        };
      }
    }
    out[key] = value;
  }
  out.storeId = targetStoreId;
  return { ok: true, row: out };
}

function metricsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => String(a[k]) === String(b[k]));
}

// ============ 请求校验 schema ============

const metricInt = z.number().int().min(0);
const metricDecimal = z.string().regex(/^-?\d+$/);
const metricsSchema = z.object({
  memberCount: metricInt,
  petCount: metricInt,
  orderCount: metricInt,
  productCount: metricInt,
  productStockSum: metricInt,
  batchQuantitySum: metricInt,
  packageCount: metricInt,
  couponCount: metricInt,
  boardingCount: metricInt,
  boardingInHouseCount: metricInt,
  stockLogCount: metricInt,
  expenseCount: metricInt,
  orderActualCents: metricDecimal,
  orderRefundedCents: metricDecimal,
  paymentCents: metricDecimal,
  memberBalanceCents: metricDecimal,
  memberGiftBalanceCents: metricDecimal,
  balanceLogAmountSum: metricDecimal,
  expenseCents: metricDecimal,
});

const manifestSchema = z.object({
  schemaVersion: z.number().int(),
  sourceStoreId: z.string().max(64).nullable(),
  localStoreName: z.string().min(1).max(50),
  localStorePhone: z.string().max(30).nullable(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  totalChunks: z.number().int().min(1).max(IMPORT_MAX_CHUNKS),
  totalChars: z.number().int().min(0).max(IMPORT_MAX_TOTAL_CHARS),
  tables: z.array(z.object({ table: z.string(), rows: z.number().int().min(0) })).length(IMPORT_TABLES.length),
  metrics: metricsSchema,
  exportedAt: z.string().min(1),
});

const startArgsSchema = z.object({
  importId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  manifest: manifestSchema,
});

const chunkArgsSchema = z.object({
  importId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  seq: z.number().int().min(0),
  data: z.string().min(2).max(IMPORT_CHUNK_MAX_CHARS + 1024),
});

const commitArgsSchema = z.object({
  importId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
});

// ============ 门店空店 / 已导入校验 ============

async function readBlockers(
  storeId: string
): Promise<{ blockers: string[]; importedAt: string | null }> {
  const audit = (await prisma.auditLog.findFirst({
    where: { storeId, action: "LOCAL_IMPORT" },
    orderBy: { createdAt: "desc" },
  })) as { createdAt?: Date | string } | null;
  const blockers: string[] = [];
  if (audit) {
    blockers.push("该门店已导入过本机数据，不能重复导入");
  }
  const tables = [...IMPORT_TABLES, "Reminder"] as const;
  const counts = await Promise.all(tables.map((t) => dbDel(t).count()));
  const nonEmpty = tables.filter((_, i) => (counts[i] ?? 0) > 0);
  if (nonEmpty.length > 0) {
    blockers.push(
      `目标门店已有业务数据（${nonEmpty.slice(0, 3).join("、")}${nonEmpty.length > 3 ? " 等" : ""}），仅支持导入到刚注册的空门店`
    );
  }
  return {
    blockers,
    importedAt: audit ? new Date(audit.createdAt as string | Date).toISOString() : null,
  };
}

/** 行锁 Store：串行化同一门店的 start / commit，避免并发导入 */
async function lockStore(storeId: string): Promise<{ id: string; name: string } | null> {
  const store = await prisma.store.findUnique({ where: { id: storeId } });
  if (!store || store.status !== "ACTIVE") return null;
  // 空更新只为拿到 PG 行锁（SQLite 下同样串行化写事务）
  await prisma.store.update({ where: { id: storeId }, data: { updatedAt: new Date() } });
  return { id: store.id, name: store.name };
}

async function cleanupStoreJobs(storeId: string): Promise<void> {
  await dbDel("LocalImportChunk").deleteMany({ where: { storeId } });
  await dbDel("LocalImportJob").deleteMany({ where: { storeId } });
}

// ============ 信道 handler ============

export async function precheck(_args: unknown, ctx: Ctx): Promise<TenantImportPrecheckResult> {
  const session = requireCloudSession(ctx);
  if (!session.ok) return session;
  try {
    const store = await prisma.store.findUnique({ where: { id: session.storeId } });
    if (!store || store.status !== "ACTIVE") return { ok: false, error: "门店不存在或已停用" };
    const { blockers, importedAt } = await readBlockers(session.storeId);
    const job = (await dbDel("LocalImportJob").findFirst({
      where: { storeId: session.storeId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    })) as { id?: string } | null;
    return {
      ok: true,
      storeId: store.id,
      storeName: store.name,
      empty: !blockers.some((b) => b.includes("已有业务数据")),
      imported: Boolean(importedAt),
      importedAt,
      busy: Boolean(job),
      blockers,
    };
  } catch (e) {
    return { ok: false, error: `预检失败：${errText(e)}` };
  }
}

export async function start(
  args: unknown,
  ctx: Ctx
): Promise<TenantImportStartResult> {
  const session = requireCloudSession(ctx);
  if (!session.ok) return session;
  const parsed = startArgsSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: `导入参数非法：${parsed.error.issues[0]?.message ?? "格式错误"}` };
  }
  const { importId, manifest } = parsed.data as { importId: string; manifest: TenantImportManifest };

  if (manifest.schemaVersion !== IMPORT_SCHEMA_VERSION) {
    return { ok: false, error: "本机数据版本与当前客户端不一致，请升级应用后重试" };
  }
  const tableNames = manifest.tables.map((t) => t.table);
  if (
    tableNames.length !== IMPORT_TABLES.length ||
    tableNames.some((name, i) => name !== IMPORT_TABLES[i])
  ) {
    return { ok: false, error: "导入清单与协议不一致" };
  }
  if (manifest.settings) {
    for (const key of Object.keys(manifest.settings)) {
      if (!IMPORT_SETTINGS_FIELDS.includes(key as (typeof IMPORT_SETTINGS_FIELDS)[number])) {
        return { ok: false, error: `设置字段不允许导入：${key}` };
      }
    }
    const checked = validateImportRow(
      "StoreSettings",
      manifest.settings,
      session.storeId,
      IMPORT_SETTINGS_FIELDS
    );
    if (!checked.ok) return { ok: false, error: checked.error };
  }
  if (manifest.tables.every((t) => t.rows === 0)) {
    return { ok: false, error: "导入清单为空，没有可导入的数据" };
  }

  try {
    const store = await lockStore(session.storeId);
    if (!store) return { ok: false, error: "门店不存在或已停用" };
    const { blockers } = await readBlockers(session.storeId);
    if (blockers.length > 0) return { ok: false, error: blockers[0] };

    // 清理该门店的历史暂存（失败的旧会话/过期分片），同一门店同时只保留一个导入会话
    await cleanupStoreJobs(session.storeId);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + IMPORT_JOB_TTL_MS);
    await dbDel("LocalImportJob").create({
      data: {
        id: importId,
        storeId: session.storeId,
        userId: session.userId,
        status: "STAGING",
        sourceStoreId: manifest.sourceStoreId,
        manifest,
        totalChunks: manifest.totalChunks,
        totalChars: manifest.totalChars,
        createdAt: now,
        expiresAt,
      },
    });
    return { ok: true, importId, expiresAt: expiresAt.toISOString() };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") return { ok: false, error: "导入会话冲突，请重新开始" };
    return { ok: false, error: `创建导入会话失败：${errText(e)}` };
  }
}

export async function uploadChunk(
  args: unknown,
  ctx: Ctx
): Promise<TenantImportChunkResult> {
  const session = requireCloudSession(ctx);
  if (!session.ok) return session;
  const parsed = chunkArgsSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: `分片参数非法：${parsed.error.issues[0]?.message ?? "格式错误"}` };
  }
  const { importId, seq, data } = parsed.data;
  let parsedChunk: { table?: unknown; rows?: unknown };
  try {
    parsedChunk = JSON.parse(data) as { table?: unknown; rows?: unknown };
  } catch {
    return { ok: false, error: `分片 ${seq} 不是合法 JSON` };
  }
  if (
    !parsedChunk ||
    typeof parsedChunk.table !== "string" ||
    !IMPORT_TABLE_SET.has(parsedChunk.table) ||
    !Array.isArray(parsedChunk.rows)
  ) {
    return { ok: false, error: `分片 ${seq} 数据格式非法` };
  }

  try {
    const job = await dbDel("LocalImportJob").findFirst({ where: { id: importId } });
    if (!job) return { ok: false, error: "导入会话不存在或已过期，请重新开始" };
    if (job.status !== "STAGING") return { ok: false, error: "导入会话状态异常，请重新开始" };
    if (job.expiresAt instanceof Date && job.expiresAt.getTime() <= Date.now()) {
      return { ok: false, error: "导入会话已过期，请重新开始" };
    }
    if (seq >= Number(job.totalChunks)) return { ok: false, error: "分片序号超出范围" };

    const existing = await dbDel("LocalImportChunk").findFirst({
      where: { jobId: importId, seq },
    });
    if (existing) {
      await dbDel("LocalImportChunk").updateMany({
        where: { jobId: importId, seq },
        data: { data },
      });
    } else {
      await dbDel("LocalImportChunk").create({
        data: { jobId: importId, storeId: session.storeId, seq, data },
      });
    }
    return { ok: true, seq };
  } catch (e) {
    return { ok: false, error: `分片保存失败：${errText(e)}` };
  }
}

export async function commit(
  args: unknown,
  ctx: Ctx
): Promise<TenantImportCommitResult> {
  const session = requireCloudSession(ctx);
  if (!session.ok) return session;
  const parsed = commitArgsSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: `提交参数非法：${parsed.error.issues[0]?.message ?? "格式错误"}` };
  }
  const { importId } = parsed.data;

  const job = (await dbDel("LocalImportJob").findFirst({ where: { id: importId } })) as
    | (Row & { manifest: TenantImportManifest; totalChunks: number })
    | null;
  if (!job) {
    const { importedAt } = await readBlockers(session.storeId);
    return {
      ok: false,
      error: importedAt ? "该门店已导入过本机数据，不能重复导入" : "导入会话不存在或已过期，请重新开始",
    };
  }
  if (job.status !== "STAGING") return { ok: false, error: "导入会话状态异常，请重新开始" };
  if (job.expiresAt instanceof Date && job.expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: "导入会话已过期，请重新开始" };
  }
  const manifest = job.manifest;

  // 1) 取齐分片并按表聚合
  const chunkRows = (await dbDel("LocalImportChunk").findMany({
    where: { jobId: importId },
    orderBy: { seq: "asc" },
  })) as Array<{ seq: number; data: string }>;
  if (chunkRows.length !== Number(job.totalChunks)) {
    return { ok: false, error: `分片不完整（已上传 ${chunkRows.length}/${job.totalChunks}）` };
  }
  chunkRows.forEach((c, i) => {
    if (Number(c.seq) !== i) throw new Error("分片序号不连续");
  });

  const rawByTable: Record<string, Row[]> = {};
  for (const c of chunkRows) {
    const p = JSON.parse(c.data) as { table: string; rows: Row[] };
    (rawByTable[p.table] ??= []).push(...p.rows);
  }

  // 2) 行数对账 + 逐行校验清洗
  const sanitized: ImportRowsByTable = {};
  for (const item of manifest.tables) {
    const rows = rawByTable[item.table] ?? [];
    if (rows.length !== item.rows) {
      return {
        ok: false,
        error: `表 ${item.table} 行数不一致（清单 ${item.rows}，实际 ${rows.length}）`,
      };
    }
    const out: Row[] = [];
    for (let i = 0; i < rows.length; i++) {
      const checked = validateImportRow(item.table, rows[i], session.storeId);
      if (!checked.ok) return { ok: false, error: `${checked.error}（第 ${i + 1} 行）` };
      out.push(checked.row);
    }
    sanitized[item.table] = out;
  }
  // 不允许出现清单之外的表数据
  for (const table of Object.keys(rawByTable)) {
    if (!IMPORT_TABLE_SET.has(table)) return { ok: false, error: `分片包含未知数据表：${table}` };
  }

  // 3) 汇总指标必须与清单一致（防传输损坏/篡改）
  const metrics = computeImportMetrics(sanitized);
  if (!metricsEqual(metrics as unknown as Record<string, unknown>, manifest.metrics as unknown as Record<string, unknown>)) {
    return { ok: false, error: "数据汇总校验不一致，导入已取消" };
  }

  let settingsData: Row | null = null;
  if (manifest.settings) {
    const checked = validateImportRow(
      "StoreSettings",
      manifest.settings,
      session.storeId,
      IMPORT_SETTINGS_FIELDS
    );
    if (!checked.ok) return { ok: false, error: checked.error };
    settingsData = checked.row;
    if (typeof settingsData.storeName !== "string" || !settingsData.storeName.trim()) {
      settingsData.storeName = manifest.localStoreName;
    }
  }

  // 4) 写入阶段：校验失败已全部前置；此后任何错误必须抛出，由外层事务整体回滚
  const importedAt = new Date();
  try {
    const store = await lockStore(session.storeId);
    if (!store) return { ok: false, error: "门店不存在或已停用" };

    const { blockers } = await readBlockers(session.storeId);
    if (blockers.length > 0) return { ok: false, error: blockers[0] };

    for (const table of IMPORT_TABLES) {
      const rows = sanitized[table] ?? [];
      if (rows.length === 0) continue;
      for (let i = 0; i < rows.length; i += WRITE_BATCH_SIZE) {
        const batch = rows.slice(i, i + WRITE_BATCH_SIZE);
        const res = await dbDel(table).createMany({ data: batch });
        if (res.count !== batch.length) {
          throw new Error(`表 ${table} 写入行数不符（${res.count}/${batch.length}）`);
        }
      }
    }

    // StoreSettings：原地更新（云端注册时已建单例行；租户代理会丢弃 id 并注入 storeId）
    const settingsPayload = settingsData ?? {
      storeName: manifest.localStoreName,
      phone: manifest.localStorePhone,
    };
    await dbDel("StoreSettings").upsert({
      where: { id: 1 },
      update: settingsPayload,
      create: settingsPayload,
    });

    // 门店展示名同步为本机门店名（Q-2 最稳妥：升级后各入口名称一致）
    const nextStoreName = String(settingsPayload.storeName ?? manifest.localStoreName).trim();
    if (nextStoreName) {
      await prisma.store.update({ where: { id: session.storeId }, data: { name: nextStoreName } });
    }

    await dbDel("AuditLog").create({
      data: {
        storeId: session.storeId,
        actorUserId: session.userId,
        action: "LOCAL_IMPORT",
        target: session.storeId,
        detail: {
          importId,
          sourceStoreId: manifest.sourceStoreId,
          localStoreName: manifest.localStoreName,
          tables: manifest.tables,
          metrics,
        },
        createdAt: importedAt,
      },
    });

    await cleanupStoreJobs(session.storeId);

    // 迁移完成即吊销该门店的升级设备凭据（一台本机一次性导入，之后只能重新登录云端使用）
    await prisma.upgradeDeviceKey.updateMany({
      where: { storeId: session.storeId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    // 提醒为派生数据：不导入旧 Reminder（避免全局唯一 refKey 冲突），按导入后数据幂等重建
    const scan = await scanReminders(new Date());

    const tables: ImportTableCount[] = manifest.tables.map((t) => ({ ...t }));
    return {
      ok: true,
      importedAt: importedAt.toISOString(),
      metrics,
      tables,
      reminderCreated: scan.created,
    };
  } catch (e) {
    // 抛出让 HTTP/IPC 外层事务整体回滚，绝不留下半成品业务数据
    throw new Error(`导入写入失败：${errText(e)}`);
  }
}

/** 测试辅助：清空某门店的导入暂存 */
export async function _cleanupStoreJobs(storeId: string): Promise<void> {
  await cleanupStoreJobs(storeId);
}
