"use client";

// 系统设置 → 云端迁移：桌面端把本机模式数据一次性复制到当前云端模式下的门店（仅空店可用）。
// 流程：本机只读导出（IPC）→ 云端暂存（HTTP 分片）→ 云端单事务落库并重建提醒 → 本机写导入标记。
// 约束：仅桌面端；仅云端模式；仅空门店；一次性复制不自动同步；本机数据保留为历史副本。
import { formatDateTimeWithSeconds as formatTime } from "@/lib/date";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  HardDrive,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { CloudIdentityForm } from "@/components/auth/cloud-identity-form";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { SettingsCard, SettingsSection } from "@/components/settings/settings-form";
import { setPostSignOutPath, useAuth } from "@/providers/auth-provider";
import { loadLocalCredential } from "@/lib/credential-client";
import { invoke, isDesktopEnv } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { clearUpgradeCloudToken, setUpgradeCloudToken } from "@/lib/upgrade-token";
import type {
  LocalImportBeginResult,
  LocalImportChunkResult,
  LocalImportFinishResult,
  LocalImportStatus,
  TenantImportChunkResult,
  TenantImportCommitResult,
  TenantImportPrecheckResult,
  TenantImportStartResult,
} from "@/lib/contract/tenant-import";

const noopSubscribe = () => () => {};


function formatYuanFromCents(cents: string): string {
  try {
    const n = BigInt(cents);
    const neg = n < 0n;
    const abs = neg ? -n : n;
    const yuan = abs / 100n;
    const fen = (abs % 100n).toString().padStart(2, "0");
    return `${neg ? "-" : ""}¥${yuan.toString()}.${fen}`;
  } catch {
    return `¥${cents}`;
  }
}

type ImportSuccess = {
  localStoreName: string;
  storeName: string;
  commit: Extract<TenantImportCommitResult, { ok: true }>;
};

