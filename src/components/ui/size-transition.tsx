"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * 尺寸过渡容器：内容高度变化时平滑过渡，替代各页面手写 ResizeObserver + transition-[height]。
 *
 * 两种模式：
 * - 单内容模式（不传 activeKey）：测量 children 整体自然高度，状态切换/内容增减时自动过渡。
 * - 多面板模式（传 activeKey）：所有 panels 同格叠放常驻（需保持挂载，如 Tabs keepMounted），
 *   高度跟随被标记 `data-size-active` 的面板内容；切换时在旧高度与新高之间过渡，不丢已填内容。
 *
 * 约定：
 * - 多面板模式下，面板内容元素加 `data-size-active`（激活时）与 `data-size-pane`；
 *   若为 Base UI TabsContent，需传 keepMounted（hidden 面板由 globals.css 强制参与布局）。
 * - 首帧直接落位不播动画；prefers-reduced-motion 下关闭过渡（见 motion-reduce）。
 * - 宽度由外层容器决定，本组件只过渡高度。
 */
export type SizeTransitionProps = {
  activeKey?: string;
  /** 过渡时长（ms），默认 300 */
  duration?: number;
  className?: string;
  children: React.ReactNode;
};

export function SizeTransition({
  activeKey,
  duration = 300,
  className,
  children,
}: SizeTransitionProps) {
  const outerRef = React.useRef<HTMLDivElement>(null);
  const innerRef = React.useRef<HTMLDivElement>(null);
  const [ready, setReady] = React.useState(false);

  React.useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const findTarget = () =>
      activeKey != null
        ? inner.querySelector<HTMLElement>("[data-size-active]")
        : inner;

    const measure = () => {
      const target = findTarget();
      if (!target) return;
      const height = target.offsetHeight;
      if (height > 0) outer.style.height = `${height}px`;
    };

    // 首帧前同步测量并写入像素高度，此时未启用 transition，不会播放进入动画
    measure();

    const observer = new ResizeObserver(measure);
    if (activeKey != null) {
      inner
        .querySelectorAll<HTMLElement>("[data-size-pane], [data-size-active]")
        .forEach((el) => observer.observe(el));
    } else {
      observer.observe(inner);
    }

    const raf = requestAnimationFrame(() => setReady(true));
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [activeKey]);

  return (
    <div
      ref={outerRef}
      data-size-transition=""
      data-ready={ready ? "" : undefined}
      className={cn(
        "overflow-clip [overflow-clip-margin:4px]",
        ready &&
          "transition-[height] ease-out motion-reduce:transition-none",
        className
      )}
      style={{ transitionDuration: `${duration}ms` }}
    >
      <div
        ref={innerRef}
        className={cn(
          "grid",
          activeKey != null && "*:col-start-1 *:row-start-1"
        )}
      >
        {children}
      </div>
    </div>
  );
}
