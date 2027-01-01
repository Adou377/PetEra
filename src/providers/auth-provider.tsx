"use client";

// 会话上下文：本地单机 token 存 localStorage["pm.token"]；云端多租户 token 存 sessionStorage["pm.cloud.token"]。
// user 由服务端校验后回传，storeId 只能由服务端会话注入，禁止前端指定。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { invoke, getSessionToken, isDesktopEnv, setSessionToken } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import {
  getCloudToken,
  persistCloudToken,
  resetTenantClientCache,
  restoreCloudToken,
  setCloudToken,
} from "@/lib/tenant-cache";
import { setActiveCacheStoreId } from "@/lib/offline-cache";
import { getDesktopMode, setDesktopMode } from "@/lib/credential-client";
import type {
  SessionUser,
  SessionResult,
  SessionMode,
} from "@/lib/contract/auth";
import type {
  AcceptInvitationInput,
  CloudAuthResult,
  CloudRegisterInput,
  CloudSessionUser,
  CloudSignInInput,
  SendSmsCodeInput,
  SendSmsCodeResult,
  StoreSummary,
} from "@/lib/contract/tenant";

export type PendingStoreSelect = {
  token: string;
  stores: StoreSummary[];
};

/** 云端认证调用结果：多店待选门店以 needStoreSelect 标记，不算错误 */
export type CloudAuthCallResult = {
  ok: boolean;
  error?: string;
  needStoreSelect?: boolean;
};

type AuthContextValue = {
  user: SessionUser | null;
  loading: boolean;
  signOut: () => Promise<void>;
  /** 重新向主进程校验当前会话 */
  refreshSession: () => Promise<void>;
  /** 会话变化后广播给同一客户端的其他窗口 */
  notifyAuthChanged: () => void;
  // ===== 云端多租户（P2）=====
  mode: SessionMode | null;
  cloudUser: CloudSessionUser | null;
  storeId: string | null;
  stores: StoreSummary[];
  pendingStoreSelect: PendingStoreSelect | null;
  sendCloudSmsCode: (input: SendSmsCodeInput) => Promise<SendSmsCodeResult>;
  cloudRegister: (input: CloudRegisterInput) => Promise<CloudAuthCallResult>;
  cloudSignIn: (input: CloudSignInInput) => Promise<CloudAuthCallResult>;
  selectStore: (storeId: string) => Promise<CloudAuthCallResult>;
  switchStore: (storeId: string) => Promise<CloudAuthCallResult>;
  /** 采纳服务端已签发的云端会话（如新建门店已直接返回新会话），避免重复签发孤儿会话 */
  adoptCloudSession: (res: CloudAuthResult) => CloudAuthCallResult;
  acceptInvitation: (input: AcceptInvitationInput) => Promise<CloudAuthCallResult>;
  cloudSignOut: () => Promise<void>;
  /** 桌面端断网时凭 safeStorage 离线凭据进入本机数据 */
  enterLocalFromCredential: (cred: {
    userId: string;
    storeId: string;
    storeName: string;
    userName: string;
    phone: string | null;
  }, localToken: string) => void;
};

const AUTH_CHANNEL_NAME = "petera:auth";