export function CloudImportSection() {
  // 静态导出首屏按桌面端渲染，浏览器水合后立即切换（与认证入口同一策略）
  const isDesktop = useSyncExternalStore(noopSubscribe, () => isDesktopEnv(), () => true);
  const router = useRouter();
  const {
    mode,
    storeId,
    cloudUser,
    loading: authLoading,
    cloudSignOut,
    pendingStoreSelect,
    selectStore,
  } = useAuth();

  const [local, setLocal] = useState<LocalImportStatus | null>(null);
  const [cloud, setCloud] = useState<TenantImportPrecheckResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  // 进度阶段：准备（读取本机）→ 上传分片 → 云端写入校验；只有 commit 成功才算 100%
  const [phase, setPhase] = useState<"preparing" | "uploading" | "finalizing">("preparing");
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [runError, setRunError] = useState<string | null>(null);
  const [success, setSuccess] = useState<ImportSuccess | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [reloginPending, setReloginPending] = useState(false);
  // 本机模式一键迁移到云端模式：内嵌云端身份验证弹窗 + 验证通过后自动开始迁移
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradePickPending, setUpgradePickPending] = useState(false);
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [boundStoreName, setBoundStoreName] = useState<string | null>(null);
  const autoStartRef = useRef(false);

  const cloudReady = mode === "CLOUD" && Boolean(storeId) && Boolean(cloudUser);

  // 本机模式：读取离线凭据中的绑定门店名，升级弹窗里明确告诉用户要登录哪个云端门店
  useEffect(() => {
    if (!isDesktop || mode !== "LOCAL") return;
    let alive = true;
    loadLocalCredential()
      .then((res) => {
        if (alive && res.ok && res.credential) setBoundStoreName(res.credential.storeName);
      })
      .catch(() => {
        // 凭据读取失败不影响升级入口
      });
    return () => {
      alive = false;
    };
  }, [isDesktop, mode]);

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    if (!cloudReady) {
      // 本机使用模式：只检测本机数据，不上云端（云端写入需先完成身份校验）
      invoke<LocalImportStatus>(Channel.localImportStatus)
        .then((localStatus) => {
          if (cancelled) return;
          setLocal(localStatus);
          setCloud(null);
          setLoadError(null);
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setLoadError(e instanceof Error ? e.message : "状态检测失败，请重试");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    Promise.all([
      invoke<LocalImportStatus>(Channel.localImportStatus),
      invoke<TenantImportPrecheckResult>(Channel.tenantImportPrecheck, {}),
    ])
      .then(([localStatus, precheck]) => {
        if (cancelled) return;
        setLocal(localStatus);
        setCloud(precheck);
        setLoadError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setLoadError(e instanceof Error ? e.message : "状态检测失败，请重试");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, cloudReady, storeId, reloadToken]);

  const runImport = useCallback(
    async (targetStoreId: string, targetStoreName: string, overrideToken?: string) => {
      if (!targetStoreId) return;
      if (overrideToken) setUpgradeCloudToken(overrideToken);
      setImporting(true);
      setRunError(null);
      setPhase("preparing");
      setProgress({ done: 0, total: 0 });
      let importId = "";
      try {
        const begin = await invoke<LocalImportBeginResult>(Channel.localImportBegin, {
          targetStoreId,
        });
        if (!begin.ok) throw new Error(begin.error);
        importId = begin.importId;
        const total = begin.manifest.totalChunks;
        setProgress({ done: 0, total });
        setPhase("uploading");

        const started = await invoke<TenantImportStartResult>(Channel.tenantImportStart, {
          importId,
          manifest: begin.manifest,
        });
        if (!started.ok) throw new Error(started.error);

        for (let seq = 0; seq < total; seq++) {
          const piece = await invoke<LocalImportChunkResult>(Channel.localImportChunk, {
            importId,
            seq,
          });
          if (!piece.ok) throw new Error(piece.error);
          const uploaded = await invoke<TenantImportChunkResult>(Channel.tenantImportChunk, {
            importId,
            seq,
            data: piece.data,
          });
          if (!uploaded.ok) throw new Error(uploaded.error);
          setProgress({ done: seq + 1, total });
        }

        setPhase("finalizing");
        const committed = await invoke<TenantImportCommitResult>(Channel.tenantImportCommit, {
          importId,
        });
        if (!committed.ok) throw new Error(committed.error);

        const finished = await invoke<LocalImportFinishResult>(Channel.localImportFinish, {
          importId,
          ok: true,
          targetStoreId,
          storeName: targetStoreName,
        });
        setSuccess({
          localStoreName: begin.manifest.localStoreName,
          storeName: targetStoreName,
          commit: committed,
        });
        setDoneOpen(true);
        if (!finished.ok) {
          toast.warning(`云端导入成功，但本机标记写入失败：${finished.error}`);
        } else {
          toast.success("迁移完成，请重新登录云端模式");
        }
        reload();
      } catch (e) {
        const message = e instanceof Error ? e.message : "导入失败，请重试";
        setRunError(message);
        toast.error(message);
        if (importId) {
          try {
            await invoke(Channel.localImportFinish, { importId, ok: false });
          } catch {
            // 清理失败不影响错误展示
          }
        }
      } finally {
        if (overrideToken) clearUpgradeCloudToken();
        setImporting(false);
      }
    },
    [reload]
  );

  /** 完成后重新登录：退出当前云端会话并回到云端入口，刷新门店名与数据缓存 */
  const handleRelogin = useCallback(async () => {
    setReloginPending(true);
    try {
      setPostSignOutPath("/cloud");
      await cloudSignOut();
      setDoneOpen(false);
      toast.success("已退出登录，请重新登录云端模式");
      router.push("/cloud");
    } finally {
      setReloginPending(false);
    }
  }, [cloudSignOut, router]);

  /** 本机模式内完成云端身份验证：关闭弹窗并自动继续迁移（进入云端模式后由下方自动开始） */
  const handleUpgradeAuthenticated = useCallback(() => {
    setUpgradeOpen(false);
    autoStartRef.current = true;
    reload();
  }, [reload]);

  const handleUpgradePickStore = async (targetId: string) => {
    setUpgradePickPending(true);
    try {
      const res = await selectStore(targetId);
      if (res.ok) {
        setUpgradeOpen(false);
        autoStartRef.current = true;
        reload();
      } else if (!res.needStoreSelect) {
        toast.error(res.error ?? "选择门店失败");
      }
    } finally {
      setUpgradePickPending(false);
    }
  };

  // 本机模式一键迁移：验证通过、云端预检通过后自动开始，无需再点一次
  useEffect(() => {
    if (!autoStartRef.current) return;
    if (!isDesktop || !cloudReady || loading) return;
    if (!local || !cloud) return;
    if (!storeId) return;
    autoStartRef.current = false;
    if (!local.ok || !local.available || local.imported || !local.hasData) return;
    if (!cloud.ok || cloud.imported || !cloud.empty || cloud.blockers.length > 0) return;
    if (local.localBinding && local.localBinding.storeId !== storeId) return;
    const timer = setTimeout(() => {
      void runImport(storeId, cloud.storeName);
    }, 0);
    return () => clearTimeout(timer);
  }, [isDesktop, cloudReady, loading, local, cloud, storeId, runImport]);

  /**
   * 本机模式「一键迁移到联网版」：
   * 先用绑定本机使用时签发的设备凭据静默换取 15 分钟云端短会话（用户无需再次登录）→ 预检 →
   * 自动开始迁移；凭据缺失/失效（旧版绑定）才回退到弹窗登录验证。
   */
  const handleLocalUpgrade = useCallback(async () => {
    if (!local || !local.ok || !local.localBinding) {
      setUpgradeOpen(true);
      return;
    }
    const targetStoreId = local.localBinding.storeId;
    const acquire = window.desktop?.upgrade?.acquireToken;
    if (!acquire) {
      setUpgradeOpen(true);
      return;
    }
    setRunError(null);
    setUpgradeBusy(true);
    try {
      const acquired = await acquire({ targetStoreId });
      if (!acquired.ok) {
        if (acquired.code === "NO_KEY" || acquired.code === "REJECTED") {
          // 无设备凭据（旧版绑定/已清理）或已失效：回退一次云端身份验证
          setUpgradeOpen(true);
          return;
        }
        throw new Error(acquired.error);
      }
      if (acquired.storeId !== targetStoreId) {
        throw new Error("云端返回的门店与本机绑定不一致，请到云端模式处理");
      }
      // 预检：确认绑定门店仍是空店
      setUpgradeCloudToken(acquired.token);
      let pre: TenantImportPrecheckResult;
      try {
        pre = await invoke<TenantImportPrecheckResult>(Channel.tenantImportPrecheck, {});
      } finally {
        clearUpgradeCloudToken();
      }
      if (!pre.ok) throw new Error(pre.error);
      if (!pre.empty || pre.imported || pre.blockers.length > 0) {
        throw new Error(pre.blockers[0] ?? "绑定的门店不满足迁移条件");
      }
      await runImport(acquired.storeId, acquired.storeName, acquired.token);
    } catch (e) {
      const message = e instanceof Error ? e.message : "迁移启动失败，请重试";
      setRunError(message);
      toast.error(message);
    } finally {
      setUpgradeBusy(false);
    }
  }, [local, runImport]);

  // 进度分配：准备 3% → 上传分片 5%~85% → 云端写入校验 92% → commit 成功后才显示 100%
  const pct =
    phase === "preparing"
      ? 3
      : phase === "uploading"
        ? Math.min(85, 5 + Math.round((progress.done / Math.max(1, progress.total)) * 80))
        : 92;

  function renderBody() {
    // 浏览器端不可达：SettingsSectionView 已按 desktopOnly 拦截并展示说明页
    if (authLoading) {
      return (
        <SettingsCard>
          <p className="text-body text-muted-foreground" aria-busy="true">
            正在校验登录状态…
          </p>
        </SettingsCard>
      );
    }

    if (loading) {
      return (
        <SettingsCard>
          <p className="text-body text-muted-foreground" aria-busy="true">
            正在检测本机数据与云端状态…
          </p>
        </SettingsCard>
      );
    }

    if (loadError) {
      return (
        <SettingsCard title="状态检测失败">
          <div role="alert" className="space-y-3">
            <p className="text-body text-destructive">{loadError}</p>
            <Button variant="secondary" onClick={reload}>
              <RefreshCw className="size-4" aria-hidden="true" />
              重新检测
            </Button>
          </div>
        </SettingsCard>
      );
    }

    if (!local || !local.ok) {
      return (
        <SettingsCard title="本机数据不可读取">
          <div role="alert" className="space-y-3">
            <p className="text-body text-destructive">
              {local && !local.ok ? local.error : "本机数据状态读取失败"}
            </p>
            <Button variant="secondary" onClick={reload}>
              <RefreshCw className="size-4" aria-hidden="true" />
              重新检测
            </Button>
          </div>
        </SettingsCard>
      );
    }

    if (!local.available) {
      return (
        <SettingsCard title="本机数据不可读取">
          <div role="alert" className="space-y-3">
            <p className="text-body text-destructive">{local.reason ?? "本机数据不可读取"}</p>
            <Button variant="secondary" onClick={reload}>
              <RefreshCw className="size-4" aria-hidden="true" />
              重新检测
            </Button>
          </div>
        </SettingsCard>
      );
    }

    if (local.imported) {
      const mark = local.imported;
      return (
        <SettingsCard title="本机数据已导入云端" badge={<span className="text-caption text-muted-foreground">一次性导入</span>}>
          <div className="space-y-2">
            <p className="flex items-start gap-2 text-body text-foreground">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              <span>
                已于 {formatTime(mark.at)} 导入到云端模式的「{mark.storeName || "未知门店"}」。
              </span>
            </p>
            <p className="text-caption leading-relaxed text-muted-foreground">
              本机数据仅作为历史副本保留，不会再自动同步到云端；本机数据只能导入一次，不能重复导入。
              {mark.storeId !== storeId
                ? " 该次导入的目标不是当前门店，当前门店无法再次导入本机数据。"
                : ""}
            </p>
            <div className="pt-2">
              <Button variant="secondary" onClick={reload}>
                <RefreshCw className="size-4" aria-hidden="true" />
                刷新状态
              </Button>
            </div>
          </div>
        </SettingsCard>
      );
    }

    if (!local.hasData) {
      return (
        <SettingsCard title="云端迁移">
          <EmptyState
            icon={<HardDrive className="size-5" aria-hidden="true" />}
            title="本机没有可导入的业务数据"
            hint="检测到本机库只有初始设置、没有会员/订单/商品等业务数据，无需迁移；可直接登录云端模式开始经营。"
          />
        </SettingsCard>
      );
    }

    // ===== 本机模式：一键迁移到云端模式（身份验证 → 自动迁移 → 重新登录云端模式）=====
    if (mode === "LOCAL") {
      return (
        <SettingsCard
          title="一键迁移到云端模式"
          description="把本机模式数据一次性迁移到云端模式；迁移完成后重新登录云端模式即可继续经营。"
        >
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-secondary/40 p-4 ring-1 ring-foreground/5">
                <div className="text-caption text-muted-foreground">来源：本机模式</div>
                <div className="mt-1 text-body font-medium text-foreground">
                  {local.localStoreName || "本机门店"}
                </div>
              </div>
              <div className="rounded-xl bg-secondary/40 p-4 ring-1 ring-foreground/5">
                <div className="text-caption text-muted-foreground">去向：云端模式</div>
                <div className="mt-1 text-body font-medium text-foreground">
                  {local.localBinding
                    ? boundStoreName || "已绑定的门店"
                    : "登录后确认（可选空门店或注册并开店）"}
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "会员", value: local.counts.members },
                { label: "宠物", value: local.counts.pets },
                { label: "订单", value: local.counts.orders },
                { label: "商品", value: local.counts.products },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-card p-3 ring-1 ring-foreground/10">
                  <dt className="text-caption text-muted-foreground">{item.label}</dt>
                  <dd className="mt-0.5 text-title font-semibold tabular-nums text-foreground">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>

            <div
              role="note"
              className="space-y-1.5 rounded-xl bg-amber-500/8 px-4 py-3 text-caption leading-relaxed text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300"
            >
              <p className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                升级前请确认
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>一键迁移会把本机全部业务数据一次性复制到云端模式的门店，本机与云端之后不再同步；后续统一在云端模式录入。</li>
                <li>本机数据会保留为历史副本，不会被删除或修改；如为了留档，可先在「数据备份」创建备份。</li>
                <li>仅可迁移到尚未录入业务数据的空门店，迁移开始后不能在本应用中撤销。</li>
                <li>点击后会自动验证本机绑定凭据并开始迁移，无需再次输入账号密码；仅在凭据失效时才会要求登录验证。</li>
              </ul>
            </div>

            {runError && (
              <div
                role="alert"
                className="rounded-xl bg-destructive/10 px-4 py-3 text-caption text-destructive"
              >
                迁移失败：{runError}
              </div>
            )}

            {importing && (
              <div className="space-y-2" aria-busy="true">
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="迁移进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-valuetext={
                    phase === "uploading"
                      ? `上传中 ${progress.done}/${progress.total}`
                      : phase === "finalizing"
                        ? "正在写入云端并校验"
                        : "正在准备本机数据"
                  }
                >
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-caption text-muted-foreground" aria-live="polite">
                  {phase === "preparing"
                    ? "正在读取本机数据并生成快照…"
                    : phase === "uploading"
                      ? `正在上传数据（${progress.done}/${progress.total}）…`
                      : "正在写入云端并校验数据，请保持网络连接，不要关闭应用…"}
                </p>
              </div>
            )}

            {upgradeBusy && !importing && (
              <p className="text-caption text-muted-foreground" aria-busy="true" aria-live="polite">
                正在验证本机升级凭据并检查云端状态…
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                size="lg"
                loading={importing || upgradeBusy}
                loadingLabel="正在迁移…"
                disabled={importing || upgradeBusy}
                onClick={() => void handleLocalUpgrade()}
              >
                一键迁移到云端模式
              </Button>
              <Button
                variant="secondary"
                disabled={importing || upgradeBusy}
                onClick={reload}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                重新检测
              </Button>
            </div>
          </div>
        </SettingsCard>
      );
    }

    if (!cloudReady) {
      return (
        <SettingsCard title="云端迁移">
          <EmptyState
            icon={<CloudUpload className="size-5" aria-hidden="true" />}
            title="请先登录云端模式"
            hint="请登录云端模式并选定要迁移到的门店后，再把本机数据一次性复制上去；也可以退出后从本机模式入口重新进入迁移流程。"
            action={
              <Button variant="primary" size="lg" render={<Link href="/cloud" />}>
                前往云端模式
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            }
          />
        </SettingsCard>
      );
    }

    if (!storeId) return null;

    if (local.localBinding && local.localBinding.storeId !== storeId) {
      return (
        <SettingsCard title="无法导入到当前门店">
          <div role="alert" className="space-y-2">
            <p className="text-body text-destructive">
              本机已绑定其他门店，不能把本机数据导入到当前门店。
            </p>
            <p className="text-caption text-muted-foreground">
              如需导入本机数据，请切换到本机绑定的门店再试。
            </p>
          </div>
        </SettingsCard>
      );
    }

    if (!cloud) return null;
    if (!cloud.ok) {
      return (
        <SettingsCard title="云端状态检测失败">
          <div role="alert" className="space-y-3">
            <p className="text-body text-destructive">{cloud.error}</p>
            <Button variant="secondary" onClick={reload}>
              <RefreshCw className="size-4" aria-hidden="true" />
              重新检测
            </Button>
          </div>
        </SettingsCard>
      );
    }

    if (cloud.imported) {
      return (
        <SettingsCard title="当前门店已导入过数据">
          <div role="alert" className="space-y-2">
            <p className="text-body text-foreground">
              门店「{cloud.storeName}」已于 {formatTime(cloud.importedAt)} 导入过本机数据。
            </p>
            <p className="text-caption text-muted-foreground">
              每个门店只允许导入一次，不能重复导入或合并。
            </p>
          </div>
        </SettingsCard>
      );
    }

    if (!cloud.empty || cloud.blockers.length > 0) {
      return (
        <SettingsCard title="当前门店不可导入">
          <div role="alert" className="space-y-2">
            <p className="flex items-start gap-2 text-body text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{cloud.blockers[0] ?? "目标门店不满足导入条件"}</span>
            </p>
            <p className="text-caption leading-relaxed text-muted-foreground">
              仅支持把本机数据导入到刚注册、尚未录入任何业务数据的空门店；如果门店已经使用过，请在云端继续使用或新建空门店后导入。
            </p>
            <div className="pt-2">
              <Button variant="secondary" onClick={reload}>
                <RefreshCw className="size-4" aria-hidden="true" />
                重新检测
              </Button>
            </div>
          </div>
        </SettingsCard>
      );
    }

    // 可导入：摘要与确认
    return (
      <div className="space-y-5">
        <SettingsCard
          title="导入到云端模式"
          description="把本机「本机模式」期间的全部业务数据一次性复制到当前云端模式的门店；仅桌面端可用，仅空门店可用，不是同步。"
        >
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-secondary/40 p-4 ring-1 ring-foreground/5">
                <div className="text-caption text-muted-foreground">来源：本机数据</div>
                <div className="mt-1 text-body font-medium text-foreground">
                  {local.localStoreName || "本机门店"}
                </div>
              </div>
              <div className="rounded-xl bg-secondary/40 p-4 ring-1 ring-foreground/5">
                <div className="text-caption text-muted-foreground">去向：云端模式（当前登录）</div>
                <div className="mt-1 text-body font-medium text-foreground">{cloud.storeName}</div>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "会员", value: local.counts.members },
                { label: "宠物", value: local.counts.pets },
                { label: "订单", value: local.counts.orders },
                { label: "商品", value: local.counts.products },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-card p-3 ring-1 ring-foreground/10">
                  <dt className="text-caption text-muted-foreground">{item.label}</dt>
                  <dd className="mt-0.5 text-title font-semibold tabular-nums text-foreground">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>

            <div
              role="note"
              className="space-y-1.5 rounded-xl bg-amber-500/8 px-4 py-3 text-caption leading-relaxed text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300"
            >
              <p className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                导入前请确认
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>这是一次性复制，导入完成后本机与云端不再同步；后续请统一在云端模式录入。</li>
                <li>本机数据会保留为历史副本，不会被删除或修改。</li>
                <li>仅可导入到空门店，导入后不能在本应用中撤销。</li>
                <li>员工名册、会员与储值余额、订单、套餐、寄养、库存批次、提成、优惠券等业务数据将全部迁移。</li>
              </ul>
            </div>

            {runError && (
              <div role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-caption text-destructive">
                上次导入失败：{runError}
              </div>
            )}

            {importing && (
              <div className="space-y-2" aria-busy="true">
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="迁移进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-valuetext={
                    phase === "uploading"
                      ? `上传中 ${progress.done}/${progress.total}`
                      : phase === "finalizing"
                        ? "正在写入云端并校验"
                        : "正在准备本机数据"
                  }
                >
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-caption text-muted-foreground" aria-live="polite">
                  {phase === "preparing"
                    ? "正在读取本机数据并生成快照…"
                    : phase === "uploading"
                      ? `正在上传数据（${progress.done}/${progress.total}）…`
                      : "正在写入云端并校验数据，请保持网络连接，不要关闭应用…"}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                size="lg"
                loading={importing}
                loadingLabel="正在导入…"
                disabled={importing}
                onClick={() => setConfirmOpen(true)}
              >
                开始导入到云端模式
              </Button>
              <Button variant="secondary" disabled={importing} onClick={reload}>
                <RefreshCw className="size-4" aria-hidden="true" />
                重新检测
              </Button>
            </div>
          </div>
        </SettingsCard>

        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="确认开始迁移"
          description={`将把本机门店「${local.localStoreName || "本机门店"}」的全部业务数据一次性复制到云端模式的「${cloud.storeName}」门店。`}
          confirmLabel="确认并开始迁移"
          cancelLabel="取消"
          onConfirm={() => {
            setConfirmOpen(false);
            void runImport(storeId, cloud.storeName);
          }}
        >
          <ul className="list-disc space-y-1 pl-5">
            <li>一次性复制：迁移后本机与云端不再同步，本机数据保留为历史副本。</li>
            <li>仅可迁移到空门店，开始后不能在本应用中撤销。</li>
            <li>会员、宠物、订单、储值、套餐、寄养、库存批次、员工与提成、优惠券等将全部迁移。</li>
          </ul>
        </ConfirmDialog>
      </div>
    );
  }

  // 导入成功：展示对账摘要（优先于导入后的状态刷新；本机一键升级与云端模式共用）
  if (success && isDesktop) {
    const m = success.commit.metrics;
    return (
      <SettingsSection>
        <SettingsCard title="迁移完成">
          <div className="space-y-4">
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label="迁移进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={100}
              aria-valuetext="迁移完成"
            >
              <div className="h-full w-full rounded-full bg-success" />
            </div>
            <p className="flex items-start gap-2 text-body text-foreground">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
              <span>
                本机门店「{success.localStoreName}」的数据已全部迁移到云端模式的「{success.storeName}」门店。
              </span>
            </p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "会员", value: m.memberCount },
                { label: "宠物", value: m.petCount },
                { label: "订单", value: m.orderCount },
                { label: "营业额", value: formatYuanFromCents(m.orderActualCents) },
                { label: "商品", value: m.productCount },
                { label: "库存件数", value: m.productStockSum },
                { label: "套餐", value: m.packageCount },
                { label: "重建提醒", value: success.commit.reminderCreated },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-card p-3 ring-1 ring-foreground/10">
                  <dt className="text-caption text-muted-foreground">{item.label}</dt>
                  <dd className="mt-0.5 text-body font-semibold tabular-nums text-foreground">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-caption leading-relaxed text-muted-foreground">
              导入时间：{formatTime(success.commit.importedAt)}。本机数据仍保留在本机作为历史副本，不会再与云端同步；请重新登录云端模式以刷新门店名称与数据，后续业务直接在云端模式录入。
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                size="lg"
                loading={reloginPending}
                loadingLabel="正在退出…"
                onClick={() => void handleRelogin()}
              >
                重新登录
              </Button>
            </div>
          </div>
        </SettingsCard>
        <DoneDialog
          open={doneOpen}
          onOpenChange={setDoneOpen}
          success={success}
          reloginPending={reloginPending}
          onRelogin={() => void handleRelogin()}
        />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection>
      {renderBody()}
      {/* 本机模式迁移到云端模式：云端身份验证（本机模式不保留云端登录态），验证通过后自动开始迁移 */}
      <Dialog
        open={upgradeOpen}
        onOpenChange={(next) => !upgradePickPending && setUpgradeOpen(next)}
      >
        <DialogContent size="form">
          {pendingStoreSelect ? (
            <>
              <DialogHeader>
                <DialogTitle>选择要迁移到的门店</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <p className="text-caption leading-relaxed text-muted-foreground">
                  该账号可管理多家门店，请选择要接收本机数据的门店；仅空门店可以迁移，本机已绑定时请选择绑定的门店。
                </p>
                <div className="space-y-2">
                  {pendingStoreSelect.stores.map((s) => (
                    <Button
                      key={s.id}
                      variant="outline"
                      size="lg"
                      fullWidth
                      disabled={upgradePickPending}
                      onClick={() => void handleUpgradePickStore(s.id)}
                    >
                      {s.name}
                    </Button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>验证云端账号，开始迁移</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <p className="text-caption leading-relaxed text-muted-foreground">
                  本机模式不保留云端登录状态：请用启用「本机模式」时的云端账号验证一次，验证通过后立即开始迁移
                  {boundStoreName ? `到云端模式的「${boundStoreName}」门店` : "到云端模式"}；迁移完成后重新登录云端模式即可。
                </p>
                <CloudIdentityForm
                  variant="upgrade"
                  registerEnabled={!(local && local.ok && local.localBinding)}
                  onAuthenticated={handleUpgradeAuthenticated}
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

/** 迁移完成弹窗：进度条满（100%）+ 对账摘要 + 明确的重新登录下一步 */
function DoneDialog({
  open,
  onOpenChange,
  success,
  reloginPending,
  onRelogin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  success: ImportSuccess | null;
  reloginPending: boolean;
  onRelogin: () => void;
}) {
  if (!success) return null;
  const m = success.commit.metrics;
  return (
    <Dialog open={open} onOpenChange={(next) => !reloginPending && onOpenChange(next)}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>迁移完成</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="迁移进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={100}
            aria-valuetext="迁移完成"
          >
            <div className="h-full w-full rounded-full bg-success" />
          </div>
          <p className="flex items-start gap-2 text-body text-foreground">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            <span>
              本机数据已全部迁移到云端模式的「{success.storeName}」门店：会员 {m.memberCount} 位、宠物{" "}
              {m.petCount} 只、订单 {m.orderCount} 笔、商品 {m.productCount} 件。
            </span>
          </p>
          <p className="text-caption leading-relaxed text-muted-foreground">
            请重新登录云端模式，以刷新门店名称与数据；本机数据仍保留为历史副本，不会再与云端同步。
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={reloginPending}
            onClick={() => onOpenChange(false)}
          >
            稍后
          </Button>
          <Button
            variant="primary"
            loading={reloginPending}
            loadingLabel="正在退出…"
            onClick={onRelogin}
          >
            重新登录
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
