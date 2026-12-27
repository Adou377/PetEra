"use client"

import * as React from "react"
import { Popover } from "@base-ui/react/popover"
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  XIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { dateKey } from "@/lib/date"
import { Button } from "@/components/ui/button"

/**
 * DatePicker —— 全站统一的日期 / 日期时间 / 月份 / 时间选择器。
 *
 * 不再依赖浏览器原生 picker：弹层由 Base UI Popover + 自绘日历/时间面板组成，
 * 在 Windows 与 macOS 下呈现完全一致的视觉与交互，并与应用的暖白底、
 * 珊瑚橙主色、浮层圆角/阴影 token 对齐。
 *
 * - 取值格式与原生输入保持一致，便于无缝替换：
 *   date → yyyy-MM-dd；month → yyyy-MM；datetime-local → yyyy-MM-ddTHH:mm；time → HH:mm
 * - 支持受控（value + onChange）与非受控（defaultValue / name 随表单提交）。
 * - 日历支持键盘方向键 / Home / End / PageUp / PageDown（Shift 切换整年）。
 * - 时间面板为双列滚轮（时 / 分），支持上下键、PageUp / PageDown 与 Home / End。
 */

export type DatePickerType = "date" | "datetime-local" | "time" | "month"

type ViewMode = "day" | "month" | "year"

const pad2 = (n: number) => String(n).padStart(2, "0")

/** 周一为一周第一天 */
const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"]
const WEEKDAY_FULL = ["日", "一", "二", "三", "四", "五", "六"]
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const HOURS = Array.from({ length: 24 }, (_, i) => pad2(i))
const MINUTES = Array.from({ length: 60 }, (_, i) => pad2(i))

const TYPE_META: Record<
  DatePickerType,
  { icon: typeof CalendarDaysIcon; placeholder: string; title: string; quickLabel: string }
> = {
  date: {
    icon: CalendarDaysIcon,
    placeholder: "选择日期",
    title: "选择日期",
    quickLabel: "今天",
  },
  "datetime-local": {
    icon: CalendarClockIcon,
    placeholder: "选择日期时间",
    title: "选择日期时间",
    quickLabel: "此刻",
  },
  month: {
    icon: CalendarDaysIcon,
    placeholder: "选择月份",
    title: "选择月份",
    quickLabel: "本月",
  },
  time: {
    icon: ClockIcon,
    placeholder: "选择时间",
    title: "选择时间",
    quickLabel: "现在",
  },
}

/* ============ 纯日期工具（本地时区，不经过 UTC） ============ */

function splitDateKey(key: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const date = new Date(y, m - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null
  }
  return { y, m, d }
}

function parseMonthValue(value?: string | null): { y: number; m: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value ?? "")
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  if (m < 1 || m > 12) return null
  return { y, m }
}

function parseTimeValue(value?: string | null): { hh: number; mm: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? "")
  if (!match) return null
  const hh = Number(match[1])
  const mm = Number(match[2])
  if (hh > 23 || mm > 59) return null
  return { hh, mm }
}

function parseDateTimeValue(value?: string | null): { key: string; time: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value ?? "")
  if (!match) return null
  const key = `${match[1]}-${match[2]}-${match[3]}`
  if (!splitDateKey(key)) return null
  const hh = Number(match[4])
  const mm = Number(match[5])
  if (hh > 23 || mm > 59) return null
  return { key, time: `${pad2(hh)}:${pad2(mm)}` }
}

function formatTime(hh: number, mm: number): string {
  return `${pad2(hh)}:${pad2(mm)}`
}

function formatDisplay(type: DatePickerType, value: string): string {
  if (!value) return ""
  if (type === "datetime-local") {
    const parsed = parseDateTimeValue(value)
    return parsed ? `${parsed.key} ${parsed.time}` : value.replace("T", " ")
  }
  if (type === "time") {
    const parsed = parseTimeValue(value)
    return parsed ? formatTime(parsed.hh, parsed.mm) : value
  }
  return value
}

function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const date = new Date(y, m - 1 + delta, 1)
  return { y: date.getFullYear(), m: date.getMonth() + 1 }
}

function addDaysToKey(key: string, days: number): string {
  const p = splitDateKey(key)
  if (!p) return key
  return dateKey(new Date(p.y, p.m - 1, p.d + days))
}

