// 数据合规通道（P5-2）：租户/个人信息导出与删除，全部写 AuditLog。
// 删除操作不可逆，需调用方二次确认并由服务端校验最后一名 OWNER 保护。
import bcrypt from "bcryptjs";
import { getPrisma } from "./runtime";
import type { Ctx } from "../src/ipc";
import type { DeleteResult, ExportResult } from "@/lib/contract/compliance";

/** 租户内业务表（按子表优先顺序删除） */
const TENANT_TABLES = [
  "refundItem",
  "refundRecord",
  "paymentRecord",
  "orderItem",
  "order",
  "packageRedemption",
  "package",
  "packageItem",
  "packageType",
  "boarding",
  "appointment",
  "cage",
  "balanceLog",
  "cardRefundLog",
  "petVaccine",
  "dewormRecord",
  "pet",
  "member",
  "stockLog",
  "stocktakeItem",
  "stocktake",
  "productBatch",
  "productSku",
  "product",
  "productCategory",
  "brand",
  "supplier",
  "service",
  "serviceCategory",
  "reminder",
  "coupon",
  "couponTemplate",
  "expense",
  "commissionPeriodItem",
  "commissionPeriod",
  "staff",
  "storeSettings",
] as const;

function requireSession(ctx: Ctx): { userId: string; storeId: string } | null {
  if (!ctx.userId || !ctx.storeId) return null;
  return { userId: ctx.userId, storeId: ctx.storeId };
}

/** 导出当前租户全部业务数据（JSON），写 DATA_EXPORT 审计 */
export async function exportTenantData(_args: unknown, ctx: Ctx): Promise<ExportResult> {
  const session = requireSession(ctx);
  if (!session) return { ok: false, error: "未登录或会话未绑定门店" };
  const db = getPrisma();
  try {
    const data: Record<string, unknown> = {};
    for (const table of TENANT_TABLES) {
      const delegate = (db as unknown as Record<string, { findMany: (a: unknown) => Promise<unknown> }>)[table];
      if (!delegate) continue;
      data[table] = await delegate.findMany({ where: { storeId: session.storeId } });
    }
    const store = await db.store.findUnique({ where: { id: session.storeId } });
    data.store = store;
    await db.auditLog.create({
      data: {
        storeId: session.storeId,
        actorUserId: session.userId,
        action: "DATA_EXPORT",
        target: session.storeId,
        detail: { tables: TENANT_TABLES.length },
      },
    });
    return { ok: true, exportedAt: new Date().toISOString(), data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "数据导出失败" };
  }
}

/** 导出当前账号资料与所属门店列表，写 DATA_EXPORT 审计 */
export async function exportAccountData(_args: unknown, ctx: Ctx): Promise<ExportResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const db = getPrisma();
  const [user, memberships] = await Promise.all([
    db.user.findUnique({
      where: { id: ctx.userId },
      select: { id: true, name: true, phone: true, email: true, username: true, createdAt: true, active: true },
    }),
    db.storeMember.findMany({
      where: { userId: ctx.userId, status: "ACTIVE" },
      select: { storeId: true, role: true, acceptedAt: true },
    }),
  ]);
  const stores = await db.store.findMany({
    where: { id: { in: memberships.map((m) => m.storeId) } },
    select: { id: true, name: true },
  });
  if (ctx.storeId) {
    await db.auditLog.create({
      data: { storeId: ctx.storeId, actorUserId: ctx.userId, action: "ACCOUNT_EXPORT", target: ctx.userId },
    });
  }
  return { ok: true, exportedAt: new Date().toISOString(), data: { user, memberships, stores } };
}

/** 删除当前租户全部业务数据并将门店标记为 DELETED（不可逆） */
export async function deleteTenantData(
  args: { confirmStoreName?: string },
  ctx: Ctx
): Promise<DeleteResult> {
  const session = requireSession(ctx);
  if (!session) return { ok: false, error: "未登录或会话未绑定门店" };
  const db = getPrisma();
  const store = await db.store.findUnique({ where: { id: session.storeId } });
  if (!store) return { ok: false, error: "门店不存在" };
  if ((args?.confirmStoreName ?? "").trim() !== store.name) {
    return { ok: false, error: "请输入完整门店名称以确认删除" };
  }
  try {
    await db.$transaction(async (tx) => {
      for (const table of TENANT_TABLES) {
        const delegate = (tx as unknown as Record<string, { deleteMany: (a: unknown) => Promise<unknown> }>)[table];
        if (!delegate) continue;
        await delegate.deleteMany({ where: { storeId: session.storeId } });
      }
      // 单机导入暂存（任务与分片）不属于业务数据，门店删除时一并清理
      const importTables = tx as unknown as Record<
        string,
        { deleteMany: (a: unknown) => Promise<unknown> }
      >;
      await importTables.localImportChunk?.deleteMany({ where: { storeId: session.storeId } });
      await importTables.localImportJob?.deleteMany({ where: { storeId: session.storeId } });
      await tx.storeMember.deleteMany({ where: { storeId: session.storeId } });
      await tx.session.deleteMany({ where: { storeId: session.storeId } });
      await tx.store.update({ where: { id: session.storeId }, data: { status: "DELETED" } });
      await tx.auditLog.create({
        data: {
          storeId: session.storeId,
          actorUserId: session.userId,
          action: "DATA_DELETE",
          target: session.storeId,
          detail: { storeName: store.name },
        },
      });
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "门店数据删除失败" };
  }
}

/** 注销当前账号：若仍是某门店最后一名 OWNER 则拒绝；否则软停用并清理登录凭据与会话 */
export async function deleteAccountData(
  args: { confirmPassword?: string },
  ctx: Ctx
): Promise<DeleteResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const userId = ctx.userId;
  if (!args?.confirmPassword) return { ok: false, error: "请输入密码确认注销" };
  const db = getPrisma();
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "账号不存在" };
  const credential = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential" },
    select: { password: true },
  });
  if (!credential?.password || !(await bcrypt.compare(args.confirmPassword, credential.password))) {
    return { ok: false, error: "密码不正确" };
  }
  // 最后一名 OWNER 保护：任一门店仅剩该用户一名 ACTIVE OWNER 时拒绝
  const memberships = await db.storeMember.findMany({
    where: { userId, status: "ACTIVE", role: "OWNER" },
  });
  for (const m of memberships) {
    const activeOwners = await db.storeMember.count({
      where: { storeId: m.storeId, status: "ACTIVE", role: "OWNER" },
    });
    if (activeOwners <= 1) {
      return { ok: false, error: "你仍是门店唯一老板，请先邀请其他老板或删除门店数据后再注销" };
    }
  }
  await db.$transaction(async (tx) => {
    await tx.account.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.storeMember.updateMany({
      where: { userId, status: "ACTIVE" },
      data: { status: "REMOVED" },
    });
    await tx.user.update({ where: { id: userId }, data: { active: false, name: "已注销账号" } });
    if (ctx.storeId) {
      await tx.auditLog.create({
        data: { storeId: ctx.storeId, actorUserId: userId, action: "ACCOUNT_DELETE", target: userId },
      });
    }
  });
  return { ok: true };
}
