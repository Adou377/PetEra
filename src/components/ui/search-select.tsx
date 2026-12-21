"use client"

import * as React from "react"
import { SearchIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"

/**
 * SearchSelect —— 异步搜索选择器（Combobox 模式）。
 *
 * 沿用「Input + 防抖搜索 + 结果列表」的交互，把差异做成 props：
 * 数据源、渲染方式、占位文案都由业务方提供，因此不绑定「会员」这类具体语义，
 * 商品、宠物、员工等任何需要远程搜索再选择的场景都可以复用。
 *
 * 视觉与 SelectField 对齐：输入框统一 h-8；选中态的清空按钮沿用
 * SelectField 的 hover / focus / 触屏显隐策略与阻止冒泡处理。
 */
export type SearchSelectProps<T> = {
  /** 当前选中项；null 表示未选择 */
  value: T | null
  /** 选中或清空时回调，清空传 null */
  onValueChange: (value: T | null) => void
  /**
   * 异步搜索函数，入参为已 trim 的关键字。
   * 请传稳定引用（模块级函数或 useCallback），避免影响防抖 effect。
   */
  search: (query: string) => Promise<T[]>
  /** 候选项的唯一键 */
  getKey: (item: T) => string
  /** 渲染候选列表中的一项 */
  renderOption: (item: T) => React.ReactNode
  /** 渲染已选中态的内容 */
  renderValue: (item: T) => React.ReactNode
  /** 输入框占位文本，由业务方传入，组件不内置固定文案 */
  placeholder?: string
  /** 是否可清空，默认 true */
  clearable?: boolean
  /** 防抖毫秒数，默认 250 */
  debounceMs?: number
  /** 搜索中提示，默认「搜索中…」 */
  searchingText?: React.ReactNode
  /** 无结果提示，默认「没有匹配的结果」 */
  emptyText?: React.ReactNode
  /** 禁用 */
  disabled?: boolean
  /** 未选中态最外层容器 className，可用于套卡片外壳等场景样式 */
  className?: string
  /** 已选中态容器 className */
  selectedClassName?: string
  /** 结果浮层 className，可用于限制最大高度 */
  contentClassName?: string
  /** 输入框 className */
  inputClassName?: string
}

export function SearchSelect<T>({
  value,
  onValueChange,
  search,
  getKey,
  renderOption,
  renderValue,
  placeholder,
  clearable = true,
  debounceMs = 250,
  searchingText = "搜索中…",
  emptyText = "没有匹配的结果",
  disabled = false,
  className,
  selectedClassName,
  contentClassName,
  inputClassName,
}: SearchSelectProps<T>) {
  const [query, setQuery] = React.useState("")
  const [results, setResults] = React.useState<T[]>([])
  const [searched, setSearched] = React.useState(false)
  const [loading, setLoading] = React.useState(false)

  // 输入清空时同步重置结果（事件回调中更新，避免在 effect 内 setState
  // 触发级联渲染）；非空时由下方 effect 负责防抖搜索。
  const handleQueryChange = (value: string) => {
    setQuery(value)
    if (!value.trim()) {
      setResults([])
      setSearched(false)
      setLoading(false)
    } else {
      // 输入即给出反馈，不必等到防抖结束
      setLoading(true)
      setSearched(false)
    }
  }

  // 搜索防抖：query 变化后延迟发起 search。
  // 用 cancelled 标记丢弃过期请求，避免慢响应覆盖新结果。
  React.useEffect(() => {
    const q = query.trim()
    if (!q) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setLoading(true)
      setSearched(false)
      try {
        const r = await search(q)
        if (!cancelled) setResults(r)
      } catch {
        if (!cancelled) setResults([])
      } finally {
        if (!cancelled) {
          setLoading(false)
          setSearched(true)
        }
      }
    }, debounceMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, search, debounceMs])

  const reset = React.useCallback(() => {
    setQuery("")
    setResults([])
    setSearched(false)
    setLoading(false)
  }, [])

  const handleSelect = (item: T) => {
    onValueChange(item)
    reset()
  }

  const handleClear = (event: React.SyntheticEvent) => {
    // 与 SelectField 一致：阻止冒泡，避免误触发容器的 pointerdown / click
    event.preventDefault()
    event.stopPropagation()
    reset()
    onValueChange(null)
  }

  if (value != null) {
    return (
      <div
        className={cn(
          "group/search-select relative flex items-center gap-3",
          selectedClassName
        )}
      >
        <div className="min-w-0 flex-1">{renderValue(value)}</div>
        {clearable && !disabled && (
          <span
            role="button"
            tabIndex={0}
            aria-label="清空选择"
            title="清空选择"
            onPointerDown={handleClear}
            onClick={handleClear}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                handleClear(e)
              }
            }}
            className={cn(
              "pointer-events-none absolute right-2.5 top-1/2 z-10 flex size-5 -translate-y-1/2 scale-50 items-center justify-center rounded text-muted-foreground opacity-0 transition duration-150 ease-out",
              "group-hover/search-select:pointer-events-auto group-hover/search-select:scale-100 group-hover/search-select:opacity-100",
              "group-focus-visible/search-select:pointer-events-auto group-focus-visible/search-select:scale-100 group-focus-visible/search-select:opacity-100",
              "focus-visible:pointer-events-auto focus-visible:scale-100 focus-visible:opacity-100",
              "[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:scale-100 [@media(hover:none)]:opacity-100",
              "hover:bg-muted hover:text-foreground"
            )}
          >
            <XIcon className="size-3.5" />
          </span>
        )}
      </div>
    )
  }

  const showResults = results.length > 0
  const showLoading = loading && !showResults
  const showEmpty = searched && !loading && !showResults

  return (
    <div className={cn("relative", className)}>
      {/* 浮层挂在 Input 容器上而非外层卡片：外层可能带 padding，
          若以它为定位基准，w-full 会取 padding-box 宽度导致右侧溢出。
          以 Input 为基准并右收 4px，视觉上略窄于输入框。 */}
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={placeholder}
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          disabled={disabled}
          className={cn("h-8 pl-8 text-sm", inputClassName)}
        />

        {(showResults || showLoading || showEmpty) && (
          <div
            className={cn(
              "absolute top-full left-0 right-1 z-50 mt-1 max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover",
              contentClassName
            )}
          >
            {showResults ? (
              results.map((item) => (
                <button
                  key={getKey(item)}
                  type="button"
                  onClick={() => handleSelect(item)}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
                >
                  {renderOption(item)}
                </button>
              ))
            ) : (
              <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                {showLoading ? searchingText : emptyText}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export type SearchSelectOptionProps = {
  /** 主标题（如名称） */
  title: React.ReactNode
  /** 副标题（如联系方式 / 编号） */
  description?: React.ReactNode
  /** 右侧附注（如数量 / 状态），空值不渲染 */
  meta?: React.ReactNode
  className?: string
}

/** 搜索选择器候选项通用排版：主标题 + 副标题 + 右侧附注，与具体业务字段解耦 */
export function SearchSelectOption({
  title,
  description,
  meta,
  className,
}: SearchSelectOptionProps) {
  const hasDesc = description != null && description !== ""
  const hasMeta = meta != null && meta !== ""
  return (
    <div className={cn("flex w-full items-center justify-between gap-3", className)}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-body">{title}</div>
        {hasDesc && (
          <div className="truncate text-caption text-muted-foreground">{description}</div>
        )}
      </div>
      {hasMeta && (
        <span className="shrink-0 text-caption text-muted-foreground">{meta}</span>
      )}
    </div>
  )
}

export type SearchSelectValueProps = {
  title: React.ReactNode
  description?: React.ReactNode
  className?: string
}

/** 搜索选择器已选值通用排版：主标题 + 副标题 */
export function SearchSelectValue({ title, description, className }: SearchSelectValueProps) {
  const hasDesc = description != null && description !== ""
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="text-body font-medium">{title}</span>
      {hasDesc && (
        <span className="text-caption text-muted-foreground">{description}</span>
      )}
    </div>
  )
}
