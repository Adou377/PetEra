"use client";

import * as React from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DatePicker } from "@/components/ui/date-picker";
import { cn } from "@/lib/utils";
import { currentMonthLabel, customRangeError, defaultCustomRange } from "@/lib/date";

/** 预设周期选项：value 由业务方定义，组件不假设具体枚举 */
export type DateRangePresetOption<TPreset extends string = string> = {
  value: TPreset;
  label: string;
};

export type DateRangeCustom = { start: string; end: string };

/** 查询入参：preset 为当前周期，month / start / end 仅在对应 preset 下携带 */
export type DateRangeSelection<TPreset extends string = string> = {
  preset: TPreset;
  month?: string;
  start?: string;
  end?: string;
};

export type UseDateRangeOptions<TPreset extends string> = {
  initialPreset: TPreset;
  /** “指定月份”对应的 preset 值，默认 "month" */
  monthPreset?: string;
  /** “自定义区间”对应的 preset 值，默认 "custom" */
  customPreset?: string;
  /**
   * 初始查询范围（可来自 URL 查询参数）。
   * 传入时以其为准初始化 preset / month / custom 三态，
   * 用于「从别处带周期跳转过来」的场景（如看板 → 提成页）。
   */
  initialRange?: DateRangeSelection<TPreset>;
};

/**
 * 预设周期 + 指定月份 + 自定义区间的状态管理。
 * 返回当前选中态、校验错误与可直接传给查询接口的 range。
 */
export function useDateRange<TPreset extends string>({
  initialPreset,
  monthPreset = "month",
  customPreset = "custom",
  initialRange,
}: UseDateRangeOptions<TPreset>) {
  const [preset, setPreset] = React.useState<TPreset>(
    initialRange?.preset ?? initialPreset
  );
  const [month, setMonth] = React.useState(
    initialRange?.month ?? currentMonthLabel
  );
  const [custom, setCustom] = React.useState<DateRangeCustom>(
    initialRange && initialRange.preset === customPreset
      ? { start: initialRange.start ?? "", end: initialRange.end ?? "" }
      : defaultCustomRange
  );
  const [range, setRange] = React.useState<DateRangeSelection<TPreset>>(
    initialRange ?? { preset: initialPreset }
  );

  const customError =
    preset === customPreset ? customRangeError(custom.start, custom.end) : null;

  const handlePresetChange = (value: TPreset) => {
    setPreset(value);
    if (value === monthPreset) {
      setRange({ preset: value, month });
    } else if (value === customPreset) {
      if (customRangeError(custom.start, custom.end)) {
        const next = defaultCustomRange();
        setCustom(next);
        setRange({ preset: value, start: next.start, end: next.end });
      } else {
        setRange({ preset: value, start: custom.start, end: custom.end });
      }
    } else {
      setRange({ preset: value });
    }
  };

  const updateMonth = (value: string) => {
    setMonth(value);
    if (value) setRange({ preset: monthPreset as TPreset, month: value });
  };

  const updateCustom = (next: DateRangeCustom) => {
    setCustom(next);
    if (!customRangeError(next.start, next.end)) {
      setRange({ preset: customPreset as TPreset, start: next.start, end: next.end });
    }
  };

  return {
    preset,
    month,
    custom,
    customError,
    range,
    handlePresetChange,
    updateMonth,
    updateCustom,
  };
}

export type DateRangePickerProps<TPreset extends string = string> = {
  /** 周期预设列表（业务方传入） */
  presets: DateRangePresetOption<TPreset>[];
  /** 当前选中的预设 */
  preset: TPreset;
  onPresetChange: (value: TPreset) => void;
  /** 指定月份值（yyyy-MM） */
  month?: string;
  onMonthChange?: (value: string) => void;
  /** 自定义起止日期（yyyy-MM-dd） */
  custom?: DateRangeCustom;
  onCustomChange?: (next: DateRangeCustom) => void;
  /** “指定月份”对应的 preset 值，默认 "month" */
  monthPreset?: string;
  /** “自定义区间”对应的 preset 值，默认 "custom" */
  customPreset?: string;
  /** 校验错误：有值时显示在右侧并标红 */
  error?: string | null;
  /** 无错误时显示在右侧的摘要内容 */
  summary?: React.ReactNode;
  className?: string;
  monthLabel?: string;
  monthAriaLabel?: string;
  startAriaLabel?: string;
  endAriaLabel?: string;
};

/**
 * 通用日期区间选择条：预设 Tabs + 指定月份 / 自定义起止日期控件 + 右侧状态文案。
 * 完全受控，不绑定具体业务枚举或文案（除日期控件自身的通用标签外均可覆盖）。
 */
export function DateRangePicker<TPreset extends string = string>({
  presets,
  preset,
  onPresetChange,
  month = "",
  onMonthChange,
  custom,
  onCustomChange,
  monthPreset = "month",
  customPreset = "custom",
  error,
  summary,
  className,
  monthLabel = "查看月份",
  monthAriaLabel = "选择月份",
  startAriaLabel = "开始日期",
  endAriaLabel = "结束日期",
}: DateRangePickerProps<TPreset>) {
  const range = custom ?? { start: "", end: "" };
  const patchCustom = (patch: Partial<DateRangeCustom>) => {
    onCustomChange?.({ ...range, ...patch });
  };
  const showStatus = error != null || summary != null;

  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2", className)}>
      <div className="flex min-w-0 items-center gap-3">
        <Tabs value={preset} onValueChange={(v) => onPresetChange(v as TPreset)}>
          <TabsList>
            {presets.map((o) => (
              <TabsTrigger key={o.value} value={o.value}>
                {o.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {preset === monthPreset && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-caption text-muted-foreground">{monthLabel}</span>
            <DatePicker
              type="month"
              size="sm"
              value={month}
              onChange={(v) => onMonthChange?.(v)}
              aria-label={monthAriaLabel}
              className="w-[150px]"
            />
          </div>
        )}
        {preset === customPreset && (
          <div className="flex shrink-0 items-center gap-2">
            <DatePicker
              type="date"
              size="sm"
              value={range.start}
              onChange={(v) => patchCustom({ start: v })}
              aria-label={startAriaLabel}
              className="w-[150px]"
            />
            <span className="text-caption text-muted-foreground">至</span>
            <DatePicker
              type="date"
              size="sm"
              value={range.end}
              onChange={(v) => patchCustom({ end: v })}
              aria-label={endAriaLabel}
              className="w-[150px]"
            />
          </div>
        )}
      </div>
      {showStatus && (
        <p
          className={cn(
            "shrink-0 whitespace-nowrap text-right text-caption",
            error ? "text-destructive" : "text-muted-foreground"
          )}
          title={error ?? undefined}
        >
          {error ?? summary}
        </p>
      )}
    </div>
  );
}
