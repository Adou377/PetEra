"use client";

import { TrendingUp, Wallet } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatYuan } from "@/lib/format";
import { HorizontalBars, MiniBars, WaterfallChart } from "./charts";
import type { DashboardFinance } from "@/lib/contract/dashboard";

// S3 收入结构 + S4 成本与利润。
//
// 设计依据（调研结论）：
// - 占比类图表用**横向条形**而不是饼图 —— 8 片以上的饼无法比较大小。
// - 每个数字都要有**对比基准**与**口径注记**；没有对照的数字等于没给。
// - 服务化率给**行业健康带**（<30% 增长停滞 / >45% 坪效高 1.6 倍），
//   让老板知道这个数是"好"还是"不好"，而不是"是多少"。

/** 收入四类的配色：语义固定，全看板一致 */
const MIX_COLORS: Record<string, string> = {
  服务: "var(--chart-1)",
  商品: "var(--chart-3)",
  寄养: "var(--chart-2)",
  套餐: "var(--chart-4)",
};

const EXPENSE_COLORS = [
  "var(--chart-1)",
  "var(--chart-3)",
  "var(--chart-5)",
  "var(--chart-4)",
  "var(--muted-foreground)",
];

function PanelShell({
  icon,
  title,
  subtitle,
  right,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[20px] border border-border/60 bg-card p-5 shadow-card">
      <div className="mb-4 flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
          {icon}
        </span>
        <div className="min-w-0">
          <div className="text-title font-semibold">{title}</div>
          <div className="text-caption text-muted-foreground">{subtitle}</div>
        </div>
        {right && <div className="ml-auto shrink-0">{right}</div>}
      </div>
      {children}
    </div>
  );
}

/** 服务化率健康带：30% 停滞线 / 45% 健康线 */
function ServiceRatioMeter({ ratio, hasNonService }: { ratio: number; hasNonService: boolean }) {
  const pct = Math.round(ratio * 1000) / 10;
  /**
   * ⚠️ 只做服务、没有商品/寄养/套餐时，服务化率必然是 100%。
   * 那是「业务结构单一」，不是「坪效健康」——
   * 标成绿色「健康」会让人以为结构很理想。所以只在存在非服务收入时才判健康带。
   */
  const level = !hasNonService ? "单一业务" : ratio >= 0.45 ? "健康" : ratio >= 0.3 ? "一般" : "偏低";
  const tone = !hasNonService ? "default" : ratio >= 0.45 ? "ok" : ratio >= 0.3 ? "warn" : "dang";
  const toneClass =
    tone === "ok"
      ? "bg-success/15 text-success"
      : tone === "warn"
        ? "bg-warning/15 text-warning"
        : tone === "dang"
          ? "bg-destructive/15 text-destructive"
          : "bg-muted text-muted-foreground";
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-body text-muted-foreground">服务化率</span>
        <span className="tabular text-title font-semibold">
          {pct.toFixed(1)}%
          <span className={cn("ml-2 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold", toneClass)}>
            {level}
          </span>
        </span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-muted">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${Math.min(100, pct)}%`,
            background:
              !hasNonService
                ? "var(--muted-foreground)"
                : ratio >= 0.45
                  ? "var(--success)"
                  : ratio >= 0.3
                    ? "var(--warning)"
                    : "var(--destructive)",
          }}
        />
        <span className="absolute inset-y-[-3px] left-[30%] w-px bg-foreground/50" />
        <span className="absolute inset-y-[-3px] left-[45%] w-px bg-foreground/50" />
      </div>
      <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
        <span>0%</span>
        <span>30% 停滞线</span>
        <span>45% 健康线</span>
        <span>100%</span>
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
        服务化率 =（服务 + 寄养 + 套餐）÷ 营业额。
        {!hasNonService ? (
          <>
            本期只有服务收入，所以服务化率是 100% ——
            这说明<b className="font-medium text-foreground">业务结构单一</b>，
            不是坪效健康。
          </>
        ) : (
          <>
            <b className="font-medium text-foreground">
              行业经验：低于 30% 增长基本停滞，高于 45% 坪效普遍高 1.6 倍。
            </b>
          </>
        )}
      </p>
    </div>
  );
}

