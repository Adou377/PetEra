import * as React from "react";

import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

/** 数字卡色调：与语义色 token 对应，不绑定任何业务含义 */
export type StatCardTone = "default" | "success" | "info" | "primary" | "warning" | "danger";

/** 数字卡尺寸档：sm 紧凑（列表/看板概览）、md 常规、lg 主指标 */
export type StatCardSize = "sm" | "md" | "lg";

const TONE_CLASS: Record<StatCardTone, string> = {
  default: "text-foreground",
  success: "text-success",
  info: "text-info",
  primary: "text-primary-ink",
  warning: "text-warning",
  danger: "text-destructive",
};

const SIZE_CLASS: Record<
  StatCardSize,
  { container: string; row: string; value: string }
> = {
  sm: {
    container: "rounded-2xl border border-border/60 bg-card p-4 shadow-card",
    row: "mt-1",
    value: "text-title font-semibold",
  },
  md: {
    container: "rounded-[20px] bg-card p-5 shadow-card",
    row: "mt-1.5 gap-1",
    value: "text-title font-semibold",
  },
  lg: {
    container: "rounded-[20px] bg-card p-6 shadow-card",
    row: "mt-2 gap-1.5",
    value: "text-display font-semibold leading-none",
  },
};

export type StatCardProps = {
  /** 指标名称 */
  label: React.ReactNode;
  /** 指标数值（已格式化，含货币符号等由调用方决定） */
  value: React.ReactNode;
  /** 数值右侧的单位 / 附注（同行展示） */
  unit?: React.ReactNode;
  /** 标题旁的说明（小图标 + hover 提示） */
  hint?: React.ReactNode;
  tone?: StatCardTone;
  size?: StatCardSize;
  className?: string;
  valueClassName?: string;
};

/** 通用数字指标卡 */
export function StatCard({
  label,
  value,
  unit,
  hint,
  tone = "default",
  size = "lg",
  className,
  valueClassName,
}: StatCardProps) {
  const meta = SIZE_CLASS[size];
  return (
    <div className={cn(meta.container, className)}>
      <div className="relative inline-block pr-5 text-caption text-muted-foreground">
        {label}
        {hint != null && hint !== "" ? <Hint>{hint}</Hint> : null}
      </div>
      <div className={cn("flex items-baseline", meta.row)}>
        <span
          className={cn(
            "tabular font-semibold",
            meta.value,
            TONE_CLASS[tone],
            valueClassName
          )}
        >
          {value}
        </span>
        {unit != null && unit !== "" && (
          <span className="text-caption text-muted-foreground">{unit}</span>
        )}
      </div>
    </div>
  );
}
