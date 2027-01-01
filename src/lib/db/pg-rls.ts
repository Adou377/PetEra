// PostgreSQL RLS 上下文注入：与 src/lib/tenant-db.ts 应用层强制注入形成双保险。
//
// 联网版（P3 HTTP API）必须使用非表所有者、NOBYPASSRLS 的数据库角色（如 petera_app）
// 连接，且每个请求事务内通过 SET LOCAL app.store_id 绑定会话租户。
// 未设置 app.store_id 时，RLS 策略默认拒绝所有行（NULL 视为 false）。
import { requireStoreId, runWithRequestContext, type TenantContext } from "../request-context";

/** 在事务内绑定当前请求的租户 ID；事务结束自动失效（SET LOCAL） */
export async function withPgRlsContext(
  tx: { $queryRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown> },
  storeId: string = requireStoreId()
): Promise<void> {
  if (!storeId) throw new Error("缺少租户上下文：storeId 必须由服务端会话注入");
  // set_config 第二参数为 true 表示 local（仅当前事务），避免连接池串租户；$1 为 PG 原生占位符
  try {
    await tx.$queryRawUnsafe("SELECT set_config('app.store_id', $1, true)", storeId);
  } catch (e) {
    // 桌面 SQLite / SQLite 单测路径没有 PG set_config：跳过 RLS 绑定，不吞掉其他数据库错误
    if (/no such function:\s*set_config/i.test(String(e))) return;
    throw e;
  }
}

/**
 * 把已开启的 PG 事务客户端包装为兼容 prisma.$transaction 的形态：
 * - 数组形式直接并发执行（各 Promise 已绑定外层 tx，任一失败由外层事务整体回滚）；
 * - 回调形式复用外层 tx，避免 Prisma「交互事务不可嵌套」限制。
 * wrapTx 用于给租户包装层注入 storeId。
 */
export function asTransactionClient<T extends object>(
  tx: T,
  wrapTx: (inner: T) => unknown = (inner) => inner
): T {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (arg: unknown) => {
          if (Array.isArray(arg)) return Promise.all(arg);
          if (typeof arg === "function") {
            return (arg as (inner: unknown) => unknown)(wrapTx(target));
          }
          return Reflect.get(target, prop, receiver);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * 把整次 HTTP 请求包在单个 PG 事务内并绑定租户 RLS 上下文：
 * - 首句 SET LOCAL app.store_id 保证后续所有查询在同一连接上受 RLS 策略约束；
 * - 事务客户端写入请求上下文，@/lib/prisma 与 getPrisma() 均复用该事务，
 *   避免连接池换连接导致 set_config 失效；
 * - 任一环节失败整体回滚，不会留下半成品业务数据。
 */
export async function runWithPgRls<T>(
  client: {
    $transaction: <R>(
      fn: (tx: { $queryRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown> }) => Promise<R>
    ) => Promise<R>;
  },
  ctx: TenantContext,
  storeId: string,
  fn: () => T | Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await withPgRlsContext(tx, storeId);
    return runWithRequestContext({ ...ctx, tx }, fn);
  });
}
