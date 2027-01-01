"use client";

// 桌面运行模式持久化（LOCAL 本机 / CLOUD 云端门店）。
// 独立成模块避免 client.ts 与 credential-client.ts 循环引用。
export const DESKTOP_MODE_KEY = "petera.desktop.mode";
export type DesktopMode = "LOCAL" | "CLOUD";

export function getDesktopMode(): DesktopMode | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.localStorage.getItem(DESKTOP_MODE_KEY);
    return v === "LOCAL" || v === "CLOUD" ? v : null;
  } catch {
    return null;
  }
}

export function setDesktopMode(mode: DesktopMode | null): void {
  if (typeof window === "undefined") return;
  try {
    if (mode) window.localStorage.setItem(DESKTOP_MODE_KEY, mode);
    else window.localStorage.removeItem(DESKTOP_MODE_KEY);
  } catch {
    // localStorage 不可用时忽略
  }
}
