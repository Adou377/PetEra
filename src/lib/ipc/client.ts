"use client";

// 渲染进程 IPC 客户端：唯一入口 window.desktop（preload contextBridge 注入）。
// 纯浏览器环境（无 Electron preload）下调用会抛出明确错误，提示需桌面端运行。

declare global {
  interface Window {
    desktop?: {
      isDesktop: boolean;
      platform: string;
      api: {
        invoke<T = unknown>(channel: string, payload?: unknown): Promise<T>;
      };
      win: {
        minimize(): Promise<void>;
        toggleMaximize(): Promise<boolean>;
        close(): Promise<void>;
        /**
         * 放行窗口关闭：告知主进程用户已在应用内确认，可以真正关闭。
         * 未调用时主进程会一直等待（直到兜底超时），窗口不会关闭。
         */
        confirmClose(): Promise<void>;
        isMaximized(): Promise<boolean>;
        /** 订阅最大化状态变化，返回取消订阅函数 */
        onMaximizedChange(callback: (maximized: boolean) => void): () => void;
        /**
         * 订阅主进程的关闭请求（用户点了关闭 / Alt+F4 / 退出应用），
         * 返回取消订阅函数。收到请求后必须调用 ackCloseRequest 应答，
         * 并在应用内确认后调用 confirmClose 放行。
         */
        onCloseRequested(callback: () => void): () => void;
        /** 应答关闭请求：告知主进程渲染进程在线 */
        ackCloseRequest(): void;
      };
    };
  }
}

const TOKEN_KEY = "pm.token";

export function getSessionToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) ?? "";
}

export function setSessionToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export function isDesktopEnv(): boolean {
  return typeof window !== "undefined" && !!window.desktop?.isDesktop;
}

/**
 * 发起一次主进程调用。
 * - 信封结构 { args, token } 由主进程 dispatcher 统一解包、鉴权。
 * - 主进程 handler 抛错时此处 reject（Error.message 保留）。
 */
export async function invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
  const desktop = typeof window !== "undefined" ? window.desktop : undefined;
  if (!desktop?.isDesktop) {
    throw new Error("当前为浏览器环境，本系统仅支持桌面版客户端运行");
  }
  return desktop.api.invoke<T>(channel, {
    args: payload,
    token: getSessionToken(),
  });
}