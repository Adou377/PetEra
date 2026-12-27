"use client";

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * 返回顶部悬浮按钮（全局通用）。
 *
 * 页面的真实滚动容器是 AppShell 的 `main.app-scroll`（不是 window），
 * 所以滚动监听与回顶操作都要落在它身上。
 *
 * 按钮常驻 DOM，用透明度 + 位移过渡显隐 —— 条件渲染的生硬切换
 * 无法形成平滑动画，也与全站过渡手感不一致。
 */
export function BackToTopButton({
  targetSelector = "main.app-scroll",
  threshold = 320,
  className,
}: {
  /** 滚动容器选择器（默认 AppShell 的 main.app-scroll） */
  targetSelector?: string;
  /** 滑动多少 px 后出现 */
  threshold?: number;
  className?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const target = document.querySelector(targetSelector);
    if (!target) return;
    const onScroll = () => setVisible(target.scrollTop > threshold);
    onScroll();
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, [targetSelector, threshold]);

  const jumpTop = () => {
    const target = document.querySelector(targetSelector);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target?.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <Button variant="primary" size="md" shape="pill" bareContent pressFeedback={false}
      type="button"
      aria-label="返回顶部"
      tabIndex={visible ? 0 : -1}
      onClick={jumpTop}
      className={cn(
        "fixed bottom-6 right-6 z-40 flex h-10 w-10 items-center justify-center rounded-full",
        // 主题色实底：与全局 Button default 变体同一套搭配（bg-primary + 主色前景）
        "bg-primary text-primary-foreground",
        "shadow-[0_2px_6px_rgba(58,52,46,0.14),0_10px_28px_rgba(58,52,46,0.18)]",
        "transition-[opacity,transform,background-color] duration-200 motion-reduce:transition-none",
        "hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0",
        className
      )}
    >
      <ArrowUp className="h-4 w-4" />
    </Button>
  );
}
