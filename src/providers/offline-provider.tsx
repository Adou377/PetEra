"use client";

// 联网模式断网降级（FR-08）：监听 online/offline，禁用写操作入口并附原因；
// 桌面单机 LOCAL 模式不受影响（断网仍全功能）。
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useAuth } from "./auth-provider";
import { OFFLINE_WRITE_MESSAGE } from "@/lib/offline-cache";

type OfflineContextValue = {
  isOffline: boolean;
  canWrite: boolean;
  message: string;
};

const OfflineContext = createContext<OfflineContextValue>({
  isOffline: false,
  canWrite: true,
  message: OFFLINE_WRITE_MESSAGE,
});

export function useOffline() {
  return useContext(OfflineContext);
}

/** 允许在断网时继续使用的按钮（退出登录、窗口控制、主题切换等） */
const ALLOWED_OFFLINE_SELECTOR =
  "[data-offline-allowed], header button, [data-slot='dialog-close'], [role='alert'] button";

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const { mode } = useAuth();
  const [browserOffline, setBrowserOffline] = useState(false);
  const active = mode === "CLOUD" && browserOffline;

  useEffect(() => {
    const sync = () => setBrowserOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.offline = "true";
    else delete root.dataset.offline;

    if (!active) return;
    const originals = new Map<HTMLButtonElement, boolean>();
    const apply = (btn: HTMLButtonElement) => {
      if (btn.matches(ALLOWED_OFFLINE_SELECTOR)) return;
      if (!originals.has(btn)) originals.set(btn, btn.disabled);
      btn.disabled = true;
      if (!btn.title) btn.title = "联网后可用";
    };
    const scan = () => {
      document.querySelectorAll<HTMLButtonElement>("button").forEach(apply);
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      originals.forEach((disabled, btn) => {
        btn.disabled = disabled;
      });
    };
  }, [active]);

  const value = useMemo(
    () => ({ isOffline: active, canWrite: !active, message: OFFLINE_WRITE_MESSAGE }),
    [active]
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}
