"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  TrendingUp,
  Users,
  AlertTriangle,
  Trophy,
  PackageCheck,
  Star,
  Coins,
  RotateCcw,
  LayoutGrid,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDashboardDataAction } from "@/app/(app)/dashboard/actions";
import type { DashboardRangePreset } from "@/app/(app)/dashboard/actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Collapse } from "@/components/ui/collapse";
import { BackToTopButton } from "@/components/ui/back-to-top";
import { cn } from "@/lib/utils";
import { formatPeriodSummary } from "@/lib/date";
import { formatYuan } from "@/lib/format";
import { WeeklyReportCard } from "./weekly-report-card";
import { KpiCard } from "./kpi-card";
import { TrendChart } from "./charts";
import { ProfitBreakdownPanel, RevenueStructurePanel } from "./finance-panels";
import {
  CustomerHealthPanel,
  OpsHealthPanel,
  StaffEfficiencyPanel,
  StorageHealthPanel,
} from "./ops-panels";
import type { CompareMode, TrendSeriesKey } from "@/lib/contract/dashboard";

// 时间范围预设：日 / 周 + 自然周期 + 指定月份 + 自定义区间
const RANGE_OPTIONS: { value: DashboardRangePreset; label: string }[] = [
  { value: "today", label: "今日" },
  { value: "yesterday", label: "昨日" },
  { value: "thisWeek", label: "本周" },
  { value: "lastMonth", label: "上月" },
  { value: "thisMonth", label: "本月" },
  { value: "thisQuarter", label: "本季" },
  { value: "thisYear", label: "本年" },
  { value: "month", label: "指定月份" },
  { value: "custom", label: "自定义" },
];

const COMPARE_OPTIONS: { value: CompareMode; label: string }[] = [
  { value: "mom", label: "环比" },
  { value: "yoy", label: "同比" },
  { value: "none", label: "不对比" },
];

/**
 * KPI 卡 → 趋势序列键。
 * 卡片迷你折线与趋势图**同源**（dashboard-core 从同一批聚合点派生，
 * 现金收款此前错用营业额序列已被修正），所以明细面板的精细走势图
 * 直接复用趋势序列，不必再画一遍口径。
 */
const KPI_TREND_KEY: Record<string, TrendSeriesKey> = {
  revenue: "revenue",
  cashIn: "cash",
  orders: "orders",
  aov: "aov",
  grossMargin: "grossMargin",
  profit: "profit",
};

/** 趋势数值格式化：金额 / 单量 / 百分比（明细面板与主趋势图共用同一套口径） */
function formatTrendValue(format: "currency" | "count" | "percent", v: number): string {
  if (format === "count") return `${Math.round(v)} 单`;
  if (format === "percent") return `${(v * 100).toFixed(1)}%`;
  return `¥${formatYuan(v)}`;
}

/** 趋势切换项：format 决定数值的呈现方式（比率型必须用百分比，不能当金额画） */
const TREND_OPTIONS: {
  value: TrendSeriesKey;
  label: string;
  format: "currency" | "count" | "percent";
}[] = [
  { value: "revenue", label: "营业额", format: "currency" },
  { value: "gross", label: "毛利", format: "currency" },
  { value: "grossMargin", label: "毛利率", format: "percent" },
  { value: "orders", label: "单量", format: "count" },
  { value: "aov", label: "客单价", format: "currency" },
  { value: "profit", label: "净利", format: "currency" },
  { value: "cash", label: "现金收款", format: "currency" },
];

type AnchorDef = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

const ANCHORS: AnchorDef[] = [
  { id: "overview", label: "概览", icon: LayoutGrid },
  { id: "trend", label: "趋势", icon: TrendingUp },
  { id: "revenue", label: "收入", icon: Wallet },
  { id: "customer", label: "客户", icon: Users },
  { id: "staff", label: "人效", icon: Coins },
  { id: "ops", label: "运营", icon: PackageCheck },
];