function addMonthsToKey(key: string, months: number): string {
  const p = splitDateKey(key)
  if (!p) return key
  const target = new Date(p.y, p.m - 1 + months, 1)
  const maxDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return dateKey(new Date(target.getFullYear(), target.getMonth(), Math.min(p.d, maxDay)))
}

function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate()
}

type DayCell = {
  key: string
  day: number
  inMonth: boolean
  label: string
}

/** 固定 6 行 × 7 列的月历网格（周一起始），避免切换月份时弹层高度跳动 */
function buildCalendarGrid(y: number, m: number): DayCell[] {
  const first = new Date(y, m - 1, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(y, m - 1, 1 - lead)
  const cells: DayCell[] = []
  for (let i = 0; i < 42; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    cells.push({
      key: dateKey(date),
      day: date.getDate(),
      inMonth: date.getFullYear() === y && date.getMonth() === m - 1,
      label: `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${
        WEEKDAY_FULL[date.getDay()]
      }`,
    })
  }
  return cells
}

/* ============ 内部小组件 ============ */

function NavButton({ className, ...props }: React.ComponentProps<"button">) {
  return (
    <Button variant="text" size="sm" bareContent pressFeedback={false}
      type="button"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none",
        "hover:bg-secondary hover:text-foreground",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "disabled:pointer-events-none disabled:opacity-40",
        "[&_svg]:pointer-events-none [&_svg]:size-4",
        className
      )}
      {...props}
    />
  )
}

function FooterButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <Button variant="text" size="sm" bareContent pressFeedback={false}
      type="button"
      className={cn(
        "shrink-0 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors outline-none",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "disabled:pointer-events-none disabled:opacity-40",
        className
      )}
      {...props}
    />
  )
}

const CHOICE_CELL_BASE =
  "flex h-9 items-center justify-center rounded-lg text-sm transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-popover disabled:pointer-events-none disabled:opacity-30"