let postSignOutPath: string | null = null;
/** 退出登录后指定落地页（浏览器云端模式返回 /cloud，桌面返回 /login），避免与 AuthGuard 默认重定向竞争 */
export function setPostSignOutPath(path: string | null): void {
  postSignOutPath = path;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  signOut: async () => {},
  refreshSession: async () => {},
  notifyAuthChanged: () => {},
  mode: null,
  cloudUser: null,
  storeId: null,
  stores: [],
  pendingStoreSelect: null,
  sendCloudSmsCode: async () => ({ ok: false, error: "未初始化" }),
  cloudRegister: async () => ({ ok: false, error: "未初始化" }),
  cloudSignIn: async () => ({ ok: false, error: "未初始化" }),
  selectStore: async () => ({ ok: false, error: "未初始化" }),
  switchStore: async () => ({ ok: false, error: "未初始化" }),
  adoptCloudSession: () => ({ ok: false, error: "未初始化" }),
  acceptInvitation: async () => ({ ok: false, error: "未初始化" }),
  cloudSignOut: async () => {},
  enterLocalFromCredential: () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [cloudUser, setCloudUser] = useState<CloudSessionUser | null>(null);
  const [pendingStoreSelect, setPendingStoreSelect] = useState<PendingStoreSelect | null>(null);
  const [loading, setLoading] = useState(true);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const refreshingRef = useRef<Promise<void> | null>(null);

  const mode: SessionMode | null = cloudUser?.mode ?? (user ? "LOCAL" : null);
  const storeId = cloudUser?.storeId ?? null;
  const stores = useMemo(() => cloudUser?.stores ?? [], [cloudUser?.stores]);

  const applyCloudResult = useCallback((res: CloudAuthResult): CloudAuthCallResult => {
    if (res.ok) {
      setCloudToken(res.token);
      // P2-12：云登录清理本地会话 token，禁止退出云端后回落到旧本地账号
      setSessionToken(null);
      setCloudUser(res.user);
      setUser(res.user);
      // 先清旧门店缓存与 activeStoreId，再绑定新门店
      resetTenantClientCache();
      setActiveCacheStoreId(res.user.storeId);
      setPendingStoreSelect(null);
      // P1-4：选店 / 切换 / 登录成功后桌面端必须置 CLOUD 模式，业务信道走 HTTP 而非本地 IPC
      if (isDesktopEnv()) setDesktopMode("CLOUD");
      return { ok: true };
    }
    if (res.needStoreSelect && res.token && res.stores) {
      // 多店待选店阶段同样清理本地会话 token，避免残留本地账号在重载后静默恢复
      setSessionToken(null);
      resetTenantClientCache();
      setPendingStoreSelect({ token: res.token, stores: res.stores });
      return { ok: false, error: res.error, needStoreSelect: true };
    }
    return { ok: false, error: res.error };
  }, []);

  // 重新校验会话（token 过期 / 账号停用时退出）
  const refreshSession = useCallback(async () => {
    if (refreshingRef.current) return refreshingRef.current;
    const cloudToken = getCloudToken();
    const localToken = getSessionToken();
    if (!cloudToken && !localToken) {
      setCloudUser(null);
      setUser(null);
      return;
    }

    const task = (async () => {
      try {
        if (cloudToken) {
          const res = await invoke<{ ok: boolean; user?: CloudSessionUser; error?: string }>(
            Channel.cloudGetSession
          );
          if (res.ok && res.user) {
            setCloudUser(res.user);
            setUser(res.user);
            // 云端会话存在时清理本地 token，避免双形态会话并存
            setSessionToken(null);
            setActiveCacheStoreId(res.user.storeId ?? null);
            if (isDesktopEnv()) setDesktopMode("CLOUD");
          } else {
            // 云端会话失效才清理；瞬时失败不踢人
            setCloudToken(null);
            await persistCloudToken(null);
            setCloudUser(null);
            setUser(null);
            if (isDesktopEnv()) setDesktopMode(null);
            resetTenantClientCache();
          }
          return;
        }
        const res = await invoke<SessionResult>(Channel.authGetSession);
        if (res.ok) setUser(res.user);
        else {
          setSessionToken(null);
          setUser(null);
        }
      } catch {
        /* 保留当前会话 */
      }
    })();

    refreshingRef.current = task;
    try {
      await task;
    } finally {
      if (refreshingRef.current === task) refreshingRef.current = null;
    }
  }, []);

  // 同一客户端的其他窗口共享 BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; storeId?: string } | null;
      if (data?.type === "storeChanged") {
        // 切换门店后清空缓存；若本窗口仍在旧门店则刷新会话同步新上下文
        resetTenantClientCache();
        if (data.storeId && data.storeId !== storeId) void refreshSession();
        return;
      }
      void refreshSession();
    };
    channelRef.current = channel;
    return () => {
      channel.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [refreshSession, storeId]);

  const notifyAuthChanged = useCallback(() => {
    void refreshSession();
    channelRef.current?.postMessage({ type: "auth-changed" });
  }, [refreshSession]);

  // 启动时恢复会话 + 查询机器初始化状态
  useEffect(() => {
    let alive = true;
    (async () => {
      // 桌面端云端模式持久登录：先从 safeStorage 恢复云端 token 到本次运行的 sessionStorage
      const cloudToken = await restoreCloudToken();
      if (!alive) return;
      // 桌面端已选择「云端门店」但无任何云端 token 时，不允许回落到本机旧会话
      // （否则界面进得去但业务信道按 CLOUD 模式走 HTTP 会全部失败）
      const desktopMode = isDesktopEnv() ? getDesktopMode() : null;
      const token = cloudToken || (desktopMode === "CLOUD" ? "" : getSessionToken());
      if (token) {
        let res: { ok: boolean; user?: CloudSessionUser; error?: string } | SessionResult | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await invoke(cloudToken ? Channel.cloudGetSession : Channel.authGetSession);
            break;
          } catch {
            if (attempt === 0) await new Promise((r) => setTimeout(r, 150));
          }
        }
        if (!alive) return;
        if (res) {
          if (res.ok && res.user) {
            if (cloudToken) {
              const cloudSessionUser = res.user as CloudSessionUser;
              setCloudUser(cloudSessionUser);
              setSessionToken(null);
              resetTenantClientCache();
              setActiveCacheStoreId(cloudSessionUser.storeId ?? null);
              // 恢复成功即进入云端模式（覆盖登录后尚未选模式就退出应用的中间态）
              if (isDesktopEnv()) setDesktopMode("CLOUD");
            }
            setUser(res.user);
          } else {
            setCloudToken(null);
            await persistCloudToken(null);
            setSessionToken(null);
            if (isDesktopEnv()) setDesktopMode(null);
          }
        }
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const signOut = useCallback(async () => {
    if (isDesktopEnv()) {
      try {
        await invoke(Channel.authSignOut);
      } catch {
        // 忽略登出异常
      }
    }
    setSessionToken(null);
    // P2-12：本机登出一并清理云端 token 与只读缓存，禁止残留旧账号/旧门店数据
    setCloudToken(null);
    await persistCloudToken(null);
    setCloudUser(null);
    setPendingStoreSelect(null);
    setUser(null);
    resetTenantClientCache();
    setActiveCacheStoreId(null);
    if (isDesktopEnv()) setDesktopMode(null);
    channelRef.current?.postMessage({ type: "auth-changed" });
  }, []);

  // ===== 云端多租户方法（P2）=====
  const sendCloudSmsCode = useCallback(async (input: SendSmsCodeInput) => {
    try {
      return await invoke<SendSmsCodeResult>(Channel.cloudSendSmsCode, input);
    } catch {
      return { ok: false, error: "短信服务不可用，请检查网络连接" };
    }
  }, []);

  const cloudRegister = useCallback(async (input: CloudRegisterInput) => {
    try {
      const res = await invoke<CloudAuthResult>(Channel.cloudRegister, input);
      return applyCloudResult(res);
    } catch {
      return { ok: false, error: "注册需联网，请连接网络后重试" };
    }
  }, [applyCloudResult]);

  const cloudSignIn = useCallback(async (input: CloudSignInInput) => {
    try {
      const res = await invoke<CloudAuthResult>(Channel.cloudSignIn, input);
      return applyCloudResult(res);
    } catch {
      return { ok: false, error: "登录需联网，请连接网络后重试" };
    }
  }, [applyCloudResult]);

  const selectStore = useCallback(async (targetStoreId: string) => {
    if (!pendingStoreSelect) return { ok: false, error: "会话已过期，请重新登录" };
    try {
      const res = await invoke<CloudAuthResult>(Channel.cloudSelectStore, {
        token: pendingStoreSelect.token,
        storeId: targetStoreId,
      });
      return applyCloudResult(res);
    } catch {
      return { ok: false, error: "门店选择失败，请重试" };
    }
  }, [pendingStoreSelect, applyCloudResult]);

  const switchStore = useCallback(
    async (targetStoreId: string) => {
      try {
        const res = await invoke<CloudAuthResult>(Channel.storeSwitch, { storeId: targetStoreId });
        if (!res.ok) return { ok: false, error: res.error };
        const applied = applyCloudResult(res);
        channelRef.current?.postMessage({ type: "storeChanged", storeId: res.user.storeId });
        return applied;
      } catch {
        return { ok: false, error: "切换门店失败，请重试" };
      }
    },
    [applyCloudResult]
  );

  const adoptCloudSession = useCallback(
    (res: CloudAuthResult) => {
      const applied = applyCloudResult(res);
      if (applied.ok && "user" in res && res.user) {
        channelRef.current?.postMessage({ type: "storeChanged", storeId: res.user.storeId });
      }
      return applied;
    },
    [applyCloudResult]
  );

  const acceptInvitation = useCallback(async (input: AcceptInvitationInput) => {
    try {
      const res = await invoke<CloudAuthResult>(Channel.invitationAccept, input);
      return applyCloudResult(res);
    } catch {
      return { ok: false, error: "激活邀请需联网，请连接网络后重试" };
    }
  }, [applyCloudResult]);

  const cloudSignOut = useCallback(async () => {
    try {
      await invoke(Channel.cloudSignOut);
    } catch {
      // 忽略
    } finally {
      setCloudToken(null);
      await persistCloudToken(null);
      // P2-12：云端登出同步清理本地 token，禁止重载时自动恢复旧本地账号
      setSessionToken(null);
      setCloudUser(null);
      setPendingStoreSelect(null);
      setUser(null);
      if (isDesktopEnv()) setDesktopMode(null);
      resetTenantClientCache();
      setActiveCacheStoreId(null);
      channelRef.current?.postMessage({ type: "auth-changed" });
    }
  }, []);

  const enterLocalFromCredential = useCallback(
    (
      cred: {
        userId: string;
        storeId: string;
        storeName: string;
        userName: string;
        phone: string | null;
      },
      localToken: string
    ) => {
      setCloudToken(null);
      setCloudUser(null);
      setPendingStoreSelect(null);
      setSessionToken(localToken);
      setDesktopMode("LOCAL");
      setActiveCacheStoreId(null);
      setUser({
        id: cred.userId,
        name: cred.userName,
        username: cred.phone ?? "",
        image: null,
        storeId: cred.storeId,
        mode: "LOCAL",
      });
      resetTenantClientCache();
    },
    []
  );

  const value = useMemo(
    () => ({
      user,
      loading,
      signOut,
      refreshSession,
      notifyAuthChanged,
      mode,
      cloudUser,
      storeId,
      stores,
      pendingStoreSelect,
      sendCloudSmsCode,
      cloudRegister,
      cloudSignIn,
      selectStore,
      switchStore,
      adoptCloudSession,
      acceptInvitation,
      cloudSignOut,
      enterLocalFromCredential,
    }),
    [
      user, loading, signOut, refreshSession, notifyAuthChanged,
      mode, cloudUser, storeId, stores, pendingStoreSelect, sendCloudSmsCode, cloudRegister,
      cloudSignIn, selectStore, switchStore, adoptCloudSession, acceptInvitation, cloudSignOut, enterLocalFromCredential,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// 客户端路由守卫：未登录重定向登录页（替代原服务端 requireAuth/redirect）
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, pendingStoreSelect } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user && !pendingStoreSelect) {
      // 未登录默认落点按端区分：桌面端先选使用方式，浏览器端只有云端门店入口
      const target = postSignOutPath ?? (isDesktopEnv() ? "/start" : "/cloud");
      postSignOutPath = null;
      router.replace(target);
    }
  }, [loading, user, pendingStoreSelect, router]);

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh_-_var(--titlebar-h,0px))] items-center justify-center text-body text-muted-foreground">
        正在加载…
      </div>
    );
  }
  if (!user && !pendingStoreSelect) return null;
  return <>{children}</>;
}
