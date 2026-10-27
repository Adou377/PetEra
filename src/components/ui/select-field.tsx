"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/**
 * SelectField —— 面向业务的下拉选择器封装。
 *
 * 在 `@/components/ui/select` 之上提供数据驱动 API：直接传入 `options`
 * 即可，免去每次手写 `<SelectItem>`。视觉与表单内的 Input/DateField 对齐
 * （默认 h-9，紧凑场景可用 size="sm"）。
 *
 * value 统一为 string（空字符串视为未选择），与原生 `<select>` 行为一致，
 * 方便从原生控件平滑迁移。
 */

export type SelectFieldOption = {
  label: React.ReactNode
  value: string
  disabled?: boolean
}

export type SelectFieldOptionGroup = {
  label?: React.ReactNode
  options: SelectFieldOption[]
}

export type SelectFieldOptionEntry = SelectFieldOption | SelectFieldOptionGroup

export type SelectFieldProps = Omit<
  React.ComponentProps<typeof SelectTrigger>,
  "size" | "value" | "defaultValue" | "onValueChange" | "children"
> & {
  /** 当前选中值（空字符串/null/undefined 均视为未选择） */
  value?: string | null
  /** 非受控初始值 */
  defaultValue?: string
  /** 选中值变化回调 */
  onValueChange?: (value: string) => void
  /** 选项数据（支持分组） */
  options: SelectFieldOptionEntry[]
  /** 占位文本 */
  placeholder?: React.ReactNode
  /** 名称（用于表单提交） */
  name?: string
  /** 尺寸：default = h-9（表单），sm = h-8（工具栏/筛选条） */
  size?: "sm" | "default"
  /** 弹层宽度，默认跟随触发器；可传 "content" 让其按内容自适应 */
  contentWidth?: "trigger" | "content"
  /** 弹层自定义 className */
  contentClassName?: string
}

function isOptionGroup(
  entry: SelectFieldOptionEntry
): entry is SelectFieldOptionGroup {
  return Boolean(entry && typeof entry === "object" && "options" in entry)
}

export function SelectField({
  value,
  defaultValue,
  onValueChange,
  options,
  placeholder,
  name,
  size = "default",
  contentWidth = "trigger",
  contentClassName,
  className,
  ...triggerProps
}: SelectFieldProps) {
  // 传给 Select.Root 的 items：用于自动渲染选中项的 label
  const items = React.useMemo(() => {
    const list: { label: React.ReactNode; value: string }[] = []
    for (const entry of options) {
      if (isOptionGroup(entry)) {
        for (const opt of entry.options) {
          list.push({ label: opt.label, value: opt.value })
        }
      } else {
        list.push({ label: entry.label, value: entry.value })
      }
    }
    return list
  }, [options])

  // Base UI 以 `controlled !== undefined` 判定受控。未传 value 时必须保持
  // undefined，否则传入 null 会被当成受控空值，defaultValue 随之失效。
  const isControlled = value !== undefined
  // 空字符串视为未选择（与原生 <select> 占位 option value="" 一致）
  const selected = isControlled ? (value === "" ? null : value) : undefined
  const initial = defaultValue ?? null

  const handleValueChange = React.useCallback(
    (next: unknown) => {
      onValueChange?.((next as string | null) ?? "")
    },
    [onValueChange]
  )

  return (
    <Select
      value={selected}
      defaultValue={initial}
      onValueChange={handleValueChange}
      items={items}
      name={name}
    >
      <SelectTrigger
        size="default"
        className={cn(
          "w-full",
          // 覆盖 SelectTrigger 内置的 data-size 高度（默认 h-8）以契合表单场景
          size === "sm"
            ? "data-[size=default]:h-8"
            : "data-[size=default]:h-9",
          className
        )}
        {...triggerProps}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className={cn(
          contentWidth === "content" && "w-auto min-w-[var(--anchor-width)]",
          contentClassName
        )}
      >
        {options.map((entry, idx) => {
          if (isOptionGroup(entry)) {
            return (
              <SelectGroup key={`group-${idx}`}>
                {entry.label != null && <SelectLabel>{entry.label}</SelectLabel>}
                {entry.options.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            )
          }
          return (
            <SelectItem
              key={entry.value}
              value={entry.value}
              disabled={entry.disabled}
            >
              {entry.label}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
