"use client";

// 联网模式离线只读缓存（FR-08）：按 storeId 分区，仅缓存门店名、已加载会员/商品只读快照。
// 写操作一律不缓存、不排队；断网时入口禁用并提示「联网后可用」。
import { Channel } from "./ipc/channels";

const CACHE_PREFIX = "petera.roCache.";
export const OFFLINE_WRITE_MESSAGE = "网络已断开，当前仅可查看已缓存内容，不能进行任何操作";

/** 断网时允许从只读缓存返回的查询信道 */
export const OFFLINE_READABLE_CHANNELS = new Set<string>([
  Channel.settingsGet,
  Channel.memberList,
  Channel.memberLookup,
  Channel.memberDetail,
  Channel.inventoryList,
  Channel.inventoryCategories,
  Channel.posCatalog,
  Channel.posSearchMembers,
  Channel.posGetMember,
  Channel.serviceList,
  Channel.packageList,
  Channel.dashboardOverview,
  Channel.storeList,
]);

export type ReadOnlySnapshot = {
  storeId: string;
  updatedAt: string;
  entries: Record<string, unknown>;
};

let activeStoreId: string | null = null;

export function setActiveCacheStoreId(storeId: string | null): void {
  activeStoreId = storeId;
}

export function getActiveCacheStoreId(): string | null {
  return activeStoreId;
}

function keyOf(storeId: string): string {
  return `${CACHE_PREFIX}${storeId}`;
}

export function saveReadOnlySnapshot(storeId: string, channel: string, result: unknown): void {
  if (!storeId || typeof window === "undefined" || !OFFLINE_READABLE_CHANNELS.has(channel)) return;
  try {
    const raw = window.localStorage.getItem(keyOf(storeId));
    const prev: ReadOnlySnapshot = raw
      ? (JSON.parse(raw) as ReadOnlySnapshot)
      : { storeId, updatedAt: new Date().toISOString(), entries: {} };
    prev.entries[channel] = result;
    prev.updatedAt = new Date().toISOString();
    window.localStorage.setItem(keyOf(storeId), JSON.stringify(prev));
  } catch {
    // 缓存容量不足时忽略，不影响在线业务
  }
}

export function loadReadOnlySnapshot<T = unknown>(storeId: string, channel: string): T | null {
  if (!storeId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(keyOf(storeId));
    if (!raw) return null;
    const snap = JSON.parse(raw) as ReadOnlySnapshot;
    return channel in snap.entries ? (snap.entries[channel] as T) : null;
  } catch {
    return null;
  }
}

export function clearReadOnlySnapshot(storeId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(keyOf(storeId));
  } catch {
    // ignore
  }
}

/** 登出 / 切换账号 / 切换门店 / 切换形态时清空全部门店只读快照（P2-12） */
export function clearAllReadOnlySnapshots(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // localStorage 不可用时忽略
  }
}
