"use client";

// 会话上下文：token 持久化在 localStorage，user 由主进程 better-auth 校验后回传。
// 替代原 better-auth/react 的 useSession（HTTP cookie 会话在静态导出 + IPC 架构下不再适用）。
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
import { invoke, getSessionToken, setSessionToken } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  SessionUser,
  SignInResult,
  SessionResult,
  RegisterResult,
  InitResult,
} from "@/lib/contract/auth";

type AuthContextValue = {
  user: SessionUser | null;
  loading: boolean;
  signIn: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (
    account: string,
    password: string,
    name: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  /** 重新向主进程校验当前会话 */
  refreshSession: () => Promise<void>;
  /** 会话变化后广播给同一客户端的其他窗口 */
  notifyAuthChanged: () => void;
  /** 机器是否已初始化（是否存在本地账号）：决定登录页默认 Tab 与是否开放注册 */
  hasAccounts: boolean | null;
};

const AUTH_CHANNEL_NAME = "petera:auth";

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  signIn: async () => ({ ok: false, error: "未初始化" }),
  register: async () => ({ ok: false, error: "未初始化" }),
  signOut: async () => {},
  refreshSession: async () => {},
  notifyAuthChanged: () => {},
  hasAccounts: null,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasAccounts, setHasAccounts] = useState<boolean | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const refreshingRef = useRef<Promise<void> | null>(null);

  // 重新校验会话（token 过期 / 账号停用时退出）
  const refreshSession = useCallback(async () => {
    if (refreshingRef.current) return refreshingRef.current;
    if (!getSessionToken()) return;

    const task = (async () => {
      try {
        const res = await invoke<SessionResult>(Channel.authGetSession);
        if (res.ok) setUser(res.user);
        else {
          // 会话已失效才清理；IPC 瞬时失败不踢人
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

  // 同一客户端的其他窗口（如多窗口模式）共享 BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.onmessage = () => {
      void refreshSession();
    };
    channelRef.current = channel;
    return () => {
      channel.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [refreshSession]);

  const notifyAuthChanged = useCallback(() => {
    void refreshSession();
    channelRef.current?.postMessage({ type: "auth-changed" });
  }, [refreshSession]);

  // 启动时恢复会话（有 token 才请求主进程校验）+ 查询机器初始化状态（注册制默认 Tab）
  useEffect(() => {
    let alive = true;
    (async () => {
      const token = getSessionToken();
      if (token) {
        let res: SessionResult | null = null;
        // IPC 启动瞬间偶发不可用：重试一次；transport 错误不再等同于 token 失效，
        // 避免主进程尚未就绪时误清 token 把登录用户踢到登录页。
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await invoke<SessionResult>(Channel.authGetSession);
            break;
          } catch {
            if (attempt === 0) await new Promise((r) => setTimeout(r, 150));
          }
        }
        if (!alive) return;
        if (res) {
          if (res.ok) {
            setUser(res.user);
          } else {
            setSessionToken(null);
          }
        }
        // res === null 表示两次 IPC 均失败：保留 token，后续操作会重新校验
      }
      try {
        const init = await invoke<InitResult>(Channel.authCheckInitialized);
        if (alive && init.ok) setHasAccounts(init.hasAccounts);
      } catch {
        // 初始化状态查询失败时保持 null，登录页按“已初始化”展示
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const signIn = useCallback(async (username: string, password: string) => {
    try {
      const res = await invoke<SignInResult>(Channel.authSignIn, { username, password });
      if (!res.ok) {
        return { ok: false, error: res.error ?? "登录失败" };
      }
      if (res.token) {
        setSessionToken(res.token);
        setUser(res.user);
        return { ok: true };
      }
      return { ok: false, error: "登录失败" };
    } catch {
      return { ok: false, error: "登录服务不可用，请确认桌面客户端已启动" };
    }
  }, []);

  const register = useCallback(async (account: string, password: string, name: string) => {
    try {
      const res = await invoke<RegisterResult>(Channel.authRegister, { account, password, name });
      if (!res.ok) {
        return { ok: false, error: res.error ?? "注册失败" };
      }
      if (res.token) {
        setSessionToken(res.token);
        setUser(res.user);
        setHasAccounts(true);
        return { ok: true };
      }
      return { ok: false, error: "注册失败" };
    } catch {
      return { ok: false, error: "注册服务不可用，请确认桌面客户端已启动" };
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await invoke(Channel.authSignOut);
    } catch {
      // 忽略登出异常，本地会话照常清理
    } finally {
      setSessionToken(null);
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      signIn,
      register,
      signOut,
      refreshSession,
      notifyAuthChanged,
      hasAccounts,
    }),
    [user, loading, signIn, register, signOut, refreshSession, notifyAuthChanged, hasAccounts]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// 客户端路由守卫：未登录重定向登录页（替代原服务端 requireAuth/redirect）
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh_-_var(--titlebar-h,0px))] items-center justify-center text-body text-muted-foreground">
        正在加载…
      </div>
    );
  }
  if (!user) return null;
  return <>{children}</>;
}