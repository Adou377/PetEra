"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { BrandIcon } from "@/components/brand/brand-icon";
import { Button } from "@/components/ui/button";

const TITLEBAR_HEIGHT = "2.25rem";
const subscribeNoop = () => () => {};

type DesktopWindow = NonNullable<Window["desktop"]>["win"];

/**
 * 自绘窗口标题栏（配合主进程 titleBarStyle: "hidden"）。
 * 仅在桌面客户端渲染；浏览器调试环境返回 null，不占页面高度。
 * 背景区为 -webkit-app-region: drag，窗口按钮显式 no-drag。
 */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  // 桌面端 window API 是静态的：服务端快照固定为 null，客户端水合后取真实值，
  // 避免在 effect 内同步 setState 造成的级联渲染。
  const win = useSyncExternalStore<DesktopWindow | null>(
    subscribeNoop,
    () => window.desktop?.win ?? null,
    () => null
  );
  const isMac =
    typeof window !== "undefined" && window.desktop?.platform === "darwin";

  useEffect(() => {
    if (!win) return;
    // 标题栏高度写入根变量：body 内边距与页面 min-height 依赖它
    document.documentElement.style.setProperty("--titlebar-h", TITLEBAR_HEIGHT);
    let active = true;
    void win.isMaximized().then((v) => {
      if (active) setMaximized(v);
    });
    const unsubscribe = win.onMaximizedChange(setMaximized);
    return () => {
      active = false;
      unsubscribe();
      document.documentElement.style.removeProperty("--titlebar-h");
    };
  }, [win]);

  if (!win) return null;

  return (
    <header className="material fixed inset-x-0 top-0 z-50 flex h-9 select-none items-center border-b border-border/60 [-webkit-app-region:drag]">
      <div className={`flex min-w-0 items-center gap-2 ${isMac ? "pl-[76px]" : "pl-3"}`}>
        <BrandIcon className="h-4 w-4 shrink-0" />
        <span className="truncate text-caption font-medium text-muted-foreground">
          宠纪 PetEra
        </span>
      </div>

      {!isMac && (
        <div className="ml-auto flex h-full items-stretch [-webkit-app-region:no-drag]">
          <Button variant="text" size="md" bareContent pressFeedback={false}
            type="button"
            onClick={() => void win.minimize()}
            title="最小化"
            aria-label="最小化"
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary/80 hover:text-foreground"
          >
            <Minus className="h-4 w-4" />
          </Button>
          <Button variant="text" size="md" bareContent pressFeedback={false}
            type="button"
            onClick={() => void win.toggleMaximize()}
            title={maximized ? "还原" : "最大化"}
            aria-label={maximized ? "还原" : "最大化"}
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary/80 hover:text-foreground"
          >
            {maximized ? <Copy className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
          </Button>
          <Button variant="text" size="md" bareContent pressFeedback={false}
            type="button"
            onClick={() => void win.close()}
            title="关闭"
            aria-label="关闭"
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}
    </header>
  );
}
