"use client";

// 认证页底部「前往另一使用模式」入口：按端区分
// - 云端入口：仅桌面端显示「前往本机模式」（浏览器没有本机模式）
// - 本机入口：桌面端显示「前往云端模式」
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { isDesktopEnv } from "@/lib/ipc/client";

const subscribeNoop = () => () => {};

export function AuthCrossEntryLinks({
  current,
}: {
  current: "cloud" | "login";
}) {
  // 静态导出首屏按桌面端渲染，浏览器水合后立即切换，避免与 Electron 首帧不一致
  const isDesktop = useSyncExternalStore(
    subscribeNoop,
    () => isDesktopEnv(),
    () => true
  );

  if (current === "cloud") {
    if (!isDesktop) return null;
    return (
      <Button variant="link" render={<Link href="/login" />}>
        前往本机模式
      </Button>
    );
  }

  if (!isDesktop) return null;
  return (
    <Button variant="link" render={<Link href="/cloud" />}>
      前往云端模式
    </Button>
  );
}
