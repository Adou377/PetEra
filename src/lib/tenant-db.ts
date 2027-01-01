// 租户作用域数据访问层：所有业务表读写强制注入当前会话 storeId。
//
// 设计目的：单一拦截点覆盖 145 个 IPC/HTTP 信道与 8023 行既有业务 handler，
// 避免逐行改造遗漏造成跨店串数据（RK-01）。业务口径仍唯一实现于 src/lib/*，
// 本层只负责注入租户条件，不改变任何金额 / 日期 / 状态机算法。
//
// 上下文规则：
// - CLOUD 模式（HTTP API）必须由服务端会话注入 storeId，缺上下文直接抛错，绝不回退默认租户；
// - LOCAL 模式（桌面单机库）无上下文时绑定固定本地租户 "local-store"，与 SQLite 默认值一致；
// - 前端请求体中的 storeId 一律忽略，where/data 中的 storeId 由本层覆盖。
import { getRequestContext, requireStoreId } from "./request-context";

/** 桌面单机库默认租户 ID（与 SQLite schema 的 @default("local-store") 对齐） */
export const LOCAL_STORE_ID = "local-store";

/** 桌面单机库绑定的云端租户 ID（D-10：首次联网注册/登录成功后写入） */
let localTenantBinding: string | null = null;
export function setLocalTenantBinding(storeId: string | null): void {
  localTenantBinding = storeId;
}
export function getLocalTenantBinding(): string | null {
  return localTenantBinding;
}

/** 无 storeId 列的全局/租户管理模型：直接透传，不注入租户条件 */
const NON_TENANT_MODELS = new Set([
  "User",
  "Account",
  "Session",
  "Verification",
  "Store",
  "StoreMember",
  "StoreInvitation",
  "OperationIdempotency",
  "AuditLog",
  "SmsCode",
]);

/** 当前请求应使用的租户 ID；strict=true 时禁止回退默认租户（联网服务必用） */
export function currentStoreId(strict = false): string {
  const ctx = getRequestContext();
  // 联网模式或严格客户端强制要求会话注入，禁止回退默认租户
  if (strict || ctx?.mode === "CLOUD") return requireStoreId();
  // 显式带 storeId 的上下文（如跨租户测试）直接使用
  if (ctx?.storeId) return ctx.storeId;
  // 单机模式无上下文（启动引导 / 既有单测 / CLI 脚本）绑定本地唯一租户
  return localTenantBinding ?? LOCAL_STORE_ID;
}

