import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 统一空态。
 *
 * 规则（来自设计原则）：
 * - 空态**必须说清「为什么空」**，而不是只写「暂无数据」。
 * - 空态**必须给下一步**（要么告诉用户去哪儿做，要么说明这是正常的）。
 * - 颜色不能是唯一语义 —— 空态用文字说明，不用红色警告（没有数据不是错误）。
 */
export function EmptyState({
  title,
  hint,
  icon,
  action,
  className,
  compact = false,
}: {
  /** 一句话说清「是什么空了」 */
  title: string;
  /** 下一步该做什么 / 为什么是这样 */
  hint?: string;
  /** 装饰性图标（ReactNode） */
  icon?: React.ReactNode;
  /** 可选操作按钮 */
  action?: React.ReactNode;
  className?: string;
  /** 紧凑模式：用于卡片内的小块区域 */
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-1 py-5" : "gap-2 py-8",
        className
      )}
    >
      {icon && (
        <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          {icon}
        </div>
      )}
      <p className={cn("text-body text-muted-foreground", compact && "text-caption")}>
        {title}
      </p>
      {hint && (
        <p className="max-w-[42ch] text-[11.5px] leading-relaxed text-muted-foreground/80">
          {hint}
        </p>
      )}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
