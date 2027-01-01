"use client";

// 桌面端环境判定 Hook：静态导出首屏按桌面端水合，浏览器端水合后立即切为 false。
// 与认证入口（login-form / entry-picker / cloud-import-section）同策略，避免水合不一致。
import { useSyncExternalStore } from "react";
import { isDesktopEnv } from "@/lib/ipc/client";

const subscribeNoop = () => () => {};

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeNoop, () => isDesktopEnv(), () => true);
}