/** 把 Prisma 复合唯一键（如 staffId_period: { staffId, period }）展开为普通字段，供 findFirst 使用 */
function expandCompoundUnique(where: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(where)) {
    if (
      key.includes("_") &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date)
    ) {
      Object.assign(out, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function injectWhere(where: unknown, storeId: string, expandCompound = false): unknown {
  if (where && typeof where === "object" && !Array.isArray(where)) {
    const base = expandCompound
      ? expandCompoundUnique(where as Record<string, unknown>)
      : { ...(where as Record<string, unknown>) };
    // storeId 由服务端会话覆盖，前端伪造无效
    return { ...base, storeId };
  }
  return { storeId };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * P1-1：嵌套写入递归注入 storeId。
 * 云端 schema 中子表 storeId 必填且无默认值，而 Prisma 嵌套 create 不会经过顶层 d(data)；
 * SQLite 子表虽有默认值 local-store，但会与父表租户不一致导致静默数据割裂。
 * 这里只给「新建行」注入（create / createMany / upsert.create / connectOrCreate.create），
 * 不改变 where / update 的过滤语义。
 */
function injectRowDeep(row: unknown, storeId: string): unknown {
  if (Array.isArray(row)) return row.map((item) => injectRowDeep(item, storeId));
  if (!isPlainObject(row)) return row;
  return walkRelations({ ...row, storeId }, storeId);
}

function injectCreatePayload(value: unknown, storeId: string): unknown {
  if (Array.isArray(value)) return value.map((item) => injectRowDeep(item, storeId));
  if (!isPlainObject(value)) return value;
  // createMany 形态：{ data: row | row[], skipDuplicates?: boolean }
  if ("data" in value) {
    const data = value.data;
    return {
      ...value,
      data: Array.isArray(data)
        ? data.map((item) => injectRowDeep(item, storeId))
        : injectRowDeep(data, storeId),
    };
  }
  return injectRowDeep(value, storeId);
}

function walkRelations<T>(value: T, storeId: string): T {
  if (Array.isArray(value)) {
    return value.map((item) => walkRelations(item, storeId)) as unknown as T;
  }
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (key === "create") {
      out[key] = Array.isArray(val)
        ? val.map((item) => injectRowDeep(item, storeId))
        : isPlainObject(val)
          ? walkRelations({ ...val, storeId }, storeId)
          : val;
    } else if (key === "createMany" || key === "createManyAndReturn") {
      out[key] = injectCreatePayload(val, storeId);
    } else if (key === "connectOrCreate") {
      const injectCoc = (item: unknown): unknown => {
        if (Array.isArray(item)) return item.map(injectCoc);
        if (isPlainObject(item) && "create" in item) {
          return {
            ...item,
            create: isPlainObject(item.create) ? injectRowDeep(item.create, storeId) : item.create,
          };
        }
        return item;
      };
      out[key] = injectCoc(val);
    } else if (key === "upsert") {
      const injectUpsert = (item: unknown): unknown => {
        if (Array.isArray(item)) return item.map(injectUpsert);
        if (isPlainObject(item) && "create" in item) {
          return {
            ...item,
            create: isPlainObject(item.create) ? injectRowDeep(item.create, storeId) : item.create,
            ...("update" in item
              ? { update: walkRelations(item.update, storeId) }
              : {}),
          };
        }
        return walkRelations(item, storeId);
      };
      out[key] = injectUpsert(val);
    } else {
      out[key] = walkRelations(val, storeId);
    }
  }
  return out as T;
}

function injectData(data: unknown, storeId: string): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => injectRowDeep(item, storeId));
  }
  if (isPlainObject(data)) {
    return injectRowDeep(data, storeId);
  }
  return data;
}

/**
 * StoreSettings 是每租户单例（storeId @unique），但单机时代大量代码按 `where: { id: 1 }` 寻址：
 * 多云租户下各店自增主键不同，沿用 id:1 会查空或 upsert 主键冲突。统一丢弃 id 条件改按 storeId。
 */
function storeSettingsWhere(where: unknown, storeId: string): Record<string, unknown> {
  const base =
    where && typeof where === "object" && !Array.isArray(where)
      ? { ...(where as Record<string, unknown>) }
      : {};
  delete base.id;
  return { ...base, storeId };
}

function storeSettingsData(data: unknown, storeId: string): unknown {
  if (Array.isArray(data)) return data.map((item) => storeSettingsData(item, storeId));
  if (data && typeof data === "object") {
    const copy = { ...(data as Record<string, unknown>) };
    // 自增主键由数据库生成，避免多租户 upsert create 显式 id:1 主键冲突
    delete copy.id;
    return { ...copy, storeId };
  }
  return data;
}

type Delegate = Record<string, unknown>;

