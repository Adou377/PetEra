"use client";

// 数据存储：本地 SQLite 路径/大小、打开数据目录、备份与恢复。
// 全部为本地文件操作，不依赖网络。
import { useEffect, useState } from "react";
import { Database, Download, FolderOpen, HardDrive, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  getStorageInfo,
  listBackups,
  createBackup,
  restoreBackup,
  openDataDir,
} from "@/lib/storage/actions";
import type { StorageInfo, BackupEntry } from "@/lib/storage/actions";

function formatBytes(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", { hour12: false });
}

export function StoragePanel() {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [pending, setPending] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);

  const reload = () => {
    getStorageInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
    listBackups()
      .then(setBackups)
      .catch(() => setBackups([]));
  };

  useEffect(() => {
    reload();
  }, []);

  const openDir = async () => {
    const r = await openDataDir();
    if (!r.ok) toast.error(r.error);
  };

  const backupNow = async () => {
    setPending(true);
    try {
      const r = await createBackup();
      if (r.ok) {
        toast.success(r.message ?? "备份完成");
        reload();
      } else {
        toast.error(r.error);
      }
    } finally {
      setPending(false);
    }
  };

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    setPending(true);
    try {
      const r = await restoreBackup({ fileName: restoreTarget.fileName });
      if (r.ok) {
        toast.success(r.message ?? "备份已恢复，应用将自动重启");
        setRestoreTarget(null);
        // 应用会自动重启，此处无需再刷新
      } else {
        toast.error(r.error);
      }
    } finally {
      setPending(false);
    }
  };

  if (!info) {
    return <div className="h-48 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-title font-semibold">
              <Database className="h-4 w-4 text-muted-foreground" />
              本地数据库
            </div>
            <p className="mt-1 text-caption text-muted-foreground">
              全部业务数据保存在本机 SQLite 文件中，断网可正常使用。建议定期备份到外部磁盘。
            </p>
          </div>
          <span className="shrink-0 rounded-md bg-primary-soft px-2 py-0.5 text-caption font-medium text-primary">
            本地模式
          </span>
        </div>

        <dl className="mt-5 space-y-3 text-body">
          <div className="flex items-start justify-between gap-6">
            <dt className="shrink-0 text-muted-foreground">数据库位置</dt>
            <dd className="min-w-0 break-all text-right font-mono text-caption">
              {info.path}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-6">
            <dt className="shrink-0 text-muted-foreground">文件大小</dt>
            <dd className="tabular">{formatBytes(info.sizeBytes)}</dd>
          </div>
          <div className="flex items-center justify-between gap-6">
            <dt className="shrink-0 text-muted-foreground">最后更新</dt>
            <dd className="tabular">{formatTime(info.updatedAt)}</dd>
          </div>
          <div className="flex items-start justify-between gap-6">
            <dt className="shrink-0 text-muted-foreground">备份目录</dt>
            <dd className="min-w-0 break-all text-right font-mono text-caption">
              {info.backupDir}
            </dd>
          </div>
        </dl>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={openDir}>
            <FolderOpen className="h-3.5 w-3.5" />
            打开数据目录
          </Button>
          <Button onClick={backupNow} disabled={pending}>
            <Download className="h-3.5 w-3.5" />
            {pending ? "处理中…" : "立即备份"}
          </Button>
        </div>
      </div>

      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-center gap-2 text-body font-medium">
          <HardDrive className="h-4 w-4 text-muted-foreground" />
          备份记录
        </div>
        <p className="mt-1 text-caption text-muted-foreground">
          备份为 SQLite 一致性快照；恢复会覆盖当前数据并自动重启应用，恢复前也会自动备份当前库。
        </p>

        {backups.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-border/70 px-4 py-10 text-center text-caption text-muted-foreground">
            暂无备份，点击“立即备份”创建第一份快照
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-foreground/10">
            <table className="w-full text-body">
              <thead className="text-caption text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="px-3 py-2 text-left font-medium">备份文件</th>
                  <th className="px-3 py-2 text-left font-medium">大小</th>
                  <th className="px-3 py-2 text-left font-medium">创建时间</th>
                  <th className="px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.fileName} className="border-b border-border/40 last:border-0">
                    <td className="px-3 py-2 font-mono text-caption break-all">{b.fileName}</td>
                    <td className="px-3 py-2 tabular">{formatBytes(b.sizeBytes)}</td>
                    <td className="px-3 py-2 tabular">{formatTime(b.createdAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={pending}
                        onClick={() => setRestoreTarget(b)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        恢复
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={restoreTarget !== null} onOpenChange={(v) => !v && setRestoreTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>恢复此备份？</DialogTitle>
            <DialogDescription>
              将使用「{restoreTarget?.fileName}」覆盖当前数据库，恢复前会自动备份当前库；恢复完成后应用将自动重启。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreTarget(null)} disabled={pending}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={confirmRestore} disabled={pending}>
              <RotateCcw className="h-4 w-4" />
              {pending ? "恢复中…" : "确认恢复"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
