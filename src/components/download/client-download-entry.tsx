"use client";

// 浏览器端「下载桌面客户端」入口（桌面端不渲染，本机已是客户端）：
// - ClientDownloadEntry：登录/注册页卡片底部的设计化下载入口，引导前往 /download 选择安装包
// - ClientDownloadIconButton：系统内顶栏单一图标入口，点开应用内下载弹窗，不跳出当前系统
// 平台检测只用于把入口标题写成「下载 Windows 版客户端」等更贴合当前设备的文案；
// 实际目标选择与下载由 DownloadPanel 统一承载（/download 页与系统内弹窗共用）。
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Download, MonitorDown } from "lucide-react";
import pkg from "../../../package.json";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DownloadPanel } from "@/components/download/download-panel";
import { useIsDesktop } from "@/lib/use-is-desktop";
import {
  DOWNLOAD_TARGETS,
  detectDownloadTarget,
  type DownloadTargetId,
} from "@/lib/download-targets";

export const DOWNLOAD_FROM_AUTH_KEY = "petera.download.from-auth";

function useDetectedTarget(): DownloadTargetId | null {
  const [target, setTarget] = useState<DownloadTargetId | null>(null);

  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const id = detectDownloadTarget({
      userAgent: nav.userAgent ?? "",
      platform: nav.userAgentData?.platform ?? nav.platform ?? "",
      maxTouchPoints: nav.maxTouchPoints,
    });
    if (!id) return;
    // 延迟到下一帧再写入，避免在 effect body 内同步 setState 造成级联渲染
    const timer = setTimeout(() => setTarget(id), 0);
    return () => clearTimeout(timer);
  }, []);

  return target;
}

/** 登录/注册页（浏览器端）卡片底部的桌面客户端下载入口 */
export function ClientDownloadEntry() {
  const isDesktop = useIsDesktop();
  const router = useRouter();
  const target = useDetectedTarget();

  if (isDesktop) return null;

  const detected = target ? DOWNLOAD_TARGETS.find((t) => t.id === target) : null;
  const title = detected ? `下载 ${detected.label} 版客户端` : "下载桌面客户端";

  return (
    <div className="mt-5 border-t border-border/60 pt-4">
      <Button
        variant="outline"
        bareContent
        type="button"
        onClick={() => {
          try {
            sessionStorage.setItem(DOWNLOAD_FROM_AUTH_KEY, "1");
          } catch {
            // 隐私模式可能禁用 storage：返回按钮仍有 /cloud 兜底
          }
          router.push("/download");
        }}
        className="group/client-download flex w-full items-center gap-3 rounded-xl border border-border/70 bg-secondary/40 p-3 text-left hover:border-primary/35 hover:bg-primary-soft/45"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-ink ring-1 ring-primary/10 transition-colors group-hover/client-download:ring-primary/25">
          <MonitorDown className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-label font-semibold text-foreground">{title}</span>
          <span className="mt-0.5 block truncate text-caption text-muted-foreground">
            支持云端协同与单机使用
          </span>
        </span>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-border/70 transition-colors group-hover/client-download:bg-primary-soft group-hover/client-download:text-primary-ink group-hover/client-download:ring-primary/25">
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform group-hover/client-download:translate-x-0.5"
            aria-hidden="true"
          />
        </span>
      </Button>
    </div>
  );
}

/** 系统内下载弹窗：与 /download 页共用 DownloadPanel，全程留在应用内 */
export function DownloadDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>下载桌面客户端</DialogTitle>
          <DialogDescription>
            一个客户端，安装后登录时按需选择云端模式或本机模式
          </DialogDescription>
        </DialogHeader>
        <DownloadPanel version={pkg.version} variant="dialog" />
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 顶栏（浏览器端）下载桌面客户端图标入口：打开应用内弹窗，不跳出系统 */
export function ClientDownloadIconButton() {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);

  if (isDesktop) return null;

  return (
    <>
      <Button
        variant="text"
        size="md"
        iconOnly
        type="button"
        onClick={() => setOpen(true)}
        title="下载桌面客户端"
        aria-label="下载桌面客户端"
        aria-haspopup="dialog"
        className="text-muted-foreground hover:text-foreground"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
      </Button>
      <DownloadDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