function Section({
  title,
  icon: Icon,
  hint,
  children,
  className,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2.5 text-title">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
            <Icon className="h-4 w-4" />
          </span>
          {title}
          {hint && (
            <span className="ml-auto text-caption font-normal text-muted-foreground">
              {hint}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/**
 * 分区导航（左侧竖排）。
 *
 * ⚠️ 为什么从「顶部吸顶横条」改成「左侧竖排」：
 * 顶部横条是 `sticky` + 半透明 + backdrop-blur，滚动时**盖在卡片标题上**——
 * 内容从它底下透出来，看起来像糊了一层；而且它占掉的正是标题的位置。
 * 改成左侧竖排后，导航与内容是**并排的两列**，互不遮挡。
 *
 * 高亮跟随滚动：IntersectionObserver 的 root 是视口，但页面真正的滚动容器是
 * `main.app-scroll`（不是 window），所以 rootMargin 的上边距按真实吸顶高度留。
 */
function SectionRail({ ready }: { ready: boolean }) {
  const [active, setActive] = useState("overview");

  useEffect(() => {
    // ⚠️ 必须在分区渲染出来之后再挂观察器：
    // 数据未加载时 section 还不存在，early-return 后就再也不会重新挂上，
    // 高亮会永远停在「概览」。
    if (!ready) return;
    const sections = ANCHORS.map((a) => document.getElementById(a.id)).filter(
      (el): el is HTMLElement => el !== null
    );
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-72px 0px -55% 0px", threshold: 0 }
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [ready]);

  const jump = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <nav
      aria-label="看板分区导航"
      // ⚠️ self-start 必须有：父级是 flex 行，默认 align-items:stretch 会把导航
      // 拉成「内容全高」（实测 3198px）。元素比视口还高时 sticky 无处可粘 ——
      // 表现为导航跟着页面一起滚走、高亮永远停在「概览」。self-start 让它只占自身高度。
      className="sticky top-4 hidden max-h-[calc(100vh-3rem)] w-[104px] shrink-0 self-start flex-col gap-1 overflow-y-auto xl:flex"
    >
      {ANCHORS.map((a) => {
        const isActive = active === a.id;
        const Icon = a.icon;
        return (
          <Button variant="text" size="md" bareContent pressFeedback={false}
            key={a.id}
            type="button"
            onClick={() => jump(a.id)}
            // 当前分区用 aria-current 告知读屏（颜色高亮只是视觉冗余）
            aria-current={isActive ? "true" : undefined}
            className={cn(
              "group flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              isActive
                ? "bg-primary-soft text-primary-ink"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors",
                isActive ? "bg-card text-primary-ink" : "bg-muted/60 text-muted-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <span className="text-[13px] leading-tight">{a.label}</span>
          </Button>
        );
      })}
    </nav>
  );
}

/**
 * 窄屏降级用的横向分区条。
 *
 * ⚠️ 刻意**不做 sticky**：一旦吸顶就会盖住内容（这正是被改掉的那个问题）。
 * 它随页面滚走，窄屏下用户靠滚动本身定位，不再需要悬浮导航。
 */
function SectionChips() {
  const jump = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <nav
      aria-label="看板分区导航"
      className="flex gap-1.5 overflow-x-auto pb-0.5 xl:hidden"
    >
      {ANCHORS.map((a) => (
        <Button variant="text" size="sm" bareContent pressFeedback={false}
          key={a.id}
          type="button"
          onClick={() => jump(a.id)}
          className={cn(
            "shrink-0 rounded-full border border-border/60 px-3 py-1 text-[12.5px] transition-colors",
            "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {a.label}
        </Button>
      ))}
    </nav>
  );
}

export function DashboardPage() {
  const router = useRouter();
  const {
    preset,
    month,
    custom,
    customError,
    range: activeRange,
    handlePresetChange,
    updateMonth,
    updateCustom,
  } = useDateRange<DashboardRangePreset>({ initialPreset: "thisMonth" });
  const [compare, setCompare] = useState<CompareMode>("mom");
  const [trendKey, setTrendKey] = useState<TrendSeriesKey>("revenue");
  // 当前选中的 KPI 卡：明细不再画在卡片内部，而是统一显示在整排下方的面板里
  const [selectedKpiKey, setSelectedKpiKey] = useState<string | null>(null);
  const { data, loading, error, reload } = useBackend(
    () => getDashboardDataAction(activeRange),
    [activeRange]
  );
  const selectedKpi =
    (selectedKpiKey && data?.kpis.find((k) => k.key === selectedKpiKey)) || null;

  const trendMeta = TREND_OPTIONS.find((t) => t.value === trendKey) ?? TREND_OPTIONS[0];
  const trendSeries = useMemo(
    () => data?.trend[trendKey] ?? [],
    [data, trendKey]
  );
  const trendTotals = data?.trendTotals[trendKey];

  const formatTrend = useCallback(
    (v: number) => {
      if (trendMeta.format === "count") return `${Math.round(v)} 单`;
      if (trendMeta.format === "percent") return `${(v * 100).toFixed(1)}%`;
      return `¥${formatYuan(v)}`;
    },
    [trendMeta.format]
  );

  /**
   * 对比周期的趋势线：按「第 N 天」位置对齐（本月第 1 天 ↔ 上月第 1 天）。
   * 主趋势图与 KPI 明细面板的精细走势图共用这套逻辑（按指标键传入）。
   */
  const getCompareSeries = useCallback(
    (key: TrendSeriesKey) => {
      if (!data || compare === "none") return null;
      // 上一周期完全没有数据时**不画对比线** ——
      // 全 0 的平线会被误读成「上一周期业绩为零」，而不是「上一周期没数据」。
      const totals = data.trendTotals[key];
      const prevTotal = compare === "yoy" ? totals?.yoy : totals?.mom;
      if (prevTotal === null || prevTotal === undefined) return null;
      const src = compare === "yoy" ? data.trendCompare.yoy : data.trendCompare.mom;
      const values = (src[key] ?? []).map((p) => p.value);
      if (values.length === 0) return null;
      if (!values.some((v) => v !== 0)) return null;
      // 截到与当期等长：当期可能只到今天（本月），对比期要取同样的天数才公平
      const n = Math.min(values.length, data.trend[key]?.length ?? 0);
      if (n === 0) return null;
      return {
        label: compare === "yoy" ? "去年同期" : "上一周期",
        values: values.slice(0, n),
      };
    },
    [data, compare]
  );

  const compareSeries = useMemo(() => getCompareSeries(trendKey), [getCompareSeries, trendKey]);

  /** 明细面板走势图：选中 KPI 对应的趋势序列与对比线（与卡片折线同源） */
  const kpiTrendKey = selectedKpi ? KPI_TREND_KEY[selectedKpi.key] : undefined;
  const kpiTrendSeries = kpiTrendKey ? data?.trend[kpiTrendKey] ?? [] : [];
  const kpiCompareSeries = kpiTrendKey ? getCompareSeries(kpiTrendKey) : null;
  const kpiTrendFormat: "currency" | "count" | "percent" =
    selectedKpi?.format === "percent"
      ? "percent"
      : selectedKpi?.format === "integer"
        ? "count"
        : "currency";

  const trendSummary = useMemo(() => {
    if (!trendTotals) return null;
    const prev = compare === "yoy" ? trendTotals.yoy : trendTotals.mom;
    const prevLabel = compare === "yoy" ? "去年同期" : "上一周期";
    if (prev === null) return { prevLabel, prevText: "—", deltaText: null as string | null };
    const diff = trendTotals.current - prev;
    const pct = prev === 0 ? null : (diff / prev) * 100;
    return {
      prevLabel,
      prevText: formatTrend(prev),
      deltaText:
        pct === null
          ? `较${prevLabel} ${diff > 0 ? "+" : "−"}${formatYuan(Math.abs(diff))}`
          : `较${prevLabel} ${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct).toFixed(1)}%`,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trendTotals, compare]);

  /** 峰值：比「共 N 个数据点」有用得多 —— 老板关心哪天最好 */
  const trendPeak = useMemo(() => {
    if (trendSeries.length === 0) return null;
    let best = trendSeries[0];
    for (const p of trendSeries) if (p.value > best.value) best = p;
    return { label: best.label, value: best.value };
  }, [trendSeries]);

  /**
   * 口径提醒：把「看起来很漂亮但其实是没数据」的比率点破。
   * 例：本月没卖过商品 → 商品成本 0 → 毛利率 100%。数字没算错，但会被误读成经营极好。
   */
  const caveats = useMemo(() => {
    if (!data) return [];
    const out: string[] = [];
    const hasProductSale = data.revenueMix.some((m) => m.label === "商品" && m.value > 0);
    if (!hasProductSale && data.profit.revenue > 0) {
      out.push("本期没有商品销售，商品成本为 0，所以毛利率显示 100% —— 这是口径现象，不代表真实盈利能力。");
    }
    if (data.profit.expense === 0 && data.profit.revenue > 0) {
      out.push("本期没有录入期间费用，所以费用率显示 0%、净利率等于毛利率。");
    }
    return out;
  }, [data]);

  /** 利润构成比例条：营业额 → 商品成本 / 期间费用 / 净利 */
  const profitBar = useMemo(() => {
    if (!data) return null;
    const rev = data.profit.revenue;
    if (rev <= 0) return null;
    const cost = data.profit.productCost;
    const expense = data.profit.expense;
    const profit = data.profit.profit;
    return {
      revenue: rev,
      cost,
      expense,
      profit,
      costPct: Math.max(0, Math.min(100, (cost / rev) * 100)),
      expensePct: Math.max(0, Math.min(100, (expense / rev) * 100)),
      profitPct: Math.max(0, Math.min(100, (profit / rev) * 100)),
    };
  }, [data]);

  return (
    <div className="space-y-5">
      {/* 页头：周期选择（左）/ 对比基准（右）同一行，切换周期不跳动 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DateRangePicker
          presets={RANGE_OPTIONS}
          preset={preset}
          onPresetChange={handlePresetChange}
          month={month}
          onMonthChange={updateMonth}
          custom={custom}
          onCustomChange={updateCustom}
          error={customError}
          summary={
            data
              ? `${formatPeriodSummary(data.range)}${loading ? " · 更新中…" : ""}`
              : "加载中…"
          }
        />
        <div className="flex items-center gap-2">
          <span className="text-caption text-muted-foreground">对比</span>
          {/* 全局 Tabs 组件（胶囊 + 滑动指示器），与全站分段切换保持同一手感 */}
          <Tabs value={compare} onValueChange={(v) => setCompare(v as CompareMode)}>
            <TabsList aria-label="对比基准">
              {COMPARE_OPTIONS.map((o) => (
                <TabsTrigger key={o.value} value={o.value}>
                  {o.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>

      {error ? (
        // 错误态：role="alert" 让读屏立即播报（而不是静默失败）
        <div
          role="alert"
          className="flex flex-col items-center gap-2 py-24 text-body text-muted-foreground"
        >
          <p>看板数据加载失败：{error}</p>
          <Button variant="outline" size="md" onClick={reload}>
            <RotateCcw className="h-4 w-4" />
            重试
          </Button>
        </div>
      ) : !data ? (
        // 加载态：aria-busy + aria-label，读屏知道"正在加载"而不是空白
        <div className="space-y-6" aria-busy="true" aria-label="看板数据加载中">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-32 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className="flex gap-5">
          <SectionRail ready={!!data} />

          <div
            className={cn("min-w-0 flex-1 space-y-6 transition-opacity", loading && "opacity-60")}
            // 切换周期时的刷新：aria-busy 让读屏知道数据在更新
            aria-busy={loading}
          >
            <SectionChips />

            {/* ============ 首屏：6 张 KPI 卡 + 利润构成比例条 ============ */}
            <section id="overview" className="scroll-mt-6">
              {/* ⚠️ 必须显式 items-stretch：KPI 卡是 Button 渲染的按钮元素，浏览器会按 baseline 对齐
                grid item（按钮默认 vertical-align: baseline），导致「客流」这类
                数值较短的卡片整体上移 2px，整排基线错位。 */}
              <div className="grid grid-cols-2 items-stretch gap-3 md:grid-cols-3 xl:grid-cols-6">
                {data.kpis.map((kpi) => (
                  <KpiCard
                    key={kpi.key}
                    kpi={kpi}
                    compare={compare}
                    selected={selectedKpiKey === kpi.key}
                    onToggle={() =>
                      setSelectedKpiKey((cur) => (cur === kpi.key ? null : kpi.key))
                    }
                    detailPanelId="kpi-detail-panel"
                  />
                ))}
              </div>

              {/* 统一明细面板：点击卡片只做选中高亮，明细集中显示在整排下方。
                  必须用常驻 DOM 的 Collapse（不能条件渲染），展开收起才有平滑过渡。
                  布局：左侧字段纵向排列（数值重点标注），右侧该指标的精细走势图
                  （与卡片迷你折线同源的真实序列，主趋势图组件复用，含对比线）。 */}
              <Collapse open={!!selectedKpi} className="mt-3">
                <div
                  id="kpi-detail-panel"
                  className="rounded-xl border border-primary/30 bg-card px-4 py-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-caption font-medium text-foreground">
                      {selectedKpi?.label} · 明细
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {selectedKpi?.hint}
                    </span>
                  </div>
                  {selectedKpi && selectedKpi.drill.length > 0 ? (
                    <div className="mt-2 grid gap-x-6 gap-y-3 md:grid-cols-[minmax(180px,220px)_minmax(0,1fr)]">
                      {/* 左：字段纵向排列。扣减项（值带 −）标红，其余数值加粗 */}
                      <dl className="flex flex-col gap-1.5 md:border-r md:border-border/60 md:pr-5">
                        {selectedKpi.drill.map((row) => {
                          const negative = row.value.includes("−") || row.value.includes("-");
                          return (
                            <div
                              key={row.label}
                              className="flex items-baseline justify-between gap-3 text-[12.5px]"
                            >
                              <dt className="text-muted-foreground">{row.label}</dt>
                              <dd
                                className={cn(
                                  "tabular font-semibold",
                                  negative ? "text-destructive" : "text-foreground"
                                )}
                              >
                                {row.value}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                      {/* 右：该指标的分区走势（按日 / 周 / 月自动分桶），空态自解释 */}
                      <div className="min-w-0">
                        <div className="mb-1 text-caption text-muted-foreground">
                          {data.range.label}
                          {selectedKpi.label}走势 ·{" "}
                          {data.trendGranularity === "day"
                            ? "按日"
                            : data.trendGranularity === "week"
                              ? "按周"
                              : "按月"}
                        </div>
                        <TrendChart
                          data={kpiTrendSeries}
                          compare={kpiCompareSeries}
                          compareFormatValue={(v) => formatTrendValue(kpiTrendFormat, v)}
                          height={150}
                          formatValue={(v) => formatTrendValue(kpiTrendFormat, v)}
                          ariaLabel={`${data.range.label}${selectedKpi.label}走势`}
                          emptyTitle={`${data.range.label}还没有${selectedKpi.label}数据`}
                          emptyHint="这个周期内没有已支付订单，所以画不出曲线。等有单之后这里会按日 / 周 / 月自动出图。"
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-caption text-muted-foreground">
                      这项指标暂无下钻明细。
                    </p>
                  )}
                </div>
              </Collapse>

              {/* 利润构成条：一条比例条看穿「赚了多少」——
                  文字等式（营业额 − 成本 − 费用 = 净利）要读三遍才懂，比例条一眼就懂。 */}
              {profitBar && (
                <div className="mt-3 rounded-xl border border-border/60 bg-card px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-caption text-muted-foreground">本期利润构成</span>
                    <span className="tabular text-caption text-muted-foreground">
                      营业额 ¥{formatYuan(profitBar.revenue)} · 毛利率{" "}
                      {(data.profit.grossMargin * 100).toFixed(1)}% · 净利率{" "}
                      {(data.profit.netMargin * 100).toFixed(1)}% · 费用率{" "}
                      {(data.profit.expenseRate * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-muted">
                    {profitBar.costPct > 0 && (
                      <span
                        className="bg-destructive/70"
                        style={{ width: `${profitBar.costPct}%` }}
                        title={`商品成本 ¥${formatYuan(profitBar.cost)}`}
                      />
                    )}
                    {profitBar.expensePct > 0 && (
                      <span
                        className="bg-warning/70"
                        style={{ width: `${profitBar.expensePct}%` }}
                        title={`期间费用 ¥${formatYuan(profitBar.expense)}`}
                      />
                    )}
                    {profitBar.profitPct > 0 && (
                      <span
                        className={cn(
                          profitBar.profit >= 0 ? "bg-success" : "bg-destructive"
                        )}
                        style={{ width: `${profitBar.profitPct}%` }}
                        title={`净利 ¥${formatYuan(profitBar.profit)}`}
                      />
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-caption">
                    <LegendDot className="bg-destructive/70" label="商品成本" value={`¥${formatYuan(profitBar.cost)}`} />
                    <LegendDot className="bg-warning/70" label="期间费用" value={`¥${formatYuan(profitBar.expense)}`} />
                    <LegendDot
                      className={profitBar.profit >= 0 ? "bg-success" : "bg-destructive"}
                      label="净利"
                      value={`¥${formatYuan(profitBar.profit)}`}
                      strong
                    />
                  </div>
                </div>
              )}

              {data.profit.expenseExcludedPurchase > 0 && (
                <p className="mt-1.5 text-caption text-warning">
                  费用已排除「采购」类 ¥{formatYuan(data.profit.expenseExcludedPurchase)}
                  （采购走库存入库，避免与商品成本重复扣减）
                </p>
              )}

              {/* 口径提醒：把「看起来漂亮但其实是没数据」的比率点破 */}
              {caveats.length > 0 && (
                <div className="mt-2 space-y-1 rounded-xl border border-warning/25 bg-warning/10 px-4 py-2.5">
                  {caveats.map((c) => (
                    <p key={c} className="text-caption leading-relaxed text-foreground">
                      <span className="mr-1.5">⚑</span>
                      {c}
                    </p>
                  ))}
                </div>
              )}
            </section>

            {/* ============ 趋势 + 今日实时 ============ */}
            <section id="trend" className="scroll-mt-6 grid gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 rounded-[20px] border border-border/60 bg-card p-5 shadow-card">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  <span className="text-title font-semibold">{data.range.label}趋势</span>
                  <span className="text-caption text-muted-foreground">
                    {trendMeta.label} ·{" "}
                    {data.trendGranularity === "day"
                      ? "按日"
                      : data.trendGranularity === "week"
                        ? "按周"
                        : "按月"}
                  </span>
                </div>

                {/* 指标切换：独立成行，避免与标题挤在一行里看不清；同样用全局 Tabs 组件 */}
                <Tabs value={trendKey} onValueChange={(v) => setTrendKey(v as TrendSeriesKey)}>
                  <TabsList aria-label="趋势指标" className="mb-3 flex-wrap">
                    {TREND_OPTIONS.map((o) => (
                      <TabsTrigger key={o.value} value={o.value}>
                        {o.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>

                <TrendChart
                  data={trendSeries}
                  compare={compareSeries}
                  compareFormatValue={formatTrend}
                  ariaLabel={`${data.range.label}${trendMeta.label}趋势`}
                  formatValue={formatTrend}
                  emptyTitle={`${data.range.label}还没有${trendMeta.label}数据`}
                  emptyHint="这个周期内没有已支付订单，所以画不出曲线。等有单之后这里会按日 / 周 / 月自动出图。"
                />

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
                  <span>
                    区间合计{" "}
                    <b className="tabular text-foreground">
                      {trendTotals
                        ? trendMeta.format === "count"
                          ? `${Math.round(trendTotals.current)} 单`
                          : trendMeta.format === "percent"
                            ? `${(trendTotals.current * 100).toFixed(1)}%`
                            : `¥${formatYuan(trendTotals.current)}`
                        : "—"}
                    </b>
                  </span>
                  {trendPeak && trendPeak.value > 0 && (
                    <span>
                      峰值 {trendPeak.label} ·{" "}
                      <b className="tabular text-foreground">{formatTrend(trendPeak.value)}</b>
                    </span>
                  )}
                  {trendSummary && compare !== "none" && (
                    <span>
                      {trendSummary.prevLabel} {trendSummary.prevText}
                      {trendSummary.deltaText && (
                        <span className="ml-1.5 text-foreground">{trendSummary.deltaText}</span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* 今日实时：当天已发生的经营状况 */}
              <div className="rounded-[20px] border border-border/60 bg-card p-5 shadow-card">
                <div className="mb-3 flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
                    <span className="text-[13px]">☀</span>
                  </span>
                  <div>
                    <div className="text-title font-semibold">今日实时</div>
                    <div className="text-caption text-muted-foreground">
                      只看今天，不随所选周期变化
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <StatCard
                    size="sm"
                    label="今日营业额"
                    value={`¥${formatYuan(data.overview.todayRevenue)}`}
                  />
                  <StatCard
                    size="sm"
                    label="今日客流"
                    value={String(data.overview.todayOrders)}
                    unit="单"
                  />
                  <StatCard
                    size="sm"
                    label="寄养占用"
                    value={`${data.overview.boardingOccupancy}%`}
                    tone={data.overview.boardingOccupancy >= 85 ? "warning" : "default"}
                  />
                  <StatCard
                    size="sm"
                    label="库存预警"
                    value={String(data.overview.stockWarning)}
                    unit="件"
                    tone={data.overview.stockWarning > 0 ? "danger" : "default"}
                  />
                </div>
                {data.overview.expiryWarning > 0 && (
                  <p className="mt-3 text-caption text-warning">
                    另有 {data.overview.expiryWarning} 件商品临期 / 过期
                  </p>
                )}
              </div>
            </section>

            {/* ============ 收入结构 + 成本利润 ============ */}
            <section id="revenue" className="scroll-mt-6 grid items-start gap-4 lg:grid-cols-2">
              <RevenueStructurePanel finance={data.finance} rangeLabel={data.range.label} />
              <ProfitBreakdownPanel finance={data.finance} revenue={data.profit.revenue} />
            </section>

            {/* ============ 客户：储值健康度 + 客户健康 + 会员结构 ============ */}
            <section id="customer" className="scroll-mt-6 space-y-4">
              {/* S5-0 储值健康度：余额是存量指标，与首屏的流量指标分开 */}
              <StorageHealthPanel health={data.storageHealth} rangeLabel={data.range.label} />

              {/* S5 客户健康：复购率 / 次卡余量 / 会员贡献 */}
              <CustomerHealthPanel
                customer={data.customerHealth}
                packages={data.packageBalance}
                rangeLabel={data.range.label}
              />

              {/* ⚠️ items-start：卡片按自身内容高度排布。
                  否则网格会把所有卡片拉齐到最高那张的高度 ——
                  一个空态卡片旁边有张内容多的卡片，空的那张就留出一大片空白。 */}
              <div className="grid items-start gap-4 lg:grid-cols-3">
                <Section title="会员分析" icon={Users}>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-body text-muted-foreground">
                        新增会员（{data.range.label}）
                      </span>
                      <span className="tabular text-body font-semibold">{data.newMembers}</span>
                    </div>
                    {data.memberLevels.every((lv) => lv.count === 0) ? (
                      <EmptyState
                        compact
                        title="还没有会员等级数据"
                        hint="在会员中心给会员设置等级后，这里会显示各等级的分布。"
                      />
                    ) : (
                      <div className="space-y-2">
                        {data.memberLevels.map((lv) => {
                          const total = data.memberLevels.reduce((s, x) => s + x.count, 0);
                          return (
                            <div key={lv.label} className="flex items-center gap-3">
                              <span className="w-16 text-body text-muted-foreground">{lv.label}</span>
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full rounded-full bg-primary"
                                  style={{
                                    width: total > 0 ? `${(lv.count / total) * 100}%` : "0%",
                                  }}
                                />
                              </div>
                              <span className="tabular w-8 text-right text-body font-medium">
                                {lv.count}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Section>

                <Section title="服务销量 Top5" icon={Trophy} hint={data.range.label}>
                  <RankList
                    items={data.serviceRanking.map((s) => ({
                      name: s.name,
                      value: `${s.quantity} 次`,
                    }))}
                    emptyTitle="本区间没有服务成交"
                    emptyHint="服务销量按已支付订单里的服务条目统计 —— 这个周期还没开服务单。"
                  />
                </Section>

                <Section title="商品销量 Top5" icon={Star} hint={data.range.label}>
                  <RankList
                    items={data.productRanking.map((s) => ({
                      name: s.name,
                      value: `${s.quantity} 件`,
                    }))}
                    emptyTitle="本区间没有商品成交"
                    emptyHint="商品销量按已支付订单里的商品条目统计 —— 这个周期还没卖出商品。"
                  />
                </Section>
              </div>

              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Section title="储值金额 Top10" icon={TrendingUp} hint="累计">
                  <RankList
                    items={data.topStored.map((m) => ({
                      name: `${m.name}${m.phone ? ` · ${m.phone.slice(-4)}` : ""}`,
                      value: `${m.total.toLocaleString("zh-CN")} 元`,
                    }))}
                    emptyTitle="还没有会员储值"
                    emptyHint="在会员中心给会员充值后，这里会按累计充值金额排出前 10 名。"
                  />
                </Section>

                <Section title="套餐核销率" icon={PackageCheck} hint="累计">
                  <div className="space-y-3">
                    {data.packageRates.length === 0 ? (
                      <EmptyState
                        compact
                        title="还没有已售套餐"
                        hint="在套餐管理里上架套餐、并在收银台卖出后，这里会显示每种套餐的核销进度。"
                      />
                    ) : (
                      data.packageRates.map((p) => (
                        <div key={p.name} className="flex items-center gap-3">
                          <span className="w-24 truncate text-body">{p.name}</span>
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-chart-2"
                              style={{ width: `${Math.min(100, p.rate)}%` }}
                            />
                          </div>
                          <span className="tabular w-24 text-right text-caption text-muted-foreground">
                            {p.redeemed}/{p.sold} 次
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </Section>
              </div>
            </section>

            {/* ============ 人效 + 员工提成 ============ */}
            <section id="staff" className="scroll-mt-6 space-y-4">
              {/* S6 人效 */}
              <StaffEfficiencyPanel
                efficiency={data.staffEfficiency}
                rangeLabel={data.range.label}
              />

              {data.commission.length > 0 && (
                <Section
                  title={`员工提成（${data.range.label}）`}
                  icon={Coins}
                  hint={`合计 ¥${data.commissionTotal.toLocaleString("zh-CN")}`}
                >
                  <div className="space-y-2.5">
                    {data.commission.map((c) => (
                      <div
                        key={c.staffId}
                        className="flex items-center justify-between rounded-xl border border-border/40 bg-card px-3 py-2"
                      >
                        <div>
                          <div className="text-body font-medium">{c.staffName}</div>
                          <div className="text-caption text-muted-foreground">
                            {c.serviceCount} 单服务 · 营业额 ¥
                            {c.revenue.toLocaleString("zh-CN")}
                          </div>
                        </div>
                        <div className="tabular text-body font-semibold text-primary-ink">
                          ¥{c.commission.toLocaleString("zh-CN")}
                        </div>
                      </div>
                    ))}
                    {/* 合计与明细之差 = 未归属（老板自单等）—— 不说清楚会以为算错了 */}
                    {Math.abs(
                      data.commissionTotal -
                        data.commission.reduce((s, c) => s + c.commission, 0)
                    ) > 0.01 && (
                      <p className="text-caption text-muted-foreground">
                        合计里含{" "}
                        <b className="tabular text-foreground">
                          ¥
                          {(
                            data.commissionTotal -
                            data.commission.reduce((s, c) => s + c.commission, 0)
                          ).toLocaleString("zh-CN")}
                        </b>{" "}
                        未归属提成（老板自单等无服务员的订单）—— 提成明细页可查看归属规则。
                      </p>
                    )}
                    <Button
                      variant="outline"
                      size="md"
                      className="w-full"
                      onClick={() => {
                        // 带当前周期跳转，提成页直接落在同一统计区间
                        const q = new URLSearchParams();
                        q.set("preset", activeRange.preset);
                        if (activeRange.month) q.set("month", activeRange.month);
                        if (activeRange.start) q.set("start", activeRange.start);
                        if (activeRange.end) q.set("end", activeRange.end);
                        router.push(`/commission?${q.toString()}`);
                      }}
                    >
                      查看提成明细与结算单
                    </Button>
                  </div>
                </Section>
              )}
            </section>

            {/* ============ 运营健康 ============ */}
            <section id="ops" className="scroll-mt-6 space-y-4">
              {/* S7 运营健康 */}
              <OpsHealthPanel ops={data.opsHealth} rangeLabel={data.range.label} />

              {data.stockWarnings.length > 0 && (
                <Section title="库存预警" icon={AlertTriangle}>
                  <div className="flex flex-wrap gap-2">
                    {data.stockWarnings.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-1.5 text-body"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
                        <span>{p.name}</span>
                        <span className="tabular text-caption text-destructive">
                          余 {p.stock}
                          {p.threshold > 0 ? `（预警 ${p.threshold}）` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              {/* 经营报告（随所选时间范围） */}
              <WeeklyReportCard data={data} range={activeRange} />
            </section>
          </div>
        </div>
      )}

      {/* 返回顶部：看板内容长、滚动距离大，滑动超过一屏后出现悬浮按钮 */}
      {data && !error && <BackToTopButton />}
    </div>
  );
}

/** 比例条图例：色块 + 名称 + 数值 */
function LegendDot({
  className,
  label,
  value,
  strong,
}: {
  className: string;
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2 w-2 shrink-0 rounded-full", className)} aria-hidden="true" />
      <span className="text-muted-foreground">{label}</span>
      <b className={cn("tabular", strong && "text-foreground")}>{value}</b>
    </span>
  );
}

function RankList({
  items,
  emptyTitle,
  emptyHint,
}: {
  items: { name: string; value: string }[];
  emptyTitle?: string;
  emptyHint?: string;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        compact
        title={emptyTitle ?? "没有可排名的数据"}
        hint={emptyHint}
      />
    );
  }
  return (
    <ol className="space-y-2.5">
      {items.map((item, i) => (
        <li key={item.name} className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2.5 text-body">
            <span className="tabular shrink-0 text-caption text-muted-foreground">
              {i + 1}.
            </span>
            <span className="truncate">{item.name}</span>
          </span>
          <span className="tabular shrink-0 text-body font-medium">{item.value}</span>
        </li>
      ))}
    </ol>
  );
}
