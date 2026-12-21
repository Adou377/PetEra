"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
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
import type { DashboardRangePreset } from "@/app/(app)/dashboard/actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { cn } from "@/lib/utils";
import { formatPeriodSummary } from "@/lib/date";
import { formatYuan } from "@/lib/format";
import { WeeklyReportCard } from "./weekly-report-card";

// 图表组件非首屏懒加载（拆出首屏主 chunk）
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

const TREND_UNIT_LABELS: Record<"day" | "week" | "month", string> = {
  day: "按日",
  week: "按周",
  month: "按月",
};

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
  const { data, loading, error, reload } = useBackend(
    () => getDashboardDataAction(activeRange),
    [activeRange]
  );

  return (
    <div className="space-y-6">
      {/* 页头：tabs + 日期控件（左）/ 统计周期（右）同一行，切换周期不跳动 */}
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
              <ProfitMini label="实收" value={formatYuan(data.profit.revenue)} />
              <ProfitMini label="商品成本" value={formatYuan(data.profit.productCost)} />
              <ProfitMini label="费用" value={formatYuan(data.profit.expense)} />
              <div>
                <div className="text-caption text-muted-foreground">利润</div>
                <div
                  className={`tabular mt-1 text-display font-semibold ${
                    data.profit.profit >= 0 ? "text-success" : "text-destructive"
                  }`}
                >
                  ¥{formatYuan(data.profit.profit)}
                </div>
              </div>
              <ProfitMini label="客单价" value={formatYuan(data.profit.avgOrderValue)} />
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

          {/* 员工提成：概览 + 跳转入口（明细见「员工提成」页） */}
          {data.commission.length > 0 && (
            <Section
              title={`员工提成（${data.range.label}）`}
              icon={Coins}
              hint={`合计 ¥${data.commissionTotal.toLocaleString("zh-CN")}（含未归属）`}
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
                        {c.serviceCount} 单服务 · 实收 ¥{c.revenue.toLocaleString("zh-CN")}
                      </div>
                    </div>
                    <div className="tabular text-body font-semibold text-primary-ink">
                      ¥{c.commission.toLocaleString("zh-CN")}
                    </div>
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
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

