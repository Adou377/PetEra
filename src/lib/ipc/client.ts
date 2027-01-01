"use client";

// 渲染进程 IPC 客户端：唯一入口 window.desktop（preload contextBridge 注入）。
// 纯浏览器环境（无 Electron preload）下调用会抛出明确错误，提示需桌面端运行。

declare global {
  interface Window {
    desktop?: {
      isDesktop: boolean;
      platform: string;
      /** 云端 API 基址（主进程运行时配置：config.json cloudApiUrl / 环境变量 / 开发默认） */
      cloudApiUrl?: string;
      api: {
        invoke<T = unknown>(channel: string, payload?: unknown): Promise<T>;
      };
      /** 离线凭据：safeStorage 加密存储，禁止明文 localStorage */
      credential: {
        status(): Promise<{ ok: boolean; available: boolean; bound: { userId: string; storeId: string } | null }>;
        load(): Promise<{ ok: boolean; credential?: {
          userId: string;
          storeId: string;
          storeName: string;
          userName: string;
          phone: string | null;
          expiresAt: string;
        }; error?: string }>;
        clear(): Promise<{ ok: boolean; error?: string }>;
      };
      /** 桌面云端会话持久化（safeStorage 加密） */
      cloudSession?: {
        load(): Promise<{ ok: boolean; token?: string; error?: string }>;
        save(token: string): Promise<{ ok: boolean; error?: string }>;
        clear(): Promise<{ ok: boolean; error?: string }>;
      };
      /** 本机一键升级联网版：用绑定本机时的设备凭据换取 15 分钟短会话（明文凭据不出主进程） */
      upgrade?: {
        acquireToken(input: { targetStoreId?: string }): Promise<
          | { ok: true; token: string; storeId: string; storeName: string; expiresAt: string }
          | {
              ok: false;
              code: "NO_KEY" | "REJECTED" | "MISMATCH" | "NO_CONFIG" | "NETWORK" | "ERROR";
              error: string;
            }
        >;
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

import { ensureOpId, releaseOpId } from "@/lib/op-id";
import { getDesktopMode } from "@/lib/desktop-mode";
import {
  OFFLINE_READABLE_CHANNELS,
  OFFLINE_WRITE_MESSAGE,
  getActiveCacheStoreId,
  loadReadOnlySnapshot,
  saveReadOnlySnapshot,
} from "@/lib/offline-cache";
import { Channel } from "./channels";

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

/** 传输抽象：本地 IPC 与远程 HTTP 共用同一套 channel 契约与业务 handler */
export type Transport = {
  invoke<T>(channel: string, payload?: unknown): Promise<T>;
};

/** 桌面端本地 IPC 实现：信封 { args, token, opId } 由主进程 dispatcher 解包鉴权 */
export class IpcTransport implements Transport {
  async invoke<T>(channel: string, payload?: unknown): Promise<T> {
    const desktop = typeof window !== "undefined" ? window.desktop : undefined;
    if (!desktop?.isDesktop) {
      throw new Error("当前为浏览器环境，本系统仅支持桌面版客户端运行");
    }
    const opId = ensureOpId(channel, payload);
    const result = await desktop.api.invoke<T>(channel, {
      args: payload,
      token: getSessionToken(),
      opId,
    });
    // 仅成功时释放：失败/重试复用同一 opId，成功重试后相同输入视为新业务
    releaseOpId(channel, payload, opId);
    return result;
  }
}

/** 浏览器/桌面云端模式 HTTP 实现：Bearer token + opId 透传，复用同一业务 handler */
import { getUpgradeCloudToken } from "@/lib/upgrade-token";

export class HttpTransport implements Transport {
  constructor(
    private readonly baseUrl: string,
    private readonly getToken: () => string = () =>
      typeof window !== "undefined"
        ? getUpgradeCloudToken() || window.sessionStorage.getItem("pm.cloud.token") || ""
        : ""
  ) {}

  async invoke<T>(channel: string, payload?: unknown): Promise<T> {
    const storeId = getActiveCacheStoreId();
    // 断网时不发起注定失败的写请求；只读查询优先返回已缓存快照
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (OFFLINE_READABLE_CHANNELS.has(channel) && storeId) {
        const cached = loadReadOnlySnapshot<T>(storeId, channel);
        if (cached !== null) return cached;
      }
      throw new Error(OFFLINE_WRITE_MESSAGE);
    }
    const opId = ensureOpId(channel, payload);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/app/${encodeURIComponent(channel)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.getToken()}`,
          ...(opId ? { "X-Op-Id": opId } : {}),
        },
        body: JSON.stringify({ args: payload, opId }),
      });
    } catch {
      throw new Error(OFFLINE_WRITE_MESSAGE);
    }
    const body = (await res.json().catch(() => ({}))) as {
      result?: T;
      error?: string;
      code?: string;
    };
    if (!res.ok) {
      const err = new Error(body.error ?? `请求失败（${res.status}）`);
      (err as Error & { code?: string }).code = body.code;
      throw err;
    }
    releaseOpId(channel, payload, opId);
    if (storeId && OFFLINE_READABLE_CHANNELS.has(channel)) {
      saveReadOnlySnapshot(storeId, channel, body.result);
    }
    return body.result as T;
  }
}

let activeTransport: Transport | null = null;

/** 由应用启动层按运行模式设置传输实现；null 表示按环境自动推断 */
export function setTransport(transport: Transport | null): void {
  activeTransport = transport;
}

/** 桌面端始终走本地 IPC 的信道：本地认证、本地存储/备份、离线凭据签发（云端 HTTP 服务亦拒绝桌面专属信道） */
function isDesktopLocalChannel(channel: string): boolean {
  if (channel === Channel.cloudIssueOfflineCredential) return true;
  if (channel.startsWith("local:import")) return true;
  return channel.startsWith("auth:") || channel.startsWith("storage:");
}

/** 云端账号体系信道：桌面端在选定运行模式前也必须走 HTTP（/cloud 注册、登录、选店、邀请、重置密码） */
function isCloudAuthChannel(channel: string): boolean {
  if (channel === Channel.cloudIssueOfflineCredential) return false;
  if (channel.startsWith("local:import")) return false;
  return (
    channel.startsWith("cloud:") ||
    channel.startsWith("invitation:") ||
    channel.startsWith("tenant:import")
  );
}

/** 解析云端 API 基址：运行时注入 > 桌面主进程配置 > 构建期变量 */
function resolveCloudApiBase(): string {
  if (typeof window === "undefined") return "";
  const injected = (window as Window & { __PETERA_CLOUD_API_URL__?: string }).__PETERA_CLOUD_API_URL__;
  const desktopUrl = window.desktop?.cloudApiUrl;
  return (injected || desktopUrl || process.env.NEXT_PUBLIC_CLOUD_API_URL || "").trim();
}

/**
 * 桌面端混合路由（FR-09 / D-10）：
 * - 云端账号信道（cloud:* / invitation:*，不含桌面专属 cloud:issueOfflineCredential）始终走 HTTP；
 * - 选定「云端门店」模式后，业务信道走 HTTP，本地认证/存储/离线凭据信道仍走 IPC；
 * - 未选模式或「本机使用」模式，业务信道走 IPC（本地 SQLite）。
 * 模式从 localStorage 实时读取，切换模式后无需重建 transport。
 */
class DesktopRouteTransport implements Transport {
  constructor(
    private readonly ipc: IpcTransport,
    private readonly http: HttpTransport | null
  ) {}

  async invoke<T>(channel: string, payload?: unknown): Promise<T> {
    const mode = getDesktopMode();
    // 路由以「桌面模式 + 当前云端会话」共同判定：即使模式标记缺失，只要持有云端 token
    // 且不是本地专属信道，业务请求也走 HTTP，避免选店后落到本地 SQLite/未登录（P1-4）。
    const hasCloudToken =
      typeof window !== "undefined" && Boolean(window.sessionStorage.getItem("pm.cloud.token"));
    const useCloud =
      isCloudAuthChannel(channel) ||
      ((mode === "CLOUD" || (mode !== "LOCAL" && hasCloudToken)) && !isDesktopLocalChannel(channel));
    if (!useCloud) return this.ipc.invoke<T>(channel, payload);
    if (!this.http) {
      throw new Error(
        "未配置云端 API 地址：请在 config.json 设置 cloudApiUrl，或设置 NEXT_PUBLIC_CLOUD_API_URL"
      );
    }
    return this.http.invoke<T>(channel, payload);
  }
}

export function getTransport(): Transport {
  if (activeTransport) return activeTransport;
  if (typeof window !== "undefined" && window.desktop?.isDesktop) {
    const apiBase = resolveCloudApiBase();
    return new DesktopRouteTransport(
      new IpcTransport(),
      apiBase ? new HttpTransport(apiBase) : null
    );
  }
  const apiBase = resolveCloudApiBase();
  if (typeof window !== "undefined" && apiBase) {
    return new HttpTransport(apiBase);
  }
  return new IpcTransport();
}

/** 统一调用入口：发起一次后端调用，自动注入资金写操作 opId */
export async function invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
  return getTransport().invoke<T>(channel, payload);
}