"use client";

import { cn } from "@/lib/utils";
import type { CompareMode, DashboardKpi, KpiComparison } from "@/lib/contract/dashboard";
import { Sparkline } from "./sparkline";
import { Button } from "@/components/ui/button";

// 首屏 KPI 卡。
//
// 视觉基线：**六张卡结构完全一致** —— 标题 / 数值 / 一行副说明 / 对比 chip / 迷你趋势。
// 任何一张卡少一行都会让整排错位，所以副说明不允许为空（无内容时给占位文案）。
//
// 下钻明细不再画在卡片内部（6 张卡各自展开会参差不齐）——
// 卡片只做「选中」语义，由父级把明细统一显示在整排下方。

const SPARK_COLOR: Record<string, string> = {
  revenue: "var(--chart-1)",
  cashIn: "var(--chart-3)",
  orders: "var(--chart-2)",
  aov: "var(--chart-4)",
  grossMargin: "var(--chart-5)",
  profit: "var(--chart-1)",
};

function formatValue(kpi: DashboardKpi): string {
  if (kpi.format === "currency") {
    return `¥${kpi.value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
  }
  if (kpi.format === "percent") {
    return `${(kpi.value * 100).toFixed(1)}%`;
  }
  return Math.round(kpi.value).toLocaleString("zh-CN");
}

function formatDelta(kpi: DashboardKpi, cmp: KpiComparison): { text: string; tone: string } {
  const noData = cmp.previous === null;
  const hasAbs = cmp.deltaAbs !== null && cmp.deltaAbs !== 0;
  const hasPct = cmp.deltaPct !== null;
  // 无可比数据：说清「没有可比数据」而不是只给一个「—」
  // （「— 上月」读起来像坏了，不知道是「持平」还是「没数据」）
  if (noData) return { text: "无可比数据", tone: "flat" };

  // 比率型指标用百分点差（pp），其余用百分比变化率
  if (cmp.deltaPp !== null) {
    const sign = cmp.deltaPp > 0 ? "+" : cmp.deltaPp < 0 ? "−" : "";
    const body = `${sign}${Math.abs(cmp.deltaPp).toFixed(1)}pp`;
    const dir = cmp.deltaPp > 0 ? "up" : cmp.deltaPp < 0 ? "down" : "flat";
    return { text: body, tone: kpi.higherIsBetter ? dir : "flat" };
  }

  if (!hasPct && !hasAbs) return { text: "持平", tone: "flat" };
  if (!hasPct) {
    const abs = cmp.deltaAbs as number;
    const sign = abs > 0 ? "+" : "−";
    const body = `${sign}${Math.abs(abs).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
    const dir = abs > 0 ? "up" : "down";
    return { text: body, tone: kpi.higherIsBetter ? dir : "flat" };
  }

  const pct = (cmp.deltaPct as number) * 100;
  const arrow = pct > 0 ? "▲" : pct < 0 ? "▼" : "—";
  const dir = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
  return {
    text: `${arrow} ${Math.abs(pct).toFixed(1)}%`,
    tone: kpi.higherIsBetter ? dir : "flat",
  };
}

export function KpiCard({
  kpi,
  compare,
  selected,
  onToggle,
  detailPanelId,
}: {
  kpi: DashboardKpi;
  compare: CompareMode;
  /** 是否为当前选中（选中卡高亮，其明细显示在整排下方的统一面板里） */
  selected: boolean;
  onToggle: () => void;
  /** 统一明细面板的 DOM id（aria-controls 指向它） */
  detailPanelId: string;
}) {
  const cmp = compare === "yoy" ? kpi.yoy : kpi.mom;
  const { text, tone } = formatDelta(kpi, cmp);
  const showLabel = compare !== "none";
  const neutralNote =
    !kpi.higherIsBetter && cmp.previous !== null
      ? "现金收款受充值节奏影响，下降未必变坏；建议结合储值剪刀差同看"
      : undefined;

  // 口径说明用 `aria-describedby` 关联（不能只靠 title —— 触屏与读屏都读不到）
  const hintId = `kpi-hint-${kpi.key}`;
  // 整卡的读屏标签：数值 + 对比 + 口径，避免读屏只念出碎片
  const ariaLabel = `${kpi.label} ${formatValue(kpi)}${
    showLabel
      ? cmp.previous === null
        ? `，${cmp.previousLabel}无可比数据`
        : `，较${cmp.previousLabel}${text}`
      : ""
  }`;

  return (
    <Button variant="text" size="md" bareContent pressFeedback={false}
      type="button"
      onClick={onToggle}
      aria-expanded={selected}
      aria-controls={detailPanelId}
      aria-label={ariaLabel}
      aria-describedby={hintId}
      className={cn(
        "group flex flex-col rounded-2xl border border-border/60 bg-card p-4 text-left shadow-card",
        "transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_2px_6px_rgba(58,52,46,0.10),0_14px_34px_rgba(58,52,46,0.12)]",
        // 键盘焦点必须可见 —— 整卡可点，Tab 要能定位到
        "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        selected && "border-primary/40"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-caption text-muted-foreground">{kpi.label}</span>
        <span
          className="cursor-help text-[10px] text-muted-foreground"
          title={kpi.hint}
          aria-hidden="true"
        >
          ⓘ
        </span>
      </div>

      <div className="tabular mt-1 text-[26px] font-semibold leading-none tracking-tight">
        {formatValue(kpi)}
      </div>

      <div className="mt-1 h-4 truncate text-[11px] text-muted-foreground">
        {kpi.sub ?? ""}
      </div>

      <div className="mt-2 flex h-[18px] items-center gap-1.5">
        {showLabel ? (
          <span
            // data-kpi-delta 是给自动化测试的稳定钩子：
            // 文案会随口径调整（"无可比数据" / "▲ 12.3%" / "持平"），
            // 让测试靠猜文案匹配会随改随坏。
            data-kpi-delta={kpi.key}
            data-kpi-delta-state={tone}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
              tone === "up" && "bg-success/15 text-success",
              tone === "down" && "bg-destructive/15 text-destructive",
              tone === "flat" && "bg-muted text-muted-foreground"
            )}
            title={neutralNote ?? `对比基准：${cmp.previousLabel}`}
          >
            {text}
            {/* 有可比数据时才显示基准名；无数据时 chip 已经自解释，不必再缀一个「上月」 */}
            {cmp.previous !== null && (
              <span className="font-normal opacity-80">{cmp.previousLabel}</span>
            )}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">未开启对比</span>
        )}
      </div>

      <div className="mt-1 h-[30px]">
        <Sparkline values={kpi.spark} color={SPARK_COLOR[kpi.key] ?? "var(--chart-1)"} />
      </div>

      {/* 口径说明：读屏可见、视觉隐藏（不用 title —— 触屏与读屏都读不到 title） */}
      <span id={hintId} className="sr-only">
        {kpi.hint}
      </span>
    </Button>
  );
}
