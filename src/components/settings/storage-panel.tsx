"use client";

// 数据存储：本地 SQLite 路径/大小、打开数据目录、备份与恢复。
// 全部为本地文件操作，不依赖网络。
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Database,
  Download,
  FolderCog,
  FolderOpen,
  HardDrive,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Hint } from "@/components/ui/hint";
import { SettingsSection } from "@/components/settings/settings-form";
import { toast } from "sonner";
import {
  getStorageInfo,
  listBackups,
  createBackup,
  restoreBackup,
  openDataDir,
  openBackupDir,
  chooseBackupDir,
  resetBackupDir,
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
  const [infoError, setInfoError] = useState<string | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [dirIssue, setDirIssue] = useState<string | null>(null);
  const [dirPending, setDirPending] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const reload = () => {
    setLoadingInfo(true);
    setInfoError(null);
    setBackupsError(null);
    setReloadToken((token) => token + 1);
  };

  useEffect(() => {
    let cancelled = false;
    getStorageInfo()
      .then((next) => {
        if (!cancelled) {
          setInfo(next);
          // 目录恢复可用后自动收起"目录不存在"的提示
          if (next.backupDirExists) setDirIssue(null);
        }
      })
      .catch((reason: unknown) => {
        // 失败时保留空态提示与重试，不再停留在永久骨架屏
        if (!cancelled) {
          setInfoError(
            reason instanceof Error && reason.message ? reason.message : "数据库信息读取失败"
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    listBackups()
      .then((rows) => {
        if (!cancelled) setBackups(rows);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setBackups([]);
          setBackupsError(
            reason instanceof Error && reason.message ? reason.message : "备份列表读取失败"
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const openDir = async () => {
    const r = await openDataDir();
    if (!r.ok) toast.error(r.error);
  };

  const openBackup = async () => {
    const r = await openBackupDir();
    if (r.ok) {
      setDirIssue(null);
      return;
    }
    if (r.code === "NOT_FOUND") {
      // 不静默失败：在页面上给出重新选择 / 使用默认目录的出口
      setDirIssue(r.error);
      reload();
      return;
    }
    toast.error(r.error);
  };

  const chooseDir = async () => {
    setDirPending(true);
    try {
      const r = await chooseBackupDir(info?.backupDir);
      if (r.ok) {
        setDirIssue(null);
        toast.success(r.message ?? "备份目录已更新");
        reload();
      } else if (r.code !== "CANCELED") {
        // 校验失败由主进程承担，未写入设置；这里只提示
        toast.error(r.error);
      }
    } finally {
      setDirPending(false);
    }
  };

  const useDefaultDir = async () => {
    setDirPending(true);
    try {
      const r = await resetBackupDir();
      if (r.ok) {
        setDirIssue(null);
        toast.success(r.message ?? "已恢复默认备份目录");
        reload();
      } else {
        toast.error(r.error);
      }
    } finally {
      setDirPending(false);
    }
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

  if (loadingInfo) {
    return (
      <SettingsSection>
        <div className="space-y-4" aria-busy="true">
          <div className="h-40 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />
          <div className="h-24 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />
        </div>
      </SettingsSection>
    );
  }

  if (infoError || !info) {
    return (
      <SettingsSection>
        <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="min-w-0 space-y-1">
              <div className="text-body font-medium">数据库信息读取失败</div>
              <p className="text-caption leading-relaxed text-muted-foreground">
                {infoError ?? "暂时无法读取本地数据库信息，请重试。"}
              </p>
            </div>
          </div>
          <Button variant="outline" size="md" className="mt-4" onClick={reload}>
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </Button>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection>
      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-title font-semibold">
              <Database className="h-4 w-4 text-muted-foreground" />
              <span className="relative inline-block pr-5">
                本地数据库
                <Hint>数据仅存本机，建议定期备份</Hint>
              </span>
            </div>
          </div>
          <span className="shrink-0 rounded-md bg-primary-soft px-2 py-0.5 text-caption font-medium text-primary-ink">
            本地模式
          </span>
        </div>

        <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-body">
          <dt className="text-muted-foreground">数据库位置</dt>
          <dd className="min-w-0 break-all font-mono text-caption">{info.path}</dd>
          <dt className="text-muted-foreground">文件大小</dt>
          <dd className="tabular">{formatBytes(info.sizeBytes)}</dd>
          <dt className="text-muted-foreground">最后更新</dt>
          <dd className="tabular">
            {formatTime(info.updatedAt)}
            <span className="ml-1.5 text-caption text-muted-foreground">（数据最后变更）</span>
          </dd>
          <dt className="text-muted-foreground">备份目录</dt>
          <dd className="min-w-0 break-all font-mono text-caption">{info.backupDir}</dd>
        </dl>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={openDir}>
            <FolderOpen className="h-3.5 w-3.5" />
            打开数据目录
          </Button>
          <Button variant="outline" onClick={openBackup}>
            <FolderOpen className="h-3.5 w-3.5" />
            打开备份目录
          </Button>
          <Button onClick={backupNow} disabled={pending}>
            <Download className="h-3.5 w-3.5" />
            {pending ? "处理中…" : "立即备份"}
          </Button>
        </div>
      </div>

      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-body font-medium">
            <FolderCog className="h-4 w-4 text-muted-foreground" />
            <span className="relative inline-block pr-5">
              备份目录
              <Hint>切换目录后旧备份不迁移、不删除</Hint>
            </span>
          </div>
          <span className="rounded-md bg-secondary px-2 py-0.5 text-caption text-muted-foreground">
            {info.backupDirIsDefault ? "默认目录" : "自定义目录"}
          </span>
        </div>
        <p className="mt-3 break-all font-mono text-caption">{info.backupDir}</p>

        {dirIssue ? (
          <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <p className="text-caption font-medium text-destructive">当前备份目录不可用</p>
                <p className="break-all text-caption leading-relaxed text-muted-foreground">
                  {dirIssue}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="md" onClick={chooseDir} disabled={dirPending}>
                重新选择
              </Button>
              {!info.backupDirIsDefault ? (
                <Button variant="outline" size="md" onClick={useDefaultDir} disabled={dirPending}>
                  使用默认目录
                </Button>
              ) : null}
              <Button variant="text" size="md" onClick={reload}>
                重新检测
              </Button>
            </div>
          </div>
        ) : !info.backupDirExists ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-caption text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            目录尚不存在：首次备份时会自动创建；也可以立即选择其他目录。
          </div>
        ) : (
          <p className="mt-2 text-caption text-muted-foreground">目录正常，新备份将写入此处。</p>
        )}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {!info.backupDirIsDefault ? (
            <Button variant="text" onClick={useDefaultDir} disabled={dirPending}>
              使用默认目录
            </Button>
          ) : null}
          <Button variant="outline" onClick={chooseDir} disabled={dirPending}>
            <FolderCog className="h-3.5 w-3.5" />
            {dirPending ? "处理中…" : "选择目录"}
          </Button>
        </div>
      </div>

      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-center gap-1.5 text-body font-medium">
          <HardDrive className="h-4 w-4 text-muted-foreground" />
          <span className="relative inline-block pr-5">
            备份记录
            <Hint>恢复会覆盖当前数据并自动重启</Hint>
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-caption text-muted-foreground">
          <span>当前备份目录：</span>
          <span className="break-all font-mono">{info.backupDir}</span>
        </div>

        {dirIssue ? (
          <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <p className="text-caption font-medium text-destructive">备份目录不可用</p>
                <p className="break-all text-caption leading-relaxed text-muted-foreground">
                  {dirIssue}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="md" onClick={chooseDir} disabled={dirPending}>
                重新选择
              </Button>
              {!info.backupDirIsDefault ? (
                <Button variant="outline" size="md" onClick={useDefaultDir} disabled={dirPending}>
                  使用默认目录
                </Button>
              ) : null}
              <Button variant="text" size="md" onClick={reload}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新检测
              </Button>
            </div>
          </div>
        ) : backupsError ? (
          <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <p className="text-caption leading-relaxed text-muted-foreground">
                备份列表读取失败：{backupsError}
              </p>
            </div>
            <Button variant="outline" size="md" className="mt-3" onClick={reload}>
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        ) : backups.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-border/70 px-4 py-10 text-center text-caption text-muted-foreground">
            暂无备份，点击“立即备份”创建第一份快照
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-foreground/10">
            <table className="w-full text-body">
              <thead className="text-caption text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="px-3 py-2 text-center font-medium">备份文件</th>
                  <th className="px-3 py-2 text-center font-medium">大小</th>
                  <th className="px-3 py-2 text-center font-medium">创建时间</th>
                  <th className="px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                <tr key={b.fileName} className="border-b border-border/40 last:border-0">
                  <td className="px-3 py-2 text-center font-mono text-caption break-all">
                    {b.fileName}
                    {b.schemaVersion && (
                      <span className="mt-0.5 block font-sans text-[10px] text-muted-foreground">
                        数据版本 {b.schemaVersion}
                      </span>
                    )}
                  </td>
                    <td className="px-3 py-2 text-center tabular">{formatBytes(b.sizeBytes)}</td>
                    <td className="px-3 py-2 text-center tabular">{formatTime(b.createdAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        variant="text"
                        size="md"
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

      <ConfirmDialog
        open={restoreTarget !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setRestoreTarget(null);
        }}
        title="恢复此备份？"
        description={`将使用「${restoreTarget?.fileName ?? ""}」覆盖当前数据库，恢复完成后应用会自动重启。${
          restoreTarget?.schemaVersion
            ? "该备份来自较早版本，恢复后应用会自动升级数据结构。"
            : ""
        }`}
        confirmLabel="覆盖并恢复"
        tone="destructive"
        pending={pending}
        onConfirm={() => void confirmRestore()}
      >
        <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>当前数据库会被该备份完整覆盖，此后新增的会员、订单、库存等数据将丢失。</li>
          <li>备份中包含设置数据，恢复后「备份目录」等设置也会回到该备份中的状态。</li>
          <li>恢复前会自动备份当前数据库，回滚点写入当前备份目录。</li>
          <li>恢复过程中请勿关闭应用或断电。</li>
        </ul>
      </ConfirmDialog>
    </SettingsSection>
  );
}
