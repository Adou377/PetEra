// 租户级幂等（FR-10①）：按 (storeId, opId) 唯一约束去重并返回首次结果。
// 覆盖结算、退款、储值充值/扣减、套餐核销、押金抵充、提成结算等资金写操作。
// 相同 opId 跨租户互不冲突；重复提交 3 次仅入账 1 次。
import { getPrisma } from "../../electron/backend/runtime";
import { IDEMPOTENT_CHANNELS } from "./op-id";
import { currentStoreId } from "./tenant-db";

const WAIT_INTERVAL_MS = 30;
const WAIT_TIMEOUT_MS = 3000;

type IdempotencyCtx = {
  storeId: string | null;
  opId?: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseResult(json: unknown): unknown {
  if (typeof json !== "string") return json;
  try {
    return JSON.parse(json);
  } catch {
    return json;
  }
}

/** 等待并发的首次请求写入结果 */
async function waitForResult(storeId: string, opId: string): Promise<unknown> {
  const db = getPrisma();
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const row = await db.operationIdempotency.findUnique({
      where: { storeId_opId: { storeId, opId } },
    });
    if (row?.resultJson !== null && row?.resultJson !== undefined) {
      return parseResult(row.resultJson);
    }
    await sleep(WAIT_INTERVAL_MS);
  }
  throw new Error("操作正在处理中，请稍后重试");
}

/**
 * 幂等包装器：由 HTTP/IPC 分发器统一调用，业务 handler 无需感知。
 * - 非资金写信道或缺少 opId 时直接执行（兼容既有单机测试）
 * - 首次执行前插入占位，P2002 冲突时等待首次结果
 * - 执行失败删除占位，允许安全重试
 */
export async function withIdempotency<T>(
  ctx: IdempotencyCtx,
  channel: string,
  fn: () => Promise<T> | T
): Promise<T> {
  if (!IDEMPOTENT_CHANNELS.has(channel) || !ctx.opId) {
    return fn();
  }
  // P1-5：单机会话的 storeId 为 null 时，用当前租户兜底（local-store / 本机绑定租户），
  // 让桌面本地模式也具备幂等保护，而不是静默跳过。
  let resolvedStoreId = ctx.storeId;
  if (!resolvedStoreId) {
    try {
      resolvedStoreId = currentStoreId();
    } catch {
      resolvedStoreId = null;
    }
  }
  if (!resolvedStoreId) return fn();
  const db = getPrisma();
  const storeId = resolvedStoreId;
  const opId = ctx.opId;

  const existing = await db.operationIdempotency.findUnique({
    where: { storeId_opId: { storeId, opId } },
  });
  if (existing) {
    if (existing.resultJson !== null && existing.resultJson !== undefined) {
      return parseResult(existing.resultJson) as T;
    }
    return (await waitForResult(storeId, opId)) as T;
  }

  try {
    await db.operationIdempotency.create({
      data: { storeId, opId, opType: channel },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return (await waitForResult(storeId, opId)) as T;
    }
    throw e;
  }

  try {
    const result = await fn();
    await db.operationIdempotency.update({
      where: { storeId_opId: { storeId, opId } },
      data: { resultJson: JSON.stringify(result) ?? null },
    });
    return result;
  } catch (e) {
    await db.operationIdempotency
      .deleteMany({ where: { storeId, opId } })
      .catch(() => {});
    throw e;
  }
}
