// 本机绑定 / 离线凭据联网复核（P2-7）：
// 在线时向云端确认账号仍未停用、仍为该门店 ACTIVE OWNER / 门店仍启用；
// 无法连接云端时返回 reachable=false，由调用方按离线规则（本地验签 + 有效期）继续处理。
import { getRuntime } from "./runtime";
import { getLocalBinding } from "./local-bind";
import { Channel } from "@/lib/ipc/channels";

export type OnlineCheck = { reachable: boolean; ok: boolean; error?: string };

function cloudBase(): string {
  try {
    return (getRuntime().config.cloudApiUrl ?? "").trim().replace(/\/$/, "");
  } catch {
    return "";
  }
}

async function callCloud(
  channel: string,
  args: unknown
): Promise<{ reachable: boolean; status: number; body: Record<string, unknown> }> {
  const base = cloudBase();
  if (!base) return { reachable: false, status: 0, body: {} };
  let res: Response;
  try {
    res = await fetch(`${base}/api/app/${encodeURIComponent(channel)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ args }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    return { reachable: false, status: 0, body: {} };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { reachable: true, status: res.status, body };
}

/** 联网校验绑定关系（账号 active + 门店成员 ACTIVE + 门店 ACTIVE） */
export async function verifyBindingOnline(target: {
  userId: string;
  storeId: string;
}): Promise<OnlineCheck> {
  if (!target.userId || !target.storeId) return { reachable: true, ok: false, error: "绑定信息无效" };
  const res = await callCloud(Channel.cloudVerifyBinding, {
    userId: target.userId,
    storeId: target.storeId,
  });
  if (!res.reachable) return { reachable: false, ok: false };
  // 5xx/网关异常视为「暂时无法复核」，不能据此清除本地凭据
  if (res.status >= 500) return { reachable: false, ok: false };
  const result = res.body.result as { ok?: boolean; error?: string } | undefined;
  if (res.status >= 200 && res.status < 300 && result?.ok) {
    return { reachable: true, ok: true };
  }
  return {
    reachable: true,
    ok: false,
    error:
      (typeof result?.error === "string" && result.error) ||
      (typeof res.body.error === "string" && res.body.error) ||
      "账号或成员状态已失效，请联网重新校验",
  };
}

let cached: { key: string; ok: boolean; expiresAt: number } | null = null;
const OK_TTL_MS = 5 * 60 * 1000;
const FAIL_TTL_MS = 30 * 1000;

/** 本地会话鉴权时的联网复核（短 TTL 缓存，避免每请求都打云端） */
export async function revalidateLocalBindingCached(): Promise<OnlineCheck> {
  const binding = getLocalBinding();
  if (!binding) return { reachable: true, ok: true };
  const key = `${binding.userId}:${binding.storeId}`;
  if (cached && cached.key === key && cached.expiresAt > Date.now()) {
    return { reachable: true, ok: cached.ok };
  }
  const res = await verifyBindingOnline(binding);
  if (res.reachable) {
    cached = { key, ok: res.ok, expiresAt: Date.now() + (res.ok ? OK_TTL_MS : FAIL_TTL_MS) };
  }
  return res;
}

export function invalidateBindingCache(): void {
  cached = null;
}
