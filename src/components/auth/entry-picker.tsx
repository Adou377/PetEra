"use client";

// 使用模式入口页内容（仅桌面端）：认证前先选「本机模式 / 云端模式」，选定后进入对应入口并直达该模式。
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Cloud, HardDrive } from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { isDesktopEnv } from "@/lib/ipc/client";
import { isOfflineCredentialSupported, loadLocalCredential } from "@/lib/credential-client";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type { LocalImportStatus } from "@/lib/contract/tenant-import";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { loadOfflineEntry, type OfflineCredentialInfo } from "@/components/auth/offline-entry";

const subscribeNoop = () => () => {};

export function EntryPicker() {
  // 静态导出首屏按桌面端渲染，浏览器水合后转到云端模式入口
  const isDesktop = useSyncExternalStore(subscribeNoop, () => isDesktopEnv(), () => true);
  const router = useRouter();
  const { user, pendingStoreSelect, enterLocalFromCredential } = useAuth();
  const [netOffline, setNetOffline] = useState(false);
  const [offlineCred, setOfflineCred] = useState<OfflineCredentialInfo | null>(null);
  const [entering, setEntering] = useState(false);
  const [importedStoreName, setImportedStoreName] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) router.replace("/cloud");
  }, [isDesktop, router]);

  useEffect(() => {
    if (user || pendingStoreSelect) router.replace("/");
  }, [user, pendingStoreSelect, router]);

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
    if (!isDesktop || !netOffline || !isOfflineCredentialSupported()) return;
    let alive = true;
    loadLocalCredential().then((res) => {
      if (!alive) return;
      setOfflineCred(res.ok && res.credential ? res.credential : null);
    });
    return () => {
      alive = false;
    };
  }, [isDesktop, netOffline]);

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    invoke<LocalImportStatus>(Channel.localImportStatus)
      .then((r) => {
        if (alive && r.ok && r.imported) setImportedStoreName(r.imported.storeName);
      })
      .catch(() => {
        // 状态读取失败不影响入口使用
      });
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  const handleEnterOffline = async () => {
    setEntering(true);
    try {
      const res = await loadOfflineEntry();
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      enterLocalFromCredential(res.credential, res.localToken);
      router.push("/");
    } finally {
      setEntering(false);
    }
  };

  if (!isDesktop) {
    return (
      <p className="text-center text-body text-muted-foreground" aria-busy="true">
        正在前往云端模式…
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <div className="text-center">
        <h2 className="text-title font-semibold">选择使用模式</h2>
      </div>

      {netOffline && offlineCred && (
        <div className="space-y-2.5 rounded-xl border border-border/60 bg-secondary/40 p-3.5">
          <p className="text-caption text-muted-foreground">
            检测到本机凭据：{offlineCred.userName} · {offlineCred.storeName}
          </p>
          <Button
            size="lg"
            fullWidth
            loading={entering}
            loadingLabel="进入中…"
            onClick={handleEnterOffline}
          >
            进入本机数据
          </Button>
        </div>
      )}

      <div className="space-y-3">
        <Button
          type="button"
          variant="outline"
          bareContent
          className="flex w-full cursor-pointer flex-col items-start gap-1 rounded-xl border border-border bg-background px-4 py-3.5 text-left hover:bg-muted/60"
          onClick={() => router.push("/login")}
        >
          <span className="flex items-center gap-2 text-body font-semibold text-foreground">
            <HardDrive className="size-4 text-primary-ink" aria-hidden="true" />
            本机模式
          </span>
          <span className="text-caption font-normal text-muted-foreground">
            数据仅存在本机 · 首次启用后支持断网使用
          </span>
        </Button>

        <Button
          type="button"
          variant="outline"
          bareContent
          className="flex w-full cursor-pointer flex-col items-start gap-1 rounded-xl border border-border bg-background px-4 py-3.5 text-left hover:bg-muted/60"
          onClick={() => router.push("/cloud")}
        >
          <span className="flex items-center gap-2 text-body font-semibold text-foreground">
            <Cloud className="size-4 text-primary-ink" aria-hidden="true" />
            云端模式
          </span>
          <span className="text-caption font-normal text-muted-foreground">
            多老板共管 · 多门店切换 · 数据云端同步
          </span>
        </Button>
      </div>

      {importedStoreName && (
        <p
          role="status"
          className="rounded-xl bg-secondary/40 px-3.5 py-2.5 text-caption leading-relaxed text-muted-foreground"
        >
          本机数据已导入云端模式的「{importedStoreName}」，本机模式中的数据为历史副本，不会与云端同步。
        </p>
      )}

      <p className="text-caption leading-relaxed text-muted-foreground">
        两种模式相互独立，不做运行时切换、数据不双向同步；如需更换使用模式，请在退出登录后重新选择。
      </p>
    </div>
  );
}
