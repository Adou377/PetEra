"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import {
  TrendingUp,
  Users,
  AlertTriangle,
  Trophy,
  PackageCheck,
  Star,
  Coins,
  RotateCcw,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDashboardDataAction } from "@/app/(app)/dashboard/actions";
import type { DashboardRangeInput, DashboardRangePreset } from "@/app/(app)/dashboard/actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DateField } from "@/components/ui/date-field";
import { cn } from "@/lib/utils";
import { WeeklyReportCard } from "./weekly-report-card";

// 图表组件非首屏懒加载（拆出首屏主 chunk）
const StatCard = dynamic(() => import("./charts").then((m) => m.StatCard), {
  ssr: false,
  loading: () => <Skeleton className="h-24 w-full" />,
});
const LineChart = dynamic(() => import("./charts").then((m) => m.LineChart), {
  ssr: false,
  loading: () => <Skeleton className="h-[190px] w-full" />,
});
const DonutChart = dynamic(() => import("./charts").then((m) => m.DonutChart), {
  ssr: false,
  loading: () => <Skeleton className="h-48 w-full" />,
});

// 时间范围预设：自然周期（整月/整季/整年）+ 任意指定月份 + 自定义区间
const RANGE_OPTIONS: { value: DashboardRangePreset; label: string }[] = [
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
  { value: "thisQuarter", label: "本季度" },
  { value: "thisYear", label: "本年" },
  { value: "month", label: "指定月份" },
  { value: "custom", label: "自定义" },
];

const MAX_CUSTOM_DAYS = 366;

const TREND_UNIT_LABELS: Record<"day" | "week" | "month", string> = {
  day: "按日",
  week: "按周",
  month: "按月",
};

function fmtDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function currentMonthLabel(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// 自定义区间默认值：本月 1 日至今天
function defaultCustomRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: fmtDate(start), end: fmtDate(now) };
}