function TimeColumn({
  label,
  items,
  value,
  onChange,
  fill = false,
}: {
  label: string
  items: string[]
  value: string
  onChange: (next: string) => void
  /** 撑满剩余高度（日期时间并排布局使用）；否则使用固定高度 */
  fill?: boolean
}) {
  const listRef = React.useRef<HTMLDivElement>(null)

  // 让当前选中项在打开与键盘切换时始终滚动到可视区中部
  React.useEffect(() => {
    const list = listRef.current
    if (!list) return
    const selected = list.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!selected) return
    list.scrollTop =
      selected.offsetTop - list.clientHeight / 2 + selected.offsetHeight / 2
  }, [value])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = items.indexOf(value)
    let nextIndex = -1
    if (event.key === "ArrowDown") nextIndex = Math.min(items.length - 1, index + 1)
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, index - 1)
    else if (event.key === "Home") nextIndex = 0
    else if (event.key === "End") nextIndex = items.length - 1
    else if (event.key === "PageDown") nextIndex = Math.min(items.length - 1, index + 5)
    else if (event.key === "PageUp") nextIndex = Math.max(0, index - 5)
    if (nextIndex < 0) return
    event.preventDefault()
    event.stopPropagation()
    const next = items[nextIndex]
    if (next !== value) onChange(next)
  }

  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-1", fill && "self-start")}>
      <span className="text-center text-[11px] leading-none text-muted-foreground">
        {label}
      </span>
      <div
        className={cn(
          "relative flex min-w-0 rounded-lg bg-secondary/60 p-1",
          "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
          fill ? "h-[239px]" : "h-[132px]"
        )}
      >
        <div
          ref={listRef}
          role="listbox"
          aria-label={label}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          className="relative flex min-h-0 w-full flex-1 flex-col gap-0 overflow-y-auto rounded-md outline-none [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_88%,transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item) => {
            const selected = item === value
            return (
              <Button variant="text" size="sm" bareContent pressFeedback={false}
                key={item}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                onClick={() => onChange(item)}
                className={cn(
                  "flex h-7 shrink-0 items-center justify-center rounded-md text-sm tabular transition-colors outline-none",
                  selected
                    ? "bg-primary font-medium text-primary-foreground shadow-sm"
                    : "text-foreground/80 hover:bg-card hover:text-foreground"
                )}
              >
                {item}
              </Button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ============ 对外组件 ============ */

export type DatePickerProps = Omit<
  React.ComponentProps<"button">,
  "type" | "value" | "onChange" | "size"
> & {
  /** 输入类型，默认 "date" */
  type?: DatePickerType
  /** 当前值（与原生输入同格式的字符串），空字符串视为未选择 */
  value?: string | null
  /** 非受控初始值 */
  defaultValue?: string | number | null
  /** 值变化回调 */
  onChange?: (value: string) => void
  /** 未选择时展示的占位文案 */
  placeholder?: string
  /** 可选日期下界（与 type 同格式） */
  min?: string | number
  /** 可选日期上界（与 type 同格式） */
  max?: string | number
  /** 尺寸：default / sm 均为 h-8，与 Input 对齐；sm 使用更紧凑的图标与内边距 */
  size?: "sm" | "default"
  /** 是否显示清除按钮 */
  clearable?: boolean
}

export function DatePicker({
  type = "date",
  value,
  defaultValue,
  onChange,
  size = "default",
  clearable = false,
  disabled,
  className,
  id,
  name,
  placeholder,
  min,
  max,
  ...props
}: DatePickerProps) {
  const meta = TYPE_META[type]
  const Icon = meta.icon
  const isDateTime = type === "datetime-local"
  const needsConfirm = type === "datetime-local" || type === "time"

  // 传了 value（含 null）即为受控；未传时退回内部 state，保持非受控语义。
  // 若此处无条件受控，仅传 name 的表单场景下值会被强制为 ""，用户选择后会被重置。
  const isControlled = value !== undefined
  const [innerValue, setInnerValue] = React.useState(() =>
    defaultValue == null ? "" : String(defaultValue)
  )
  const currentValue = isControlled ? (value ?? "") : innerValue
  const hasValue = currentValue !== ""

  const [open, setOpen] = React.useState(false)
  const [viewMode, setViewMode] = React.useState<ViewMode>("day")
  const [viewYear, setViewYear] = React.useState(2000)
  const [viewMonth, setViewMonth] = React.useState(1)
  const [focusedDate, setFocusedDate] = React.useState("")
  const [draftDate, setDraftDate] = React.useState("")
  const [draftTime, setDraftTime] = React.useState("00:00")
  const [todayKey, setTodayKey] = React.useState("")
  const dayRefs = React.useRef(new Map<string, HTMLButtonElement>())

  // min / max 仅约束日期/月份/日期时间面板中的日期范围
  const minText = min == null ? undefined : String(min)
  const maxText = max == null ? undefined : String(max)
  const minDay = minText && /^\d{4}-\d{2}-\d{2}/.test(minText) ? minText.slice(0, 10) : undefined
  const maxDay = maxText && /^\d{4}-\d{2}-\d{2}/.test(maxText) ? maxText.slice(0, 10) : undefined
  const minMonth = minText && /^\d{4}-\d{2}/.test(minText) ? minText.slice(0, 7) : undefined
  const maxMonth = maxText && /^\d{4}-\d{2}/.test(maxText) ? maxText.slice(0, 7) : undefined

  const isDayDisabled = (key: string) =>
    Boolean((minDay && key < minDay) || (maxDay && key > maxDay))
  const isMonthDisabled = (y: number, m: number) => {
    const key = `${y}-${pad2(m)}`
    return Boolean((minMonth && key < minMonth) || (maxMonth && key > maxMonth))
  }
  const isYearDisabled = (y: number) =>
    Boolean((minMonth && `${y}-12` < minMonth) || (maxMonth && `${y}-01` > maxMonth))

  const emit = (next: string) => {
    if (!isControlled) setInnerValue(next)
    onChange?.(next)
  }

  const handleOpenChange = (next: boolean) => {
    if (next && disabled) return
    if (next) {
      const now = new Date()
      const today = dateKey(now)
      const nowTime = formatTime(now.getHours(), now.getMinutes())
      setTodayKey(today)

      if (type === "month") {
        const parsed = parseMonthValue(currentValue)
        setViewYear(parsed?.y ?? now.getFullYear())
        setViewMonth(parsed?.m ?? now.getMonth() + 1)
        setViewMode("month")
      } else if (type === "time") {
        const parsed = parseTimeValue(currentValue)
        setDraftTime(parsed ? formatTime(parsed.hh, parsed.mm) : nowTime)
      } else {
        const candidate = currentValue.slice(0, 10)
        const baseKey = splitDateKey(candidate) ? candidate : today
        const base = splitDateKey(baseKey)!
        setViewYear(base.y)
        setViewMonth(base.m)
        setFocusedDate(baseKey)
        setViewMode("day")
        if (isDateTime) {
          const parsed = parseDateTimeValue(currentValue)
          setDraftDate(baseKey)
          setDraftTime(parsed?.time ?? nowTime)
        }
      }
    }
    setOpen(next)
  }

  /** 切到指定月份，并把键盘焦点日夹到该月合法日期 */
  const goToMonth = (y: number, m: number, preferKey?: string) => {
    setViewYear(y)
    setViewMonth(m)
    setFocusedDate((prev) => {
      const parsed = splitDateKey(preferKey ?? "") ?? splitDateKey(prev)
      const day = Math.min(parsed?.d ?? 1, daysInMonth(y, m))
      return dateKey(new Date(y, m - 1, day))
    })
  }

  const handlePrev = () => {
    if (viewMode === "day") {
      const next = shiftMonth(viewYear, viewMonth, -1)
      goToMonth(next.y, next.m)
    } else if (viewMode === "month") {
      setViewYear((y) => y - 1)
    } else {
      setViewYear((y) => y - 12)
    }
  }

  const handleNext = () => {
    if (viewMode === "day") {
      const next = shiftMonth(viewYear, viewMonth, 1)
      goToMonth(next.y, next.m)
    } else if (viewMode === "month") {
      setViewYear((y) => y + 1)
    } else {
      setViewYear((y) => y + 12)
    }
  }

  const handleTitleClick = () => {
    if (type === "month") {
      if (viewMode === "month") setViewMode("year")
      return
    }
    if (viewMode === "day") setViewMode("month")
    else if (viewMode === "month") setViewMode("year")
  }

  const handleDayClick = (key: string) => {
    if (isDayDisabled(key)) return
    if (isDateTime) {
      const parsed = splitDateKey(key)!
      setDraftDate(key)
      setFocusedDate(key)
      setViewYear(parsed.y)
      setViewMonth(parsed.m)
      return
    }
    emit(key)
    setOpen(false)
  }

  const handleMonthClick = (m: number) => {
    if (isMonthDisabled(viewYear, m)) return
    if (type === "month") {
      emit(`${viewYear}-${pad2(m)}`)
      setOpen(false)
      return
    }
    goToMonth(viewYear, m)
    setViewMode("day")
  }

  const handleYearClick = (y: number) => {
    if (isYearDisabled(y)) return
    setViewYear(y)
    setViewMode("month")
  }

  const handleQuickAction = () => {
    const now = new Date()
    const key = dateKey(now)
    const nowTime = formatTime(now.getHours(), now.getMinutes())
    setTodayKey(key)
    if (type === "date") {
      emit(key)
      setOpen(false)
    } else if (type === "month") {
      emit(key.slice(0, 7))
      setOpen(false)
    } else if (isDateTime) {
      const parsed = splitDateKey(key)!
      setDraftDate(key)
      setDraftTime(nowTime)
      setFocusedDate(key)
      setViewYear(parsed.y)
      setViewMonth(parsed.m)
      setViewMode("day")
    } else {
      setDraftTime(nowTime)
    }
  }

  const handleClear = () => {
    emit("")
    setOpen(false)
  }

  const handleConfirm = () => {
    if (isDateTime) {
      const date = draftDate || todayKey || dateKey(new Date())
      emit(`${date}T${draftTime}`)
    } else if (type === "time") {
      emit(draftTime)
    }
    setOpen(false)
  }

  const handleDayGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const parsed = splitDateKey(focusedDate)
    if (!parsed) return
    let nextKey: string | null = null
    let direction = 1
    switch (event.key) {
      case "ArrowLeft":
        nextKey = addDaysToKey(focusedDate, -1)
        direction = -1
        break
      case "ArrowRight":
        nextKey = addDaysToKey(focusedDate, 1)
        break
      case "ArrowUp":
        nextKey = addDaysToKey(focusedDate, -7)
        direction = -1
        break
      case "ArrowDown":
        nextKey = addDaysToKey(focusedDate, 7)
        break
      case "Home":
        nextKey = addDaysToKey(focusedDate, -((new Date(parsed.y, parsed.m - 1, parsed.d).getDay() + 6) % 7))
        direction = -1
        break
      case "End":
        nextKey = addDaysToKey(
          focusedDate,
          6 - ((new Date(parsed.y, parsed.m - 1, parsed.d).getDay() + 6) % 7)
        )
        break
      case "PageUp":
        nextKey = addMonthsToKey(focusedDate, event.shiftKey ? -12 : -1)
        direction = -1
        break
      case "PageDown":
        nextKey = addMonthsToKey(focusedDate, event.shiftKey ? 12 : 1)
        break
      default:
        return
    }
    event.preventDefault()
    if (!nextKey) return
    // 跳过超出 min/max 的日期，停在最近的合法日期
    let candidate = nextKey
    let steps = 0
    while (isDayDisabled(candidate) && steps < 366) {
      const shifted = addDaysToKey(candidate, direction)
      if (shifted === candidate) break
      candidate = shifted
      steps += 1
    }
    if (isDayDisabled(candidate)) return
    const next = splitDateKey(candidate)
    if (!next) return
    setFocusedDate(candidate)
    setViewYear(next.y)
    setViewMonth(next.m)
    setViewMode("day")
    window.requestAnimationFrame(() => dayRefs.current.get(candidate)?.focus())
  }

  const showClear = clearable && hasValue && !disabled

  // 选项高亮依据：日期类型取当前值，日期时间类型取草稿日期，月份类型取当前值
  const selectedDateKey = isDateTime ? draftDate : type === "date" ? currentValue : ""
  const selectedDateParts = splitDateKey(selectedDateKey)
  const selectedMonthParts = type === "month" ? parseMonthValue(currentValue) : null
  const todayMonthKey = todayKey.slice(0, 7)
  const todayYear = Number(todayKey.slice(0, 4))

  const cells = buildCalendarGrid(viewYear, viewMonth)
  const yearPageStart = viewYear - 5
  const years = Array.from({ length: 12 }, (_, i) => yearPageStart + i)

  const isMonthSelected = (y: number, m: number) => {
    if (type === "month") return selectedMonthParts?.y === y && selectedMonthParts?.m === m
    return selectedDateParts?.y === y && selectedDateParts?.m === m
  }
  const isYearSelected = (y: number) => {
    if (type === "month") return selectedMonthParts?.y === y
    return selectedDateParts?.y === y
  }

  const navPrevLabel = viewMode === "day" ? "上个月" : viewMode === "month" ? "上一年" : "上一组年份"
  const navNextLabel = viewMode === "day" ? "下个月" : viewMode === "month" ? "下一年" : "下一组年份"

  const header = (
    <div className="mb-1 flex items-center justify-between gap-1">
      <NavButton aria-label={navPrevLabel} onClick={handlePrev}>
        <ChevronLeftIcon />
      </NavButton>
      {viewMode === "year" ? (
        <span className="px-2 text-sm font-semibold tabular text-foreground">
          {yearPageStart}年 - {yearPageStart + 11}年
        </span>
      ) : (
        <Button variant="text" size="sm" bareContent pressFeedback={false}
          type="button"
          onClick={handleTitleClick}
          className="inline-flex h-7 items-center gap-0.5 rounded-lg px-2 text-sm font-semibold tabular text-foreground transition-colors outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {viewMode === "day" ? `${viewYear}年${viewMonth}月` : `${viewYear}年`}
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </Button>
      )}
      <NavButton aria-label={navNextLabel} onClick={handleNext}>
        <ChevronRightIcon />
      </NavButton>
    </div>
  )

  const calendarPart = (
    <>
      {header}
      <div className="grid grid-cols-7 gap-0.5">
        {WEEKDAYS.map((w) => (
          <span
            key={w}
            className="flex h-7 items-center justify-center text-[11px] font-medium text-muted-foreground"
          >
            {w}
          </span>
        ))}
      </div>
      <div
        role="grid"
        aria-label={`${viewYear}年${viewMonth}月`}
        onKeyDown={handleDayGridKeyDown}
        className="space-y-0.5"
      >
        {Array.from({ length: 6 }, (_, row) => (
          <div key={row} role="row" className="grid grid-cols-7 gap-0.5">
            {cells.slice(row * 7, row * 7 + 7).map((cell) => {
              const selected = selectedDateKey === cell.key
              const isToday = cell.key === todayKey
              const cellDisabled = isDayDisabled(cell.key)
              return (
                <Button variant="text" size="sm" bareContent pressFeedback={false}
                  key={cell.key}
                  ref={(el) => {
                    if (el) dayRefs.current.set(cell.key, el)
                    else dayRefs.current.delete(cell.key)
                  }}
                  type="button"
                  role="gridcell"
                  aria-label={cell.label}
                  aria-selected={selected}
                  aria-current={isToday ? "date" : undefined}
                  disabled={cellDisabled}
                  tabIndex={cell.key === focusedDate ? 0 : -1}
                  onClick={() => handleDayClick(cell.key)}
                  className={cn(
                    "flex size-9 items-center justify-center rounded-lg text-sm tabular transition-colors outline-none select-none",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-popover",
                    "disabled:pointer-events-none disabled:opacity-30",
                    selected
                      ? "bg-primary font-medium text-primary-foreground shadow-sm hover:bg-primary-hover"
                      : isToday
                        ? "bg-primary-soft font-semibold text-foreground ring-1 ring-primary/40 ring-inset hover:bg-accent"
                        : cell.inMonth
                          ? "text-foreground hover:bg-secondary"
                          : "text-muted-foreground/60 hover:bg-secondary/70 hover:text-foreground"
                  )}
                >
                  {cell.day}
                </Button>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )

  const dayView = isDateTime ? (
    <div className="flex items-stretch gap-3">
      <div className="w-[264px] shrink-0">{calendarPart}</div>
      <div className="flex min-w-0 flex-1 flex-col border-l border-border/60 pl-3">
        <div className="mb-1 flex h-7 items-center justify-between">
          <span className="flex items-center gap-1 text-caption text-muted-foreground">
            <ClockIcon className="size-3.5" />
            时间
          </span>
          <span className="text-sm font-semibold tabular text-foreground">
            {draftTime}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <TimeColumn
            fill
            label="时"
            items={HOURS}
            value={draftTime.slice(0, 2)}
            onChange={(h) => setDraftTime(`${h}:${draftTime.slice(3, 5)}`)}
          />
          <TimeColumn
            fill
            label="分"
            items={MINUTES}
            value={draftTime.slice(3, 5)}
            onChange={(m) => setDraftTime(`${draftTime.slice(0, 2)}:${m}`)}
          />
        </div>
      </div>
    </div>
  ) : (
    calendarPart
  )

  const monthView = (
    <>
      {header}
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={`${viewYear}年月份`}>
        {MONTHS.map((m) => {
          const disabled = isMonthDisabled(viewYear, m)
          const selected = isMonthSelected(viewYear, m)
          const current = `${viewYear}-${pad2(m)}` === todayMonthKey
          return (
            <Button variant="text" size="sm" bareContent pressFeedback={false}
              key={m}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => handleMonthClick(m)}
              className={cn(
                CHOICE_CELL_BASE,
                selected
                  ? "bg-primary font-medium text-primary-foreground shadow-sm hover:bg-primary-hover"
                  : current
                    ? "bg-primary-soft font-medium text-foreground ring-1 ring-primary/40 ring-inset hover:bg-accent"
                    : "text-foreground hover:bg-secondary"
              )}
            >
              <span className="tabular">{m}月</span>
            </Button>
          )
        })}
      </div>
    </>
  )

  const yearView = (
    <>
      {header}
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="年份">
        {years.map((y) => {
          const disabled = isYearDisabled(y)
          const selected = isYearSelected(y)
          const current = y === todayYear
          return (
            <Button variant="text" size="sm" bareContent pressFeedback={false}
              key={y}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => handleYearClick(y)}
              className={cn(
                CHOICE_CELL_BASE,
                selected
                  ? "bg-primary font-medium text-primary-foreground shadow-sm hover:bg-primary-hover"
                  : current
                    ? "bg-primary-soft font-medium text-foreground ring-1 ring-primary/40 ring-inset hover:bg-accent"
                    : "text-foreground hover:bg-secondary"
              )}
            >
              <span className="tabular">{y}</span>
            </Button>
          )
        })}
      </div>
    </>
  )

  const timeView = (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <ClockIcon className="size-3.5 text-muted-foreground" />
          选择时间
        </span>
        <span className="rounded-md bg-secondary px-1.5 py-0.5 text-sm font-semibold tabular text-foreground">
          {draftTime}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TimeColumn
          label="时"
          items={HOURS}
          value={draftTime.slice(0, 2)}
          onChange={(h) => setDraftTime(`${h}:${draftTime.slice(3, 5)}`)}
        />
        <TimeColumn
          label="分"
          items={MINUTES}
          value={draftTime.slice(3, 5)}
          onChange={(m) => setDraftTime(`${draftTime.slice(0, 2)}:${m}`)}
        />
      </div>
    </>
  )

  let body: React.ReactNode
  if (type === "time") {
    body = timeView
  } else if (viewMode === "day") {
    body = dayView
  } else if (viewMode === "month") {
    body = monthView
  } else {
    body = yearView
  }

  return (
    <div
      data-slot="date-picker"
      data-type={type}
      data-size={size}
      className={cn("relative h-8", className)}
    >
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          id={id}
          type="button"
          disabled={disabled}
          className={cn(
            "group/date-picker relative flex h-full w-full min-w-0 items-center rounded-lg border border-input bg-card text-left text-sm text-foreground transition-colors outline-none select-none",
            "hover:border-input/70",
            "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            "data-popup-open:border-ring data-popup-open:ring-3 data-popup-open:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50",
            "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
            size === "sm" ? "gap-1.5 pl-8 text-[0.8rem]" : "gap-2 pl-9",
            showClear
              ? size === "sm"
                ? "pr-7"
                : "pr-9"
              : size === "sm"
                ? "pr-2.5"
                : "pr-3"
          )}
          {...props}
        >
          <Icon
            className={cn(
              "pointer-events-none absolute z-10 shrink-0 text-muted-foreground transition-colors group-data-popup-open/date-picker:text-primary",
              size === "sm" ? "left-2.5 size-3.5" : "left-3 size-4"
            )}
          />
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              hasValue ? "tabular" : "text-muted-foreground"
            )}
          >
            {hasValue ? formatDisplay(type, currentValue) : (placeholder ?? meta.placeholder)}
          </span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="isolate z-[80]"
          >
            <Popover.Popup
              data-slot="date-picker-popup"
              initialFocus={() => {
                if (type === "date" || type === "datetime-local") {
                  return dayRefs.current.get(focusedDate) ?? true
                }
                return true
              }}
              className={cn(
                "origin-(--transform-origin) rounded-popover border border-border/60 bg-popover p-3 text-popover-foreground shadow-popover outline-none",
                "duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
                type === "time"
                  ? "w-[228px]"
                  : isDateTime && viewMode === "day"
                    ? "w-[440px]"
                    : "w-[290px]"
              )}
            >
              <Popover.Title className="sr-only">{meta.title}</Popover.Title>
              {body}
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                <FooterButton
                  onClick={handleQuickAction}
                  className="text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  {meta.quickLabel}
                </FooterButton>
                <div className="flex items-center gap-0.5">
                  {showClear && (
                    <FooterButton
                      onClick={handleClear}
                      className="text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      清除
                    </FooterButton>
                  )}
                  {needsConfirm && (
                    <>
                      <FooterButton
                        onClick={() => setOpen(false)}
                        className="text-muted-foreground hover:bg-secondary hover:text-foreground"
                      >
                        取消
                      </FooterButton>
                      <FooterButton
                        onClick={handleConfirm}
                        className="bg-primary px-3 text-primary-foreground shadow-sm hover:bg-primary-hover"
                      >
                        确定
                      </FooterButton>
                    </>
                  )}
                </div>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {showClear && (
        <Button variant="text" size="sm" bareContent pressFeedback={false}
          type="button"
          tabIndex={-1}
          aria-label="清除"
          onClick={handleClear}
          className={cn(
            "absolute top-1/2 z-10 flex -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            size === "sm" ? "right-1.5 size-4" : "right-2 size-5"
          )}
        >
          <XIcon className={size === "sm" ? "size-3" : "size-3.5"} />
        </Button>
      )}
      {name && (
        <input type="hidden" name={name} value={currentValue} disabled={disabled} />
      )}
    </div>
  )
}
