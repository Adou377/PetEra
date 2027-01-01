"use client";

// 下载应用入口（FR-11）：按系统自动检测目标平台，支持手动切换五目标；
// 桌面客户端是单一完整应用，安装后登录时可选「云端模式」或「本机模式」，
// 不按使用方式拆分安装包。variant="dialog" 供系统内弹窗复用同一份实现。
import { useEffect, useState } from "react";
import { Cloud, Download, HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  DOWNLOAD_TARGETS,
  detectDownloadTarget,
  downloadUrlFor,
  type DownloadTargetId,
} from "@/lib/download-targets";

const CLIENT_MODES = [
  {
    icon: Cloud,
    title: "云端模式",
    desc: "多老板共管、多门店切换，数据云端同步",
  },
  {
    icon: HardDrive,
    title: "本机模式",
    desc: "数据仅存本机，首次启用后支持断网使用",
  },
];

export function DownloadPanel({
  version,
  variant = "page",
}: {
  version: string;
  variant?: "page" | "dialog";
}) {
  const [target, setTarget] = useState<DownloadTargetId>("win-x64");
  const [detected, setDetected] = useState(false);
  const [showUrl, setShowUrl] = useState(false);

  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const id = detectDownloadTarget({
      userAgent: nav.userAgent ?? "",
      platform: nav.userAgentData?.platform ?? nav.platform ?? "",
      maxTouchPoints: nav.maxTouchPoints,
    });
    if (!id) return;
    // 延迟到下一帧再写入，避免在 effect body 内同步 setState 造成级联渲染
    const timer = setTimeout(() => {
      setTarget(id);
      setDetected(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const current = DOWNLOAD_TARGETS.find((t) => t.id === target) ?? DOWNLOAD_TARGETS[0]!;
  const url = downloadUrlFor(current, version);
  const versionPill = (
    <span className="rounded-full bg-secondary px-2 py-0.5 text-caption text-muted-foreground">
      版本 {version}
    </span>
  );

  const modeBlock = (
    <div className="space-y-2.5">
      {variant === "dialog" ? (
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-label font-semibold text-foreground">一个客户端，支持云端协同与单机使用</h3>
          {versionPill}
        </div>
      ) : null}
      <div className={cn("grid gap-2", variant === "page" ? "grid-cols-2" : "grid-cols-1")}>
        {CLIENT_MODES.map((m) => (
          <div
            key={m.title}
            className="rounded-xl border border-border/60 bg-background p-3"
          >
            <div className="flex items-center gap-1.5 text-label font-medium text-foreground">
              <m.icon className="h-3.5 w-3.5 shrink-0 text-primary-ink" aria-hidden="true" />
              {m.title}
            </div>
            <p className="mt-1 text-caption leading-relaxed text-muted-foreground">{m.desc}</p>
          </div>
        ))}
      </div>
      <p className="text-caption leading-relaxed text-muted-foreground">
        安装后登录时按需选择使用模式，数据相互独立，无需下载不同安装包。
      </p>
    </div>
  );

  const platformBlock = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-label font-semibold text-foreground">选择安装包平台</h3>
        <span className="text-caption text-muted-foreground">
          {detected ? "已自动识别你的系统，可手动切换" : "未能自动识别系统，请手动选择"}
        </span>
      </div>

      <Tabs value={target} onValueChange={(v) => setTarget(v as DownloadTargetId)}>
        <TabsList wrap>
          {DOWNLOAD_TARGETS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label} {t.archLabel}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="rounded-xl border border-border/60 bg-background p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body font-medium text-foreground">
            {current.label} · {current.archLabel}
          </span>
          <span className="text-caption text-muted-foreground">{current.note}</span>
        </div>
        <Button
          size="lg"
          className="mt-4 w-full"
          onClick={() => {
            const link = document.createElement("a");
            link.href = url;
            link.download = "";
            link.click();
          }}
        >
          <Download className="h-4 w-4" />
          下载 {current.label} {current.archLabel} 安装包
        </Button>
        <div className="mt-2">
          <Button
            type="button"
            variant="link"
            size="sm"
            bareContent
            hoverSurface={false}
            onClick={() => setShowUrl((v) => !v)}
            className="text-caption text-muted-foreground hover:text-foreground"
          >
            {showUrl ? "收起下载直链" : "下载未自动开始？查看直链"}
          </Button>
          <Collapse open={showUrl}>
            <p className="mt-1 break-all text-caption text-muted-foreground">{url}</p>
          </Collapse>
        </div>
      </div>
    </div>
  );

  if (variant === "dialog") {
    return (
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="rounded-xl bg-secondary/40 p-4">{modeBlock}</div>
        {platformBlock}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h2 className="text-title font-semibold">下载桌面客户端</h2>
          {versionPill}
        </div>
        <p className="text-caption text-muted-foreground">
          一个客户端，支持云端协同与单机使用
        </p>
      </div>
      {modeBlock}
      {platformBlock}
    </div>
  );
}