function parseDateLabel(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

function customRangeError(start: string, end: string): string | null {
  if (!start || !end) return "请选择完整的开始和结束日期";
  const s = parseDateLabel(start);
  const e = parseDateLabel(end);
  if (!s || !e) return "日期格式不正确";
  if (s.getTime() > e.getTime()) return "开始日期不能晚于结束日期";
  const days = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  if (days > MAX_CUSTOM_DAYS) return `自定义区间最长支持 ${MAX_CUSTOM_DAYS} 天`;
  return null;
}

function Section({
  title,
  icon: Icon,
  hint,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2.5 text-title">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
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

export function DashboardPage() {
  const [preset, setPreset] = useState<DashboardRangePreset>("thisMonth");
  const [month, setMonth] = useState(currentMonthLabel);
  const [custom, setCustom] = useState(defaultCustomRange);
  const [activeRange, setActiveRange] = useState<DashboardRangeInput>({ preset: "thisMonth" });
  const { data, loading, error, reload } = useBackend(
    () => getDashboardDataAction(activeRange),
    [activeRange]
  );

  const customError = preset === "custom" ? customRangeError(custom.start, custom.end) : null;

  const handlePresetChange = (value: DashboardRangePreset) => {
    setPreset(value);
    if (value === "month") {
      setActiveRange({ preset: "month", month });
    } else if (value === "custom") {
      if (customRangeError(custom.start, custom.end)) {
        const next = defaultCustomRange();
        setCustom(next);
        setActiveRange({ preset: "custom", start: next.start, end: next.end });
      } else {
        setActiveRange({ preset: "custom", start: custom.start, end: custom.end });
      }
    } else {
      setActiveRange({ preset: value });
    }
  };

  const updateMonth = (value: string) => {
    setMonth(value);
    if (value) setActiveRange({ preset: "month", month: value });
  };

  const updateCustom = (next: { start: string; end: string }) => {
    setCustom(next);
    if (!customRangeError(next.start, next.end)) {
      setActiveRange({ preset: "custom", start: next.start, end: next.end });
    }
  };

  return (
    <div className="space-y-6">
      {/* 页头：统计周期选择（自然月/季/年 + 指定月份 + 自定义区间） */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-title font-semibold">经营看板</h1>
          <Tabs
            value={preset}
            onValueChange={(v) => handlePresetChange(v as DashboardRangePreset)}
          >
            <TabsList>
              {RANGE_OPTIONS.map((o) => (
                <TabsTrigger key={o.value} value={o.value}>
                  {o.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        {/* 固定高度信息行：周期说明与日期控件同行，切换周期不改变页头高度，避免页面跳动 */}
        <div className="flex min-h-8 items-center justify-between gap-3">
          <p
            className={cn(
              "min-w-0 truncate text-caption",
              customError ? "text-destructive" : "text-muted-foreground"
            )}
            title={customError ?? undefined}
          >
            {customError ??
              (data
                ? `统计周期：${data.range.periodLabel}（${data.range.startLabel} ~ ${data.range.endLabel}，共 ${data.range.days} 天）${
                    loading ? " · 更新中…" : ""
                  }`
                : "加载中…")}
          </p>
          {preset === "month" && (
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-caption text-muted-foreground">查看月份</span>
              <DateField
                type="month"
                size="sm"
                value={month}
                onChange={updateMonth}
                aria-label="选择月份"
                className="w-[150px]"
              />
            </div>
          )}
          {preset === "custom" && (
            <div className="flex shrink-0 items-center gap-2">
              <DateField
                type="date"
                size="sm"
                value={custom.start}
                onChange={(v) => updateCustom({ ...custom, start: v })}
                aria-label="开始日期"
                className="w-[150px]"
              />
              <span className="text-caption text-muted-foreground">至</span>
              <DateField
                type="date"
                size="sm"
                value={custom.end}
                onChange={(v) => updateCustom({ ...custom, end: v })}
                aria-label="结束日期"
                className="w-[150px]"
              />
            </div>
          )}
        </div>
      </div>

      {error ? (
        <div className="flex flex-col items-center gap-2 py-24 text-body text-muted-foreground">
          <p>看板数据加载失败：{error}</p>
          <Button variant="outline" size="sm" onClick={reload}>
            <RotateCcw className="h-4 w-4" />
            重试
          </Button>
        </div>
      ) : !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className={cn("space-y-6 transition-opacity", loading && "opacity-60")}>
          {/* 顶部数字卡（今日实时） */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              label="今日营收"
              value={data.overview.todayRevenue.toLocaleString("zh-CN")}
              unit="元"
            />
            <StatCard
              label="今日客流"
              value={String(data.overview.todayOrders)}
              unit="单"
              tone="success"
            />
            <StatCard
              label="寄养占用率"
              value={`${data.overview.boardingOccupancy}%`}
              tone="warning"
            />
            <StatCard
              label="库存预警"
              value={String(data.overview.stockWarning)}
              unit="件"
              tone={data.overview.stockWarning > 0 ? "danger" : "default"}
              hint={
                data.overview.expiryWarning > 0
                  ? `临期/过期 ${data.overview.expiryWarning} 件`
                  : undefined
              }
            />
          </div>

          {/* 利润卡（随所选时间范围） */}
          <div className="rounded-[20px] border border-border/60 bg-card p-5 shadow-card">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" />
              <span className="text-title font-semibold">{data.range.label}利润</span>
              {data.profit.costEstimated && (
                <span className="text-caption text-warning">含估算成本*</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <ProfitMini label="实收" value={fmtProfit(data.profit.revenue)} />
              <ProfitMini label="商品成本" value={fmtProfit(data.profit.productCost)} />
              <ProfitMini label="费用" value={fmtProfit(data.profit.expense)} />
              <div>
                <div className="text-caption text-muted-foreground">利润</div>
                <div
                  className={`tabular mt-1 text-display font-semibold ${
                    data.profit.profit >= 0 ? "text-success" : "text-destructive"
                  }`}
                >
                  ¥{fmtProfit(data.profit.profit)}
                </div>
              </div>
              <ProfitMini label="客单价" value={fmtProfit(data.profit.avgOrderValue)} />
              <ProfitMini
                label="毛利率"
                value={`${(data.profit.grossMargin * 100).toFixed(1)}%`}
              />
            </div>
          </div>

          {/* 趋势 + 占比 */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <Section title={`${data.range.label}营收趋势`} icon={TrendingUp}>
                <LineChart data={data.revenueTrend} height={190} />
                <div className="mt-2 text-caption text-muted-foreground">
                  {data.range.label}合计{" "}
                  <span className="tabular font-medium text-foreground">
                    {data.revenueTrend
                      .reduce((s, d) => s + d.value, 0)
                      .toLocaleString("zh-CN")}
                  </span>{" "}
                  元 · {TREND_UNIT_LABELS[data.trendGranularity]}统计
                </div>
              </Section>
            </div>
            <Section title={`${data.range.label}收入构成`} icon={PackageCheck}>
              <DonutChart data={data.revenueMix} />
            </Section>
          </div>

          {/* 会员分析 + 排行 */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Section title="会员分析" icon={Users}>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-body text-muted-foreground">
                    新增会员（{data.range.label}）
                  </span>
                  <span className="tabular text-body font-semibold">
                    {data.newMembers}
                  </span>
                </div>
                <div className="space-y-2">
                  {data.memberLevels.map((lv) => (
                    <div key={lv.label} className="flex items-center gap-3">
                      <span className="w-16 text-body text-muted-foreground">{lv.label}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${
                              data.memberLevels.length
                                ? (lv.count /
                                    data.memberLevels.reduce((s, x) => s + x.count, 0)) *
                                  100
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                      <span className="tabular w-8 text-right text-body font-medium">
                        {lv.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </Section>

            <Section title="服务销量 Top5" icon={Trophy} hint={data.range.label}>
              <RankList
                items={data.serviceRanking.map((s) => ({
                  name: s.name,
                  value: `${s.quantity} 次`,
                }))}
              />
            </Section>

            <Section title="商品销量 Top5" icon={Star} hint={data.range.label}>
              <RankList
                items={data.productRanking.map((s) => ({
                  name: s.name,
                  value: `${s.quantity} 件`,
                }))}
              />
            </Section>
          </div>

          {/* 储值 Top + 套餐核销率 */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Section title="储值金额 Top10" icon={TrendingUp} hint="累计">
              <RankList
                items={data.topStored.map((m) => ({
                  name: `${m.name}${m.phone ? ` · ${m.phone.slice(-4)}` : ""}`,
                  value: `${m.total.toLocaleString("zh-CN")} 元`,
                }))}
              />
            </Section>

            <Section title="套餐核销率" icon={PackageCheck} hint="累计">
              <div className="space-y-3">
                {data.packageRates.length === 0 ? (
                  <p className="text-caption text-muted-foreground">暂无已售套餐</p>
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

          {/* 员工提成 */}
          {data.commission.length > 0 && (
            <Section title={`员工提成（${data.range.label}）`} icon={Coins}>
              <div className="space-y-2.5">
                {data.commission.map((c) => (
                  <div
                    key={c.staffId}
                    className="flex items-center justify-between rounded-xl border border-border/40 bg-card px-3 py-2"
                  >
                    <div>
                      <div className="text-body font-medium">{c.staffName}</div>
                      <div className="text-caption text-muted-foreground">
                        {c.serviceCount} 单服务 · 实收 ¥{c.revenue.toLocaleString("zh-CN")}
                      </div>
                    </div>
                    <div className="tabular text-body font-semibold text-primary">
                      ¥{c.commission.toLocaleString("zh-CN")}
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* P1-F：经营报告（随所选时间范围） */}
          <WeeklyReportCard data={data} range={activeRange} />

          {/* 滞销库存提醒 */}
          {data.stockWarnings.length > 0 && (
            <Section title="滞销库存提醒" icon={AlertTriangle}>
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
        </div>
      )}
    </div>
  );
}

function RankList({ items }: { items: { name: string; value: string }[] }) {
  if (items.length === 0) {
    return <p className="text-caption text-muted-foreground">暂无数据</p>;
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

// P1-C：利润卡片小项
function ProfitMini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="tabular mt-1 text-title font-semibold">¥{value}</div>
    </div>
  );
}

function fmtProfit(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
