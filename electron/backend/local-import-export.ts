// 桌面端「单机数据导入云端」本机侧：只读扫描本机 SQLite，生成本机数据摘要与分片快照。
// 仅 Electron 主进程运行（通过本机 IPC 信道，云端 HTTP 拒绝这些信道）；不修改任何业务数据，
// 导入成功后只在 userData/config.json 写一次性标记 localImport（非破坏，本机数据保留为历史副本）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getPrisma, getRuntime } from "./runtime";
import { readConfig } from "./local-bind";
import { LOCAL_STORE_ID } from "@/lib/tenant-db";
import type { Ctx } from "../src/ipc";
import {
  IMPORT_CHUNK_MAX_CHARS,
  IMPORT_JOB_TTL_MS,
  IMPORT_MAX_CHUNKS,
  IMPORT_MAX_TOTAL_CHARS,
  IMPORT_SCHEMA_VERSION,
  IMPORT_SETTINGS_FIELDS,
  IMPORT_TABLES,
  UPGRADE_KEY_FILE,
  computeImportMetrics,
  type ImportRowsByTable,
  type ImportTableName,
  type LocalImportBeginResult,
  type LocalImportChunkResult,
  type LocalImportFinishResult,
  type LocalImportMark,
  type LocalImportStatus,
  type TenantImportManifest,
} from "@/lib/contract/tenant-import";

type Row = Record<string, unknown>;

const delegateOf = (table: string): string => table.charAt(0).toLowerCase() + table.slice(1);

/** 把 Prisma 返回值归一为可 JSON 传输的纯值：Date→ISO、Decimal→字符串、对象/数组递归 */
export function normalizeExportValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeExportValue);
  if (typeof value === "object") {
    const maybeDecimal = value as { toFixed?: unknown; toNumber?: unknown };
    if (typeof maybeDecimal.toFixed === "function" && typeof maybeDecimal.toNumber === "function") {
      return String(value);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeExportValue(v);
    }
    return out;
  }
  return value;
}

type LocalSource = {
  storeId: string;
  binding: { userId: string; storeId: string } | null;
};

/** 本机业务数据所在租户：已做本机绑定则用绑定门店 ID，否则为 local-store */
export function resolveLocalSource(): LocalSource {
  const binding = readConfig().localBinding as { userId?: string; storeId?: string } | undefined;
  const valid =
    binding?.userId && binding?.storeId
      ? { userId: binding.userId, storeId: binding.storeId }
      : null;
  return { storeId: valid?.storeId ?? LOCAL_STORE_ID, binding: valid };
}

function readLocalImportMark(): LocalImportMark | null {
  const mark = readConfig().localImport as Partial<LocalImportMark> | undefined;
  if (!mark?.storeId || !mark?.at) return null;
  return {
    storeId: mark.storeId,
    storeName: typeof mark.storeName === "string" ? mark.storeName : "",
    at: mark.at,
    importId: typeof mark.importId === "string" ? mark.importId : "",
  };
}

function writeLocalImportMark(mark: LocalImportMark): void {
  const configFile = getRuntime().config.configFile;
  if (!configFile) throw new Error("本地配置路径未初始化");
  const cfg = readConfig();
  cfg.localImport = mark;
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), "utf8");
}

/** 本机是否有值得导入的业务数据（仅系统设置行不算数据） */
const DATA_PROBE_TABLES = [
  "Staff",
  "Service",
  "Product",
  "Member",
  "Pet",
  "Order",
  "Package",
  "Boarding",
  "Appointment",
  "Expense",
  "Coupon",
] as const;

export async function getLocalImportStatus(): Promise<LocalImportStatus> {
  try {
    const db = getPrisma();
    const { storeId, binding } = resolveLocalSource();
    const settings = await db.storeSettings.findFirst({ where: { storeId } });
    const count = async (table: (typeof IMPORT_TABLES)[number]) =>
      (db as unknown as Record<string, { count: (a: unknown) => Promise<number> }>)[
        delegateOf(table)
      ].count({ where: { storeId } });

    const [members, pets, orders, products, ...probe] = await Promise.all([
      count("Member"),
      count("Pet"),
      count("Order"),
      count("Product"),
      ...DATA_PROBE_TABLES.map((t) => count(t)),
    ]);
    const hasData = probe.some((n) => n > 0);
    return {
      ok: true,
      available: true,
      hasData,
      localStoreName: settings?.storeName ?? null,
      localBinding: binding,
      imported: readLocalImportMark(),
      counts: { members, pets, orders, products },
    };
  } catch (e) {
    return {
      ok: true,
      available: false,
      reason: e instanceof Error ? e.message : "本机数据不可读取",
      hasData: false,
      localStoreName: null,
      localBinding: null,
      imported: readLocalImportMark(),
      counts: { members: 0, pets: 0, orders: 0, products: 0 },
    };
  }
}

type Snapshot = {
  manifest: TenantImportManifest;
  chunks: string[];
};

