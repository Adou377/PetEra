"use client"

import * as React from "react"
import { CalendarIcon, ClockIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * DateField —— 日期/时间选择器封装。
 *
 * 在原生 `<input type="date|datetime-local|time|month">` 之上叠加一致的
 * 视觉语言：左侧语义图标、与 Input/SelectField 对齐的高度与圆角、可选
 * 的清除按钮。底层仍使用浏览器原生 picker，保证兼容性与键盘可达性。
 *
 * 原生日历/时钟指示器通过 globals.css 中的 `[data-slot="date-field"]`
 * 规则隐藏，由左侧 lucide 图标统一呈现，视觉与 Input/SelectField 一致。
 *
 * value 统一为 string（与原生 input 一致），空字符串视为未选择。
 */

export type DateFieldProps = Omit<
  React.ComponentProps<"input">,
  "type" | "value" | "onChange" | "size"
> & {
  /** 输入类型，默认 "date" */
  type?: "date" | "datetime-local" | "time" | "month"
  /** 当前值（本地输入格式字符串） */
  value?: string | null
  /** 值变化回调 */
  onChange?: (value: string) => void
  /** 尺寸：default = h-9（表单），sm = h-8（工具栏/筛选条） */
  size?: "sm" | "default"
  /** 是否显示清除按钮 */
  clearable?: boolean
}

export function DateField({
  type = "date",
  value,
  defaultValue,
  onChange,
  size = "default",
  clearable = false,
  disabled,
  className,
  ...props
}: DateFieldProps) {
  // 传了 value（含 null）即为受控；未传时退回内部 state，保持非受控语义。
  // 若此处无条件受控，仅传 name 的表单场景下 input 会被强制为 ""，
  // 用户选择的日期在渲染后立刻被重置，表现为“选不中”。
  const isControlled = value !== undefined
  const [uncontrolledValue, setUncontrolledValue] = React.useState(() =>
    defaultValue == null ? "" : String(defaultValue)
  )
  const currentValue = isControlled ? (value ?? "") : uncontrolledValue

  const handleChange = (next: string) => {
    if (!isControlled) setUncontrolledValue(next)
    onChange?.(next)
  }

  const Icon = type === "time" ? ClockIcon : CalendarIcon
  const hasValue = currentValue !== ""
  const showClear = clearable && hasValue && !disabled

  return (
    <div
      data-slot="date-field"
      className={cn(
        "group/date-field relative flex items-center rounded-lg border border-input bg-card transition-colors",
        "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
        "hover:border-input/70",
        "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        "dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-8" : "h-9",
        className
      )}
    >
      <Icon
        className={cn(
          "pointer-events-none absolute z-10 shrink-0 text-muted-foreground transition-colors",
          "group-focus-within/date-field:text-primary",
          size === "sm"
            ? "left-2.5 size-3.5"
            : "left-3 size-4"
        )}
      />
      <input
        type={type}
        value={currentValue}
        onChange={(e) => handleChange(e.target.value)}
        disabled={disabled}
        className={cn(
          "tabular h-full w-full min-w-0 appearance-none bg-transparent text-sm text-foreground outline-none",
          size === "sm" ? "pl-8 pr-3 text-[0.8rem]" : "pl-9 pr-3",
          showClear && "pr-9",
          "placeholder:text-muted-foreground"
        )}
        {...props}
      />
      {showClear && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => handleChange("")}
          aria-label="清除"
          className="absolute right-2 z-10 flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      )}
    </div>
  )
}
