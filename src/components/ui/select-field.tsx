"use client"

import * as React from "react"
import { XIcon } from "lucide-react"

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
 * 即可，免去每次手写 `<SelectItem>`。视觉与表单内的 Input/DatePicker 对齐
 * （高度统一为 h-8，与 Input 保持一致）。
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
  /** 尺寸：default / sm 统一为 h-8，与 Input 对齐；保留参数以兼容既有调用 */
  size?: "sm" | "default"
  /** 弹层宽度，默认跟随触发器；可传 "content" 让其按内容自适应 */
  contentWidth?: "trigger" | "content"
  /** 弹层自定义 className */
  contentClassName?: string
  /**
   * 是否显示清空按钮（有选中值且未禁用时出现，点击后回到未选择状态）。
   * 默认开启，使组件自身即具备清空能力；个别不允许清空的场景可显式传 false。
   */
  clearable?: boolean
  /** 禁用状态（用于清空按钮的显示判断，同时透传给触发器） */
  disabled?: boolean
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
  clearable = true,
  disabled = false,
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

  // 非受控值由内部 state 承载，这样 clearable 才能把值真正清空；受控时
  // 完全以外部 value 为准。空字符串/null/undefined 均表示未选择。
  const isControlled = value !== undefined
  const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() =>
    defaultValue ?? ""
  )
  const currentValue = isControlled ? (value ?? "") : uncontrolledValue
  // Base UI 以 null 表示未选择，空字符串统一映射为 null。
  const selected = currentValue === "" ? null : currentValue

  const handleValueChange = React.useCallback(
    (next: unknown) => {
      const nextValue = (next as string | null) ?? ""
      if (!isControlled) setUncontrolledValue(nextValue)
      onValueChange?.(nextValue)
    },
    [isControlled, onValueChange]
  )

  const showClear = clearable && !disabled && currentValue !== ""

  const handleClear = React.useCallback(
    (event: React.SyntheticEvent) => {
      // 阻止冒泡到 SelectTrigger（pointerdown/click 都会打开下拉），
      // 避免点击清空时误触发展开
      event.preventDefault()
      event.stopPropagation()
      handleValueChange("")
    },
    [handleValueChange]
  )

  return (
    <Select
      value={selected}
      onValueChange={handleValueChange}
      items={items}
      name={name}
      disabled={disabled}
    >
      <SelectTrigger
        size={size}
        className={cn(
          "relative w-full",
          // 与 Input 等高：覆盖 SelectTrigger 内置的 data-size 高度（default=h-8 /
          // sm=h-7），两种尺寸统一为 h-8，避免与相邻 Input 产生错位。
          "data-[size=default]:h-8 data-[size=sm]:h-8",
          // 清空按钮出现时让三角淡出并缩小（hover / 键盘 focus-visible / 无 hover 的
          // 触屏设备），改为 opacity+scale 过渡，避免 display 硬切换。
          // 且不使用 focus-within：Base UI 选中后会把焦点留在触发器上，会导致清空图标
          // 一直显示直到失焦。注意需从触发器自身匹配伪类（group-hover 无法匹配自身即 group）。
          showClear && [
            "[&_[data-slot=select-icon]]:transition-[opacity,scale,rotate,translate,transform]",
            "[&:hover_[data-slot=select-icon]]:scale-50 [&:hover_[data-slot=select-icon]]:opacity-0",
            "[&:focus-visible_[data-slot=select-icon]]:scale-50 [&:focus-visible_[data-slot=select-icon]]:opacity-0",
            "[@media(hover:none)]:[&_[data-slot=select-icon]]:scale-50 [@media(hover:none)]:[&_[data-slot=select-icon]]:opacity-0",
          ].join(" "),
          className
        )}
        {...triggerProps}
      >
        <SelectValue placeholder={placeholder} />
        {showClear && (
          <span
            role="button"
            tabIndex={-1}
            aria-label="清空选择"
            title="清空选择"
            onPointerDown={handleClear}
            onClick={handleClear}
            className="pointer-events-none absolute right-2.5 top-1/2 z-10 flex size-4 -translate-y-1/2 scale-50 items-center justify-center rounded text-muted-foreground opacity-0 transition duration-150 ease-out group-hover/select-trigger:pointer-events-auto group-hover/select-trigger:scale-100 group-hover/select-trigger:opacity-100 group-focus-visible/select-trigger:pointer-events-auto group-focus-visible/select-trigger:scale-100 group-focus-visible/select-trigger:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:scale-100 [@media(hover:none)]:opacity-100 hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </span>
        )}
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
