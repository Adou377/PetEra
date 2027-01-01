"use client";

// 租户切换时的客户端缓存全清（FR-05 / FR-06）：
// 购物车、会员详情、最近搜索缓存一律清零，禁止残留旧门店上下文。
import { usePosCart } from "@/stores/pos-cart";
import { useMemberDetailStore } from "@/stores/member-detail";
import { clearAllReadOnlySnapshots, setActiveCacheStoreId } from "./offline-cache";

export const RECENT_MEMBER_LOOKUP_KEY = "petera.memberLookup.recent";
export const CLOUD_TOKEN_KEY = "pm.cloud.token";

function desktopCloudSession() {
  if (typeof window === "undefined" || !window.desktop?.isDesktop) return null;
  return window.desktop.cloudSession ?? null;
}

export function getCloudToken(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(CLOUD_TOKEN_KEY) ?? "";
}

/**
 * 桌面端云端会话持久化（FR-02）：token 经 Electron safeStorage 加密存 userData，
 * 下次启动自动恢复登录；浏览器端不持久化，保持 sessionStorage 会话级。
 */
export async function persistCloudToken(token: string | null): Promise<void> {
  const store = desktopCloudSession();
  if (!store) return;
  try {
    if (token) await store.save(token);
    else await store.clear();
  } catch {
    // 持久化失败不影响当前会话
  }
}

export function setCloudToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) window.sessionStorage.setItem(CLOUD_TOKEN_KEY, token);
  else window.sessionStorage.removeItem(CLOUD_TOKEN_KEY);
  void persistCloudToken(token);
}

/** 启动时把桌面端持久化的云端 token 恢复到本次运行的 sessionStorage（不写 localStorage 明文） */
export async function restoreCloudToken(): Promise<string> {
  if (typeof window === "undefined") return "";
  const existing = window.sessionStorage.getItem(CLOUD_TOKEN_KEY);
  if (existing) return existing;
  const store = desktopCloudSession();
  if (!store) return "";
  try {
    const res = await store.load();
    if (res?.ok && res.token) {
      window.sessionStorage.setItem(CLOUD_TOKEN_KEY, res.token);
      return res.token;
    }
  } catch {
    // 恢复失败按未登录处理
  }
  return "";
}

export function resetTenantClientCache(): void {
  if (typeof window === "undefined") return;
  usePosCart.getState().clear();
  useMemberDetailStore.setState({ selectedMemberId: null, open: false });
  // P2-12：清空旧门店只读快照并重置 activeStoreId，避免共享设备/切换门店后残留旧数据
  clearAllReadOnlySnapshots();
  setActiveCacheStoreId(null);
  try {
    window.localStorage.removeItem(RECENT_MEMBER_LOOKUP_KEY);
  } catch {
    // localStorage 不可用时忽略
  }
}
