// 审计日志查询 handler（系统设置 · 门店与账号 · 审计日志）。
// AuditLog 属于租户管理类表（不走 tenantScopedPrisma 自动注入），查询必须显式带会话 storeId，
// 前端请求体中的 storeId 一律忽略；actorName / targetLabel 由服务端按当前门店记录解析。
import { getPrisma } from "./runtime";
import type { Ctx } from "../src/ipc";
import type { AuditLogFilter, AuditLogListResult, AuditLogView } from "@/lib/contract/audit";
import {
  auditActionLabel,
  auditSummary,
  lossAlertKindLabel,
  maskAuditPhone,
} from "@/lib/audit-log";

const DEFAULT_DAYS = 7;
const MAX_DAYS = 365;
const DEFAULT_TAKE = 20;
const MAX_TAKE = 100;
/** 单次查询扫描上限：审计事件量级低，避免关键词过滤在库外全量加载 */
const MAX_SCAN = 2000;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? Math.floor(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function resolveTargetLabel(
  action: string,
  target: string,
  storeId: string,
  storeName: string | null,
  userNames: Map<string, string>
): string | null {
  const value = target.trim();
  if (!value) return null;
  if (action === "LOSS_ALERT") return lossAlertKindLabel(value);
  if (value === storeId) return storeName || "当前门店";
  const userName = userNames.get(value);
  if (userName) return userName;
  return maskAuditPhone(value);
}

export async function listAuditLogs(
  args: AuditLogFilter | undefined,
  ctx: Ctx
): Promise<AuditLogListResult> {
  if (!ctx.userId) throw new Error("未登录");
  if (!ctx.storeId) throw new Error("缺少租户上下文：请重新登录");
  const storeId = ctx.storeId;

  const days = clampInt(args?.days, DEFAULT_DAYS, 1, MAX_DAYS);
  const take = clampInt(args?.take, DEFAULT_TAKE, 1, MAX_TAKE);
  const skip = clampInt(args?.skip, 0, 0, Number.MAX_SAFE_INTEGER);
  const keyword = (args?.keyword ?? "").trim().slice(0, 60).toLowerCase();

  const db = getPrisma();
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await db.auditLog.findMany({
    where: { storeId, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: MAX_SCAN,
    select: {
      id: true,
      actorUserId: true,
      action: true,
      target: true,
      detail: true,
      createdAt: true,
    },
  });

  const store = await db.store.findUnique({ where: { id: storeId }, select: { name: true } });

  // 解析操作人与目标用户姓名：仅查询本店审计记录中出现的 ID，不跨店枚举用户
  const relatedUserIds = new Set<string>();
  for (const row of rows) {
    if (row.actorUserId && row.actorUserId !== "system") relatedUserIds.add(row.actorUserId);
    if (row.target && row.target !== storeId) relatedUserIds.add(row.target);
  }
  const users = relatedUserIds.size
    ? await db.user.findMany({
        where: { id: { in: [...relatedUserIds] } },
        select: { id: true, name: true },
      })
    : [];
  const userNames = new Map(users.map((user) => [user.id, user.name]));

  const views: AuditLogView[] = rows.map((row) => ({
    id: row.id,
    actorName:
      row.actorUserId === "system"
        ? "系统"
        : userNames.get(row.actorUserId) ?? "未知用户",
    action: row.action,
    actionLabel: auditActionLabel(row.action),
    targetLabel: resolveTargetLabel(
      row.action,
      row.target ?? "",
      storeId,
      store?.name ?? null,
      userNames
    ),
    summary: auditSummary(row.action, row.detail),
    createdAt: row.createdAt.toISOString(),
  }));

  const filtered = keyword
    ? views.filter((view) =>
        [view.action, view.actionLabel, view.actorName, view.targetLabel ?? "", view.summary ?? ""].some(
          (text) => text.toLowerCase().includes(keyword)
        )
      )
    : views;

  return { logs: filtered.slice(skip, skip + take), total: filtered.length };
}
