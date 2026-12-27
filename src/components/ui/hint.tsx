"use client";

import * as React from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { InfoIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * 全站唯一的说明提示：标题 / 字段的**右上角**只显示一个小图标，hover 或键盘聚焦时才弹出说明。
 *
 * 约束：
 * - 图标绝对定位在标题的右上角，宿主容器必须 `relative` 并留出右侧内边距（`pr-4` / `pr-5`）。
 * - 每个标题或字段最多放一个 Hint，一行只给一条提示。
 * - 只写影响操作或读数的关键规则，一句话说清；复述性、枚举性说明一律不写。
 * - 嵌套在其它可交互控件内时用 `render={<span ... />}` 避免 button 嵌套。
 * - 没有对应标题的独立提示（如工具栏角落）用 `inline` 回到常规流内。
 */
export function Hint({
  className,
  children,
  label = "查看说明",
  render,
  inline = false,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & {
  children: React.ReactNode;
  label?: string;
  /** 脱离标题右上角定位，作为独立提示按钮 */
  inline?: boolean;
  render?: React.ReactElement;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={120}
        data-slot="hint-trigger"
        aria-label={label}
        render={render}
        className={cn(
          "inline-flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
          // 默认钉在标题右上角；inline 时回到常规流内
          inline ? "relative" : "absolute right-0 top-0",
          className
        )}
        {...props}
      >
        <InfoIcon className="h-3.5 w-3.5" />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="z-[70]">
          <Tooltip.Popup className="max-w-64 rounded-lg bg-foreground px-2.5 py-1.5 text-caption leading-relaxed text-background shadow-md">
            {children}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
