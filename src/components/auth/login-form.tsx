"use client";

// 本机模式入口（仅桌面端）：
// - 首次启用：入口内完成一次云端身份校验 → 自动签发离线凭据并绑定本地库 → 进入本机模式（不再二次询问使用方式）
// - 断网：有有效离线凭据可直接进入本机数据；无凭据则提示需联网校验
// - 浏览器访问：无本机模式，直接转到云端模式入口 /cloud
// 开发阶段不做旧本机账号兼容（不提供纯本地注册与本地账号密码登录）。
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { invoke, isDesktopEnv } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { getCloudToken } from "@/lib/tenant-cache";
import { loadLocalCredential, setDesktopMode } from "@/lib/credential-client";
import { Button } from "@/components/ui/button";
import { SizeTransition } from "@/components/ui/size-transition";
import { toast } from "sonner";
import { CloudIdentityForm } from "@/components/auth/cloud-identity-form";
import { AuthCrossEntryLinks } from "@/components/auth/auth-entry-links";
import { loadOfflineEntry, type OfflineCredentialInfo } from "@/components/auth/offline-entry";
import type { LocalImportStatus } from "@/lib/contract/tenant-import";

const subscribeNoop = () => () => {};

export function LoginForm() {
  // 静态导出 HTML 供 Electron 加载，服务端快照固定为桌面端；浏览器水合后立即转到云端模式入口。
  const isDesktop = useSyncExternalStore(subscribeNoop, () => isDesktopEnv(), () => true);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pendingStoreSelect, selectStore, enterLocalFromCredential } = useAuth();

  const [netOffline, setNetOffline] = useState(false);
  const [credChecked, setCredChecked] = useState(false);
  const [offlineCred, setOfflineCred] = useState<OfflineCredentialInfo | null>(null);
  const [bindState, setBindState] = useState<"idle" | "binding" | "error">("idle");
  const [bindError, setBindError] = useState<string | null>(null);
  const [enteringOffline, setEnteringOffline] = useState(false);
  const [selectingStore, setSelectingStore] = useState(false);
  const [importedStoreName, setImportedStoreName] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    invoke<LocalImportStatus>(Channel.localImportStatus)
      .then((r) => {
        if (alive && r.ok && r.imported) setImportedStoreName(r.imported.storeName);
      })
      .catch(() => {
        // 状态读取失败不影响本机入口使用
      });
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  useEffect(() => {
    if (!isDesktop) router.replace("/cloud");
  }, [isDesktop, router]);

  useEffect(() => {
    const sync = () => setNetOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    // 非桌面端 loadLocalCredential 直接返回不支持，统一走异步回调避免 effect 内同步 setState
    loadLocalCredential().then((res) => {
      if (!alive) return;
      setOfflineCred(res.ok && res.credential ? res.credential : null);
      setCredChecked(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const goNext = () => {
    const next = searchParams.get("next");
    router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
  };

  // 云端身份校验已通过（单店直接通过，或多店已选定门店）→ 签发离线凭据 + 绑定本地库 + 进入本机
  const handleBindLocal = async () => {
    setBindState("binding");
    setBindError(null);
    try {
      const cloudToken = getCloudToken();
      if (!cloudToken) {
        setBindError("云端会话已过期，请重新校验账号");
        setBindState("error");
        return;
      }
      // 桌面专属 IPC：主进程向云端复核会话后签发离线凭据、绑定本地租户并签发本地会话
      const res = await invoke<{ ok: boolean; error?: string; localToken?: string }>(
        Channel.cloudIssueOfflineCredential,
        { cloudToken }
      );
      if (!res.ok || !res.localToken) {
        setBindError(res.error ?? "本机模式初始化失败");
        setBindState("error");
        return;
      }
      const loaded = await loadLocalCredential();
      if (!loaded.ok || !loaded.credential) {
        setBindError(loaded.error ?? "离线凭据校验失败");
        setBindState("error");
        return;
      }
      enterLocalFromCredential(loaded.credential, res.localToken);
      toast.success("本机模式已开启，数据仅保存在本机");
      goNext();
    } catch (e) {
      setBindError(e instanceof Error ? e.message : "本机模式初始化失败");
      setBindState("error");
    }
  };

  const handleEnterOffline = async () => {
    setEnteringOffline(true);
    try {
      const res = await loadOfflineEntry();
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      enterLocalFromCredential(res.credential, res.localToken);
      goNext();
    } finally {
      setEnteringOffline(false);
    }
  };

  const handleEnterCloudInstead = () => {
    setDesktopMode("CLOUD");
    goNext();
  };

  // 浏览器端没有本机 SQLite 租户上下文：重定向到云端模式入口
  if (!isDesktop) {
    return (
      <p className="text-center text-body text-muted-foreground" aria-busy="true">
        正在前往云端模式…
      </p>
    );
  }

  let body: ReactNode;

  if (!credChecked) {
    body = (
      <p className="text-center text-body text-muted-foreground" aria-busy="true">
        正在校验本机状态…
      </p>
    );
  } else if (pendingStoreSelect) {
    body = (
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-title font-semibold">选择要进入的门店</h2>
          <p className="text-body text-muted-foreground">
            选定门店后将开启本机模式，本地数据仅保存在本机，不自动同步到云端。
          </p>
        </div>
        <div className="space-y-2">
          {pendingStoreSelect.stores.map((s) => (
            <Button
              key={s.id}
              variant="outline"
              size="lg"
              fullWidth
              disabled={selectingStore}
              onClick={async () => {
                setSelectingStore(true);
                try {
                  const res = await selectStore(s.id);
                  if (res.ok) await handleBindLocal();
                  else if (!res.needStoreSelect) toast.error(res.error ?? "选择门店失败");
                } finally {
                  setSelectingStore(false);
                }
              }}
            >
              {s.name}
            </Button>
          ))}
        </div>
      </div>
    );
  } else if (bindState === "binding") {
    body = (
      <div className="space-y-3 text-center" aria-busy="true">
        <h2 className="text-title font-semibold">正在开启本机模式…</h2>
        <p className="text-body text-muted-foreground">
          正在签发本机凭据并绑定本地数据，请稍候。
        </p>
      </div>
    );
  } else if (bindState === "error") {
    body = (
      <div role="alert" className="space-y-3">
        <div className="space-y-1">
          <h2 className="text-title font-semibold">本机模式开启失败</h2>
          <p className="text-body text-muted-foreground">{bindError ?? "本机模式初始化失败"}</p>
        </div>
        <Button size="lg" fullWidth onClick={handleBindLocal}>
          <RefreshCw />
          重试开启本机模式
        </Button>
        <Button variant="secondary" size="lg" fullWidth onClick={handleEnterCloudInstead}>
          暂用云端模式进入
        </Button>
      </div>
    );
  } else if (netOffline && offlineCred) {
    // 断网启动：有有效离线凭据可进入本机数据
    body = (
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-title font-semibold">离线进入本机数据</h2>
          <p className="text-body text-muted-foreground">
            当前无网络，已通过本机安全凭据校验：{offlineCred.userName} · {offlineCred.storeName}。数据仅保存在本机。
          </p>
        </div>
        <Button
          size="lg"
          fullWidth
          loading={enteringOffline}
          loadingLabel="进入中…"
          onClick={handleEnterOffline}
        >
          进入本机数据
        </Button>
      </div>
    );
  } else if (netOffline) {
    body = (
      <div role="alert" className="space-y-2 text-center">
        <h2 className="text-title font-semibold">首次使用本机需联网校验</h2>
        <p className="text-body text-muted-foreground">
          请连接网络后重试；未通过联网校验前不可进入本机模式。
        </p>
      </div>
    );
  } else {
    // 首次启用本机模式：入口内完成一次云端身份校验，成功后自动绑定本机
    body = (
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-title font-semibold">首次启用本机模式</h2>
          <p className="text-caption text-muted-foreground">
            本机模式需先通过云端完成一次身份校验并签发本机凭据；校验后数据仅保存在本机，不自动同步到云端。
          </p>
        </div>
        <CloudIdentityForm variant="local" onAuthenticated={handleBindLocal} />
      </div>
    );
  }

  return (
    <>
      <SizeTransition>{body}</SizeTransition>
      {importedStoreName ? (
        <p
          role="status"
          className="mt-3 text-center text-caption leading-relaxed text-muted-foreground"
        >
          本机数据已导入云端模式的「{importedStoreName}」，当前本机数据为历史副本，不会与云端同步。
        </p>
      ) : null}
      <div className="mt-5 text-center">
        <AuthCrossEntryLinks current="login" />
      </div>
    </>
  );
}
