// 资金类写操作的客户端幂等键（FR-10）：业务语义唯一，服务端按 (storeId, opId) 去重。
// 同一笔业务重试（网络抖动、重复点击）必须复用同一 opId；新业务生成新 opId。
import { Channel } from "./ipc/channels";

/** 必须携带 opId 的资金/库存写信道 */
export const IDEMPOTENT_CHANNELS = new Set<string>([
  Channel.posSettleOrder,
  Channel.orderRefund,
  Channel.memberAddBalance,
  Channel.memberRefundCard,
  Channel.boardingRegisterCheckOut,
  Channel.commissionConfirmPeriod,
  Channel.commissionMarkPaid,
  Channel.inventoryConfirmStocktake,
  Channel.orderCancelPending,
  // 单机数据导入提交：整店写入不可重复（同 opId 重放返回首次结果）
  Channel.tenantImportCommit,
]);

export function createOpId(prefix = "op"): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${rand}`;
}

/** 未成功的同一业务重试保留 opId；成功即释放，确保下一次相同输入视为新业务 */
const pendingOpIds = new Map<string, { opId: string; expiresAt: number }>();
const PENDING_TTL_MS = 10 * 60 * 1000;

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return String(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && typeof v !== "function")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(String(value));
}

function opCacheKey(channel: string, payload: unknown): string {
  let normalized = payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const copy = { ...(payload as Record<string, unknown>) };
    delete copy.opId;
    normalized = copy;
  }
  return `${channel}:${stableStringify(normalized)}`;
}

/** 若信道需要幂等且载荷未带 opId，则复用未完成请求的 opId 或生成新的 */
export function ensureOpId(channel: string, payload: unknown): string | undefined {
  if (!IDEMPOTENT_CHANNELS.has(channel)) return undefined;
  if (payload && typeof payload === "object" && typeof (payload as { opId?: unknown }).opId === "string") {
    return (payload as { opId: string }).opId;
  }
  const key = opCacheKey(channel, payload);
  const now = Date.now();
  const cached = pendingOpIds.get(key);
  if (cached && cached.expiresAt > now) return cached.opId;
  const opId = createOpId(channel);
  pendingOpIds.set(key, { opId, expiresAt: now + PENDING_TTL_MS });
  // 防止长时间运行累积过期条目
  if (pendingOpIds.size > 200) {
    for (const [k, v] of pendingOpIds) {
      if (v.expiresAt <= now) pendingOpIds.delete(k);
    }
  }
  return opId;
}

/** 请求成功后释放 opId：相同业务再次发起视为全新操作 */
export function releaseOpId(channel: string, payload: unknown, opId?: string): void {
  if (!opId) return;
  const key = opCacheKey(channel, payload);
  const cached = pendingOpIds.get(key);
  if (cached && cached.opId === opId) pendingOpIds.delete(key);
}
