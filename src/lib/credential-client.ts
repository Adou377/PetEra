"use client";

// 桌面离线凭据客户端封装：凭据本体只经 Electron safeStorage 加密存储，
// 本地仅保存运行模式标记（LOCAL / CLOUD），禁止明文凭据写入 localStorage。
import { isDesktopEnv } from "./ipc/client";
import {
  DESKTOP_MODE_KEY,
  getDesktopMode,
  setDesktopMode,
  type DesktopMode,
} from "./desktop-mode";

export { getDesktopMode, setDesktopMode, type DesktopMode };
export const LOCAL_MODE_KEY = DESKTOP_MODE_KEY;

export function isOfflineCredentialSupported(): boolean {
  return isDesktopEnv() && typeof window !== "undefined" && Boolean(window.desktop?.credential);
}

export async function loadLocalCredential() {
  if (!isOfflineCredentialSupported()) {
    return { ok: false, error: "仅桌面客户端支持本机模式" };
  }
  return window.desktop!.credential.load();
}

export async function clearLocalCredential(): Promise<void> {
  if (isOfflineCredentialSupported()) {
    await window.desktop!.credential.clear().catch(() => {});
  }
  setDesktopMode(null);
}
