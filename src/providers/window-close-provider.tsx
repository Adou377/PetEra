"use client";

import { useEffect, type ReactNode } from "react";
import { requestWindowClose } from "@/lib/window-close-guard";

/**
 * 常驻的「关闭应用」协调器。
 *
 * 桌面端主进程会拦截窗口关闭并发出 win:close-requested，
 * 由本组件统一应答：存在未保存修改时交给页面守卫弹应用内确认框，
 * 否则立即回传 win:confirm-close 放行关闭。
 * 这样「关闭窗口」也不会触发 Chromium 原生的 beforeunload 系统弹窗。
 *
 * 必须挂在根布局（任何页面都在其内），否则非设置页将无人应答关闭请求。
 */
export function WindowCloseProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const win = typeof window !== "undefined" ? window.desktop?.win : undefined;
    if (!win) return;

    return win.onCloseRequested(() => {
      // 先应答，告知主进程渲染进程在线（避免主进程兜底强关）
      win.ackCloseRequest();
      // 有未保存修改 → 交页面守卫弹应用内确认框；否则直接放行关闭
      if (requestWindowClose()) return;
      void win.confirmClose();
    });
  }, []);

  return <>{children}</>;
}
