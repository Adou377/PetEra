"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { getSettings } from "@/app/(app)/settings/actions";
import type { SettingsData } from "@/lib/contract/settings";
import { Button } from "@/components/ui/button";

type SettingsDataContextValue = {
  data: SettingsData | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** 保存成功后局部更新缓存，避免整页重新拉取造成闪烁 */
  mutate: (updater: (previous: SettingsData) => SettingsData) => void;
};

const SettingsDataContext = createContext<SettingsDataContextValue | null>(null);

export function SettingsDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<SettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getSettings()
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(
            reason instanceof Error && reason.message
              ? reason.message
              : "系统设置加载失败，请重试"
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadToken((token) => token + 1);
  }, []);
  const mutate = useCallback((updater: (previous: SettingsData) => SettingsData) => {
    setData((previous) => (previous ? updater(previous) : previous));
  }, []);

  return (
    <SettingsDataContext.Provider value={{ data, loading, error, reload, mutate }}>
      {children}
    </SettingsDataContext.Provider>
  );
}

export function useSettingsData(): SettingsDataContextValue {
  const value = useContext(SettingsDataContext);
  if (!value) {
    throw new Error("useSettingsData 必须在 SettingsDataProvider 内使用");
  }
  return value;
}

/** 设置数据的加载/失败边界：取代各子页各自手写的永久骨架屏 */
export function SettingsDataGate({ children }: { children: ReactNode }) {
  const { data, loading, error, reload } = useSettingsData();

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-28 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />
        <div className="h-20 w-2/3 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />
      </div>
    );
  }

  if (error || !data) {
    const denied = /无权限|permission/i.test(error ?? "");
    return (
      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 space-y-1">
            <div className="text-body font-medium">
              {denied ? "没有系统设置权限" : "系统设置加载失败"}
            </div>
            <p className="text-caption leading-relaxed text-muted-foreground">
              {denied
                ? "请使用老板账号，或让老板在「员工与权限」中为该账号开启「系统设置」权限。"
                : error ?? "暂时无法读取设置，请重试。"}
            </p>
          </div>
        </div>
        {!denied ? (
          <Button variant="outline" size="sm" className="mt-4" onClick={reload}>
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </Button>
        ) : null}
      </div>
    );
  }

  return <>{children}</>;
}