/** S3 收入结构 */
export function RevenueStructurePanel({
  finance,
  rangeLabel,
}: {
  finance: DashboardFinance;
  rangeLabel: string;
}) {
  const mix = finance.mix.map((m) => ({
    label: m.label,
    value: m.value,
    color: MIX_COLORS[m.label] ?? "var(--chart-1)",
    note: finance.mix.length
      ? `${((m.value / (finance.mix.reduce((s, x) => s + x.value, 0) || 1)) * 100).toFixed(1)}%`
      : undefined,
  }));
  const maxUnit = Math.max(...finance.unitPrices.map((u) => u.avg), 1);

  return (
    <PanelShell
      icon={<TrendingUp className="h-4 w-4" />}
      title={`${rangeLabel}收入构成`}
      subtitle="按行级实付净额归因 · 四项之和恒等于营业额"
    >
      <HorizontalBars
        data={mix}
        formatValue={(v) => `¥${formatYuan(v)}`}
        emptyTitle="本期没有成交"
        emptyHint="收入构成按行级实付净额归因 —— 本区间还没有已支付的订单，所以拆不出服务 / 商品 / 寄养的占比。"
      />

      <div className="mt-5 border-t border-border/60 pt-4">
        <ServiceRatioMeter
          ratio={finance.serviceRatio}
          hasNonService={finance.mix.some((m) => m.label !== "服务" && m.value > 0)}
        />
      </div>

      {finance.unitPrices.length > 0 && (
        <div className="mt-5 border-t border-border/60 pt-4">
          <div className="mb-2.5 text-body font-medium">分项均价</div>
          <p className="mb-3 text-[11.5px] leading-relaxed text-muted-foreground">
            客单价必须
            <b className="font-medium text-foreground">分项目</b>
            看 —— 洗护 / 用品 / 寄养混在一起看不出问题。
          </p>
          <div className="space-y-2.5">
            {finance.unitPrices.map((u) => (
              <div key={u.key} className="flex items-center gap-3">
                <span className="w-16 shrink-0 truncate text-body text-muted-foreground">
                  {u.name}
                </span>
                <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-chart-1 transition-[width] duration-500"
                    style={{ width: `${((u.avg / maxUnit) * 100).toFixed(1)}%` }}
                  />
                </span>
                <span className="tabular w-[104px] shrink-0 text-right text-body">
                  <b className="font-medium">¥{formatYuan(u.avg)}</b>
                  <span className="ml-1.5 text-caption text-muted-foreground">
                    {u.quantity} {u.unit}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </PanelShell>
  );
}

/** S4 成本与利润 */
export function ProfitBreakdownPanel({
  finance,
  revenue,
}: {
  finance: DashboardFinance;
  revenue: number;
}) {
  const expenseTotal = finance.expenseTotal;
  const expenseBars = finance.expenseByCategory.map((c, i) => ({
    label: c.category,
    value: c.amount,
    color: EXPENSE_COLORS[i % EXPENSE_COLORS.length],
    note: `${(c.ratio * 100).toFixed(1)}%`,
  }));
  const stacked = finance.expenseByCategory.map((c, i) => ({
    ...c,
    color: EXPENSE_COLORS[i % EXPENSE_COLORS.length],
  }));

  return (
    <PanelShell
      icon={<Wallet className="h-4 w-4" />}
      title="成本与利润"
      subtitle="利润瀑布 · 费用结构 · 保本线"
    >
      <WaterfallChart
        data={finance.waterfall}
        formatValue={(v) => `¥${formatYuan(v)}`}
        formatNote={(v) => `${((v / (revenue || 1)) * 100).toFixed(1)}%`}
        emptyTitle="本期没有可拆解的经营数据"
        emptyHint="利润瀑布需要至少一条已支付订单 —— 本区间还没有，所以拆不出成本与费用的去向。"
      />

      <div className="mt-5 border-t border-border/60 pt-4">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-body font-medium">费用结构</span>
          <span className="tabular text-caption text-muted-foreground">
            计入利润 ¥{formatYuan(expenseTotal)} · 费用率{" "}
            {revenue > 0 ? `${((expenseTotal / revenue) * 100).toFixed(1)}%` : "—"}
            {finance.expenseGrossTotal > expenseTotal && (
              <> · 含采购共 ¥{formatYuan(finance.expenseGrossTotal)}</>
            )}
          </span>
        </div>

        {/* 堆叠条：一眼看费用分布 */}
        {expenseTotal > 0 && (
          <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-muted">
            {stacked.map((c) => (
              <span
                key={c.category}
                style={{
                  width: `${((c.amount / expenseTotal) * 100).toFixed(2)}%`,
                  background: c.color,
                }}
              />
            ))}
          </div>
        )}

        <div className="space-y-2">
          {expenseBars.map((c) => {
            const row = finance.expenseByCategory.find((x) => x.category === c.label);
            return (
              <div key={c.label} className="flex items-center gap-3">
                <span className="w-16 shrink-0 truncate text-body text-muted-foreground">
                  {c.label}
                </span>
                <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full transition-[width] duration-500"
                    style={{
                      width: `${expenseTotal > 0 ? ((c.value / Math.max(...expenseBars.map((x) => x.value), 1)) * 100).toFixed(1) : 0}%`,
                      background: c.color,
                    }}
                  />
                </span>
                <span className="tabular w-[86px] shrink-0 text-right text-body">
                  <b className="font-medium">¥{formatYuan(c.value)}</b>
                </span>
                <span
                  className="tabular w-[52px] shrink-0 text-right text-caption text-muted-foreground"
                  title="该类别占营业额的比例"
                >
                  {c.note}
                </span>
                {row?.fixed && (
                  <span
                    className="w-11 shrink-0 whitespace-nowrap rounded-full bg-muted px-1 py-0.5 text-center text-[10px] text-muted-foreground"
                    title="固定费用：保本线按刚性支出计算"
                  >
                    固定
                  </span>
                )}
                {row && !row.countsInProfit && (
                  <span
                    className="w-11 shrink-0 whitespace-nowrap rounded-full bg-warning/15 px-1 py-0.5 text-center text-[10px] text-warning"
                    title="采购走库存入库，不计入利润（避免与商品成本重复扣减）"
                  >
                    不计利
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 费用率趋势 */}
      {finance.expenseRateTrend.length > 1 && (
        <div className="mt-5 border-t border-border/60 pt-4">
          <div className="mb-2 text-body font-medium">费用率趋势</div>
          <MiniBars
            data={finance.expenseRateTrend}
            formatValue={(v) => `${(v * 100).toFixed(1)}%`}
          />
        </div>
      )}

      {/* 保本线 */}
      {finance.breakEvenRevenue !== null && finance.safetyRatio !== null && (
        <div
          className={cn(
            "mt-5 rounded-xl px-3.5 py-3 text-[12.5px] leading-relaxed",
            finance.safetyRatio >= 1
              ? "bg-success/10 text-foreground border border-success/25"
              : "bg-destructive/10 text-foreground border border-destructive/25"
          )}
        >
          <span className="mr-1.5">{finance.safetyRatio >= 1 ? "✔" : "⚑"}</span>
          保本线 <b className="tabular">¥{formatYuan(finance.breakEvenRevenue)}</b>
          （固定支出 ¥{formatYuan(finance.fixedCost)} ÷ 毛利率）。
          当前营业额 ¥{formatYuan(revenue)}，安全垫{" "}
          <b className="tabular">{finance.safetyRatio.toFixed(2)}×</b>
          {finance.safetyRatio < 1
            ? " —— 本月流水还盖不住固定支出。"
            : finance.safetyRatio < 1.5
              ? " —— 缓冲偏薄，任一项业务下滑 20% 就会转亏。"
              : " —— 缓冲尚可。"}
        </div>
      )}
    </PanelShell>
  );
}
