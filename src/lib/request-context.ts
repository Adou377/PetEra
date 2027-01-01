// 请求级租户上下文：服务端统一注入，禁止前端传参指定 storeId。
// 本地 IPC（Electron 主进程）与远程 HTTP API（P3）共用同一套上下文与数据访问入口，
// 保证业务口径在两种传输下完全一致。
//
// P0 阶段：建立基础设施并接入 IPC dispatcher；单机模式 storeId 为 null（P1 完成后由会话强制注入）。
// P1 阶段：所有业务 handler 通过 requireStoreId() / tenantWhere() 访问数据，禁止裸查。
import { AsyncLocalStorage } from "node:async_hooks";

export type RequestMode = "LOCAL" | "CLOUD";

export type TenantContext = {
  /** 服务端从会话解析的用户 ID，不由客户端指定 */
  userId: string | null;
  /** 服务端从会话解析的租户 ID；单机模式在 P1 完成后同样绑定唯一租户 */
  storeId: string | null;
  /** 传输/运行模式：LOCAL=本地库 IPC，CLOUD=云端 HTTP */
  mode: RequestMode;
  /** 请求信封携带的会话 token（供 auth 类 handler 读取） */
  token?: string;
  /** 资金类写操作的幂等键（P3 启用） */
  opId?: string;
  /** 客户端 IP（HTTP 层按可信代理解析注入，用于短信 IP 频控；IPC 无此字段） */
  clientIp?: string;
  /**
   * 当前 HTTP 请求绑定的 PG 事务客户端：事务首句已执行 set_config('app.store_id', ..., true)。
   * 业务 handler 通过上下文取同一事务，保证 RLS 上下文与查询落在同一数据库连接上。
   */
  tx?: unknown;
};

const storage = new AsyncLocalStorage<TenantContext>();

/** 在给定租户上下文中执行 handler；IPC 与 HTTP 入口都必须经过此函数 */
export function runWithRequestContext<T>(ctx: TenantContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** 读取当前请求上下文；无上下文返回 null */
export function getRequestContext(): TenantContext | null {
  return storage.getStore() ?? null;
}

/**
 * 强制获取当前租户 ID。
 * 缺上下文时抛错而非回退到默认门店，避免静默串店。
 */
export function requireStoreId(): string {
  const ctx = storage.getStore();
  if (!ctx?.storeId) {
    throw new Error("缺少租户上下文：storeId 必须由服务端会话注入");
  }
  return ctx.storeId;
}

/**
 * 构造强制带 storeId 的 Prisma where 片段。
 * 即使调用方意外传入 storeId，也会被服务端会话值覆盖，前端伪造无效。
 */
export function tenantWhere<T extends object>(where: T): T & { storeId: string } {
  return { ...where, storeId: requireStoreId() };
}
