"use client";

import { useEffect, useState } from "react";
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
import { getProfitReport } from "@/app/(app)/finance/actions";
import type { ProfitReport } from "@/app/(app)/finance/actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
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

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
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
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function DashboardPage() {
  const { data, loading, error, reload } = useBackend(getDashboardDataAction, []);
  // P1-C：近 30 天利润卡
  const [profit, setProfit] = useState<ProfitReport | null>(null);

  useEffect(() => {
    void getProfitReport(30).then(setProfit).catch(() => setProfit(null));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-40" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="flex flex-col items-center gap-2 py-24 text-body text-muted-foreground">
        <p>看板数据加载失败：{error}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          <RotateCcw className="h-4 w-4" />
          重试
        </Button>
      </div>
    );
  }

  const { overview } = data;

  return (
    <div className="space-y-6">
      {/* 顶部数字卡 */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="今日营收"
          value={overview.todayRevenue.toLocaleString("zh-CN")}
          unit="元"
        />
        <StatCard
          label="今日客流"
          value={String(overview.todayOrders)}
          unit="单"
          tone="success"
        />
        <StatCard
          label="寄养占用率"
          value={`${overview.boardingOccupancy}%`}
          tone="warning"
        />
        <StatCard
          label="库存预警"
          value={String(overview.stockWarning)}
          unit="件"
          tone={overview.stockWarning > 0 ? "danger" : "default"}
          hint={
            overview.expiryWarning > 0
              ? `临期/过期 ${overview.expiryWarning} 件`
              : undefined
          }
        />
      </div>

      {/* P1-C：利润卡（近 30 天） */}
      <div className="rounded-[20px] border border-border/60 bg-card p-5 shadow-card">
        <div className="mb-3 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-primary" />
          <span className="text-title font-semibold">近 30 天利润</span>
          {profit?.costEstimated && (
            <span className="text-caption text-warning">含估算成本*</span>
          )}
        </div>
        {profit === null ? (
          <Skeleton className="h-20 w-full" />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <ProfitMini label="实收" value={fmtProfit(profit.revenue)} />
            <ProfitMini label="商品成本" value={fmtProfit(profit.productCost)} />
            <ProfitMini label="费用" value={fmtProfit(profit.expense)} />
            <div>
              <div className="text-caption text-muted-foreground">利润</div>
              <div
                className={`tabular mt-1 text-display font-semibold ${
                  profit.profit >= 0 ? "text-success" : "text-destructive"
                }`}
              >
                ¥{fmtProfit(profit.profit)}
              </div>
            </div>
            <ProfitMini label="客单价" value={fmtProfit(profit.avgOrderValue)} />
            <ProfitMini
              label="毛利率"
              value={`${(profit.grossMargin * 100).toFixed(1)}%`}
            />
          </div>
        )}
      </div>

      {/* 趋势 + 占比 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Section title="近 7 日营收趋势" icon={TrendingUp}>
            <LineChart data={data.revenueTrend7} height={190} />
            <div className="mt-2 text-caption text-muted-foreground">
              近 7 日合计{" "}
              <span className="tabular font-medium text-foreground">
                {data.revenueTrend7
                  .reduce((s, d) => s + d.value, 0)
                  .toLocaleString("zh-CN")}
              </span>{" "}
              元
            </div>
          </Section>
        </div>
        <Section title="近 30 日收入构成" icon={PackageCheck}>
          <DonutChart data={data.revenueMix} />
        </Section>
      </div>

      {/* 会员分析 + 排行 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="会员分析" icon={Users}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-body text-muted-foreground">本月新增会员</span>
              <span className="tabular text-body font-semibold">
                {data.monthlyNewMembers}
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
                            ? (lv.count / data.memberLevels.reduce((s, x) => s + x.count, 0)) * 100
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

        <Section title="服务销量 Top5" icon={Trophy}>
          <RankList
            items={data.serviceRanking.map((s) => ({ name: s.name, value: `${s.quantity} 次` }))}
          />
        </Section>

        <Section title="商品销量 Top5" icon={Star}>
          <RankList
            items={data.productRanking.map((s) => ({ name: s.name, value: `${s.quantity} 件` }))}
          />
        </Section>
      </div>

      {/* 储值 Top + 套餐核销率 + 积分报表 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="储值金额 Top10" icon={TrendingUp}>
          <RankList
            items={data.topStored.map((m) => ({
              name: `${m.name}${m.phone ? ` · ${m.phone.slice(-4)}` : ""}`,
              value: `${m.total.toLocaleString("zh-CN")} 元`,
            }))}
          />
        </Section>

        <Section title="套餐核销率" icon={PackageCheck}>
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

        <Section title="积分兑换报表" icon={PackageCheck}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-body text-muted-foreground">兑换单数</span>
              <span className="tabular text-body font-semibold">
                {data.pointsReport.totalRedemptions}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-body text-muted-foreground">累计消耗积分</span>
              <span className="tabular text-body font-semibold">
                {data.pointsReport.totalPointsSpent.toLocaleString("zh-CN")}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-body text-muted-foreground">30 天内即将过期</span>
              <span className="tabular text-body font-semibold text-warning">
                {data.pointsReport.expiringSoon.toLocaleString("zh-CN")}
              </span>
            </div>
          </div>
        </Section>
      </div>

      {/* 员工提成 */}
      {data.commission.length > 0 && (
        <Section title="员工提成（近 30 日）" icon={Coins}>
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

      {/* P1-F：经营周报 */}
      <WeeklyReportCard />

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