/** 包装单个模型 delegate，对读写参数自动注入 storeId */
function wrapDelegate(delegate: Delegate, model: string, strict: boolean): Delegate {
  // Prisma delegate 属性名为小写（user / storeSettings），统一归一为模型名再判断
  const normalized = model.charAt(0).toUpperCase() + model.slice(1);
  if (NON_TENANT_MODELS.has(normalized)) return delegate;
  const isStoreSettings = normalized === "StoreSettings";
  return new Proxy(delegate, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function" || typeof prop !== "string") return value;

      const call = (...args: unknown[]) => {
        const storeId = currentStoreId(strict);
        const first = args[0];
        const rest = args.slice(1);
        const w = (where: unknown, expand = false): unknown =>
          isStoreSettings ? storeSettingsWhere(where, storeId) : injectWhere(where, storeId, expand);
        const d = (data: unknown): unknown =>
          isStoreSettings ? storeSettingsData(data, storeId) : injectData(data, storeId);
        switch (prop) {
          // Prisma 的 findUnique 只保证唯一字段；统一转 findFirst 以支持额外 storeId 条件
          case "findUnique":
          case "findUniqueOrThrow": {
            const method = prop === "findUnique" ? "findFirst" : "findFirstOrThrow";
            const fn = target[method] as ((a: unknown) => unknown) | undefined;
            if (!fn) return (value as (...a: unknown[]) => unknown).apply(target, args);
            return fn.call(target, first === undefined ? { where: { storeId } } : {
              ...(first as Record<string, unknown>),
              where: w((first as Record<string, unknown>).where, true),
            });
          }
          case "findFirst":
          case "findFirstOrThrow":
          case "findMany":
          case "count":
          case "aggregate":
          case "groupBy":
          case "update":
          case "updateMany":
          case "delete":
          case "deleteMany":
          case "updateManyAndReturn":
          case "deleteManyAndReturn": {
            const fn = value as (...a: unknown[]) => unknown;
            // 无参调用（如 findMany() / count()）同样必须注入 storeId，禁止全表扫描
            const patched: Record<string, unknown> = first === undefined
              ? { where: { storeId } }
              : {
                  ...(first as Record<string, unknown>),
                  where: w((first as Record<string, unknown>).where),
                };
            // update 的 data 可能带嵌套 create（如更新主表同时新增明细）：同样递归注入 storeId
            if (
              (prop === "update" || prop === "updateMany" || prop === "updateManyAndReturn") &&
              patched.data !== undefined
            ) {
              patched.data = d(patched.data);
            }
            return fn.call(target, patched, ...rest);
          }
          case "create":
          case "createMany":
          case "createManyAndReturn": {
            const fn = value as (...a: unknown[]) => unknown;
            if (first === undefined) return fn.apply(target, args);
            const patched = { ...(first as Record<string, unknown>) };
            if ("data" in patched) patched.data = d(patched.data);
            return fn.call(target, patched, ...rest);
          }
          case "upsert": {
            // Prisma upsert 的写入分支是顶层 create / update（不是嵌套在 data 下）
            const fn = value as (...a: unknown[]) => unknown;
            if (first === undefined) return fn.apply(target, args);
            const patched = { ...(first as Record<string, unknown>) };
            if ("create" in patched) patched.create = d(patched.create);
            if ("update" in patched && patched.update !== undefined) patched.update = d(patched.update);
            // upsert 的 where 也需带 storeId，避免跨租户命中唯一键
            if ("where" in patched) patched.where = w(patched.where);
            return fn.call(target, patched, ...rest);
          }
          default:
            return (value as (...a: unknown[]) => unknown).apply(target, args);
        }
      };
      return call;
    },
  });
}

/** 把任意 PrismaClient（含事务内 tx）包装为租户作用域客户端 */
export function tenantScopedPrisma<T extends object>(
  client: T,
  opts: { requireContext?: boolean } = {}
): T {
  const strict = opts.requireContext === true;
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "$transaction") {
        return (arg: unknown, txOpts?: unknown) => {
          if (Array.isArray(arg)) {
            // 数组形式：每个 PrismaPromise 已由 delegate 注入 storeId
            return (value as (a: unknown, o?: unknown) => unknown).call(target, arg, txOpts);
          }
          return (value as (fn: (tx: unknown) => unknown, o?: unknown) => unknown).call(
            target,
            (tx: unknown) => (arg as (t: unknown) => unknown)(tenantScopedPrisma(tx as object, opts)),
            txOpts
          );
        };
      }
      if (typeof prop === "string" && value && typeof value === "object") {
        return wrapDelegate(value as Delegate, prop, strict);
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
