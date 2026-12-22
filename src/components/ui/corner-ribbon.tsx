"use client";

import { cn } from "@/lib/utils";

export type CornerRibbonTone = "warning" | "danger" | "info";

const toneClasses: Record<CornerRibbonTone, string> = {
  warning: "bg-warning text-white dark:text-[#2A130D]",
  danger: "bg-destructive text-destructive-foreground",
  info: "bg-info text-white dark:text-[#2A130D]",
};

/**
 * 左上角 45° 斜角标。
 * 只负责视觉，不拦截点击（pointer-events-none），父容器需 relative + overflow-hidden；
 * 使用方可在内容区加左内边距，避免角标遮住头像/标题。
 */
export function CornerRibbon({
  label,
  tone = "warning",
  className,
}: {
  label: string;
  tone?: CornerRibbonTone;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute left-0 top-0 z-10 h-20 w-20 overflow-hidden",
        className
      )}
    >
      <span
        className={cn(
          "absolute left-[-32px] top-[14px] w-[108px] rotate-[-45deg] text-center text-[10px] font-medium leading-[18px] tracking-wide",
          toneClasses[tone]
        )}
      >
        {label}
      </span>
    </div>
  );
}