/** 读取本机全部业务表并按表依赖序生成分片（纯数据操作，便于测试复用） */
export async function buildLocalSnapshot(): Promise<Snapshot> {
  const db = getPrisma();
  const { storeId, binding } = resolveLocalSource();
  const rowsByTable: ImportRowsByTable = {};

  for (const table of IMPORT_TABLES) {
    const delegate = (db as unknown as Record<string, { findMany: (a: unknown) => Promise<Row[]> }>)[
      delegateOf(table)
    ];
    const rows = await delegate.findMany({ where: { storeId } });
    rowsByTable[table] = rows.map((row) => normalizeExportValue(row) as Row);
  }

  const settings = await db.storeSettings.findFirst({ where: { storeId } });
  const settingsPayload: Record<string, unknown> | null = settings
    ? Object.fromEntries(
        IMPORT_SETTINGS_FIELDS.flatMap((field) =>
          field in settings
            ? [[field, normalizeExportValue((settings as unknown as Record<string, unknown>)[field])]]
            : []
        )
      )
    : null;
  const chunks: string[] = [];
  let totalChars = 0;
  const chunkBudget = IMPORT_CHUNK_MAX_CHARS - 256; // 预留 JSON 外壳 `{"table":"...","rows":[]}` 余量

  for (const table of IMPORT_TABLES) {
    const rows = rowsByTable[table] ?? [];
    if (rows.length === 0) continue;
    let batch: Row[] = [];
    let batchChars = 0;
    const flush = () => {
      if (batch.length === 0) return;
      const data = JSON.stringify({ table, rows: batch });
      chunks.push(data);
      totalChars += data.length;
      batch = [];
      batchChars = 0;
    };
    for (const row of rows) {
      const rowJson = JSON.stringify(row);
      if (rowJson.length > chunkBudget) {
        throw new Error(`表 ${table} 存在单行数据过大（${rowJson.length} 字符），无法导入`);
      }
      if (batch.length > 0 && batchChars + rowJson.length + 1 > chunkBudget) flush();
      batch.push(row);
      batchChars += rowJson.length + 1;
    }
    flush();
  }

  if (chunks.length > IMPORT_MAX_CHUNKS) {
    throw new Error(`数据分片数超过上限（${chunks.length}/${IMPORT_MAX_CHUNKS}）`);
  }
  if (totalChars > IMPORT_MAX_TOTAL_CHARS) {
    throw new Error("本机数据超过单次导入容量上限（256MB）");
  }

  const manifest: TenantImportManifest = {
    schemaVersion: IMPORT_SCHEMA_VERSION,
    sourceStoreId: binding ? binding.storeId : LOCAL_STORE_ID,
    localStoreName: (settings?.storeName ?? "").trim() || "本机门店",
    localStorePhone: settings?.phone ?? null,
    settings: settingsPayload,
    totalChunks: chunks.length,
    totalChars,
    tables: IMPORT_TABLES.map((table) => ({
      table: table as ImportTableName,
      rows: rowsByTable[table]?.length ?? 0,
    })),
    metrics: computeImportMetrics(rowsByTable),
    exportedAt: new Date().toISOString(),
  };
  return { manifest, chunks };
}

// ===== 导出会话：begin 时一次性生成全部分片缓存在主进程内存，按 seq 取片，finish 清理 =====
type ExportSession = { chunks: string[]; manifest: TenantImportManifest; createdAt: number };
const sessions = new Map<string, ExportSession>();

function cleanupExpiredSessions(now = Date.now()): void {
  for (const [id, s] of sessions) {
    if (now - s.createdAt > IMPORT_JOB_TTL_MS) sessions.delete(id);
  }
}

export async function localImportBegin(
  args: { targetStoreId?: string } | undefined,
  _ctx?: Ctx
): Promise<LocalImportBeginResult> {
  cleanupExpiredSessions();
  const targetStoreId = (args?.targetStoreId ?? "").trim();
  if (!targetStoreId) return { ok: false, error: "缺少目标门店" };

  const status = await getLocalImportStatus();
  if (!status.ok) return status;
  if (!status.available) return { ok: false, error: status.reason ?? "本机数据不可读取" };
  if (status.imported) return { ok: false, error: "本机数据已导入到云端，不能重复导入" };
  if (!status.hasData) return { ok: false, error: "本机没有可导入的业务数据" };
  if (status.localBinding && status.localBinding.storeId !== targetStoreId) {
    return { ok: false, error: "本机已绑定其他门店，不能导入到当前门店" };
  }

  try {
    const { manifest, chunks } = await buildLocalSnapshot();
    const importId = crypto.randomUUID();
    sessions.set(importId, { chunks, manifest, createdAt: Date.now() });
    return { ok: true, importId, manifest };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "本机数据快照生成失败" };
  }
}

export async function localImportChunk(
  args: { importId?: string; seq?: number } | undefined,
  _ctx?: Ctx
): Promise<LocalImportChunkResult> {
  cleanupExpiredSessions();
  const importId = (args?.importId ?? "").trim();
  const seq = args?.seq;
  if (!importId || typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) {
    return { ok: false, error: "分片参数非法" };
  }
  const session = sessions.get(importId);
  if (!session) return { ok: false, error: "本机导出会话不存在或已过期，请重新开始" };
  const data = session.chunks[seq];
  if (data === undefined) return { ok: false, error: "分片序号超出范围" };
  return { ok: true, seq, data };
}

export async function localImportFinish(
  args:
    | { importId?: string; ok?: boolean; targetStoreId?: string; storeName?: string }
    | undefined,
  _ctx?: Ctx
): Promise<LocalImportFinishResult> {
  const importId = (args?.importId ?? "").trim();
  if (importId) sessions.delete(importId);
  if (!args?.ok) return { ok: true };
  const storeId = (args.targetStoreId ?? "").trim();
  const storeName = (args.storeName ?? "").trim();
  if (!storeId) return { ok: false, error: "缺少目标门店信息，无法写入本机导入标记" };
  try {
    writeLocalImportMark({
      storeId,
      storeName,
      at: new Date().toISOString(),
      importId,
    });
    // 迁移成功即清理本机升级设备凭据（云端已在提交事务内吊销，本机不再保留）
    const configFile = getRuntime().config.configFile;
    if (configFile) {
      try {
        fs.rmSync(path.join(path.dirname(configFile), UPGRADE_KEY_FILE), { force: true });
      } catch {
        // ignore
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "写入本机导入标记失败" };
  }
}

/** 测试辅助：清空导出会话缓存 */
export function _resetLocalImportSessions(): void {
  sessions.clear();
}
