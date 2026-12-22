"use client";

import {
  AlertTriangle,
  Coins,
  PackageCheck,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { formatYuan } from "@/lib/format";
import { EmptyState } from "@/components/ui/empty-state";
import { Sparkline } from "./sparkline";
import type {
  CustomerHealth,
  OpsHealth,
  PackageBalance,
  StaffEfficiency,
  StorageHealth,
} from "@/lib/contract/dashboard";

// S5-0 储值健康度 / S5 客户健康 / S6 人效 / S7 运营健康。
//
// 设计依据（调研结论）：
// - **储值余额是存量指标**，与首屏的流量指标（营业额/客流）不能混排 ——
//   余额高说明"欠会员多少钱"，不是"赚了多少"。
// - 每个数字都必须带**参照**与**口径注记**；没有对照的数字等于没给。
// - 预警用**颜色 + 文字双冗余**，不靠颜色单独表意。

function PanelShell({
  icon,
  title,
  subtitle,
  right,
  children,
  className,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-[20px] border border-border/60 bg-card p-5 shadow-card",
        className
      )}
    >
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

/** 小指标块：标签 / 数值 / 说明 —— 同一块内三行基线对齐 */
function MiniMetric({
  label,
  value,
  note,
  tone = "default",
}: {
  label: string;
  value: string;
  note?: string;
  tone?: "default" | "ok" | "warn" | "dang";
}) {
  return (
    <div className="rounded-xl border border-border/40 bg-background/40 px-3 py-2.5">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div
        className={cn(
          "tabular mt-0.5 text-[17px] font-semibold tracking-tight",
          tone === "ok" && "text-success",
          tone === "warn" && "text-warning",
          tone === "dang" && "text-destructive"
        )}
      >
        {value}
      </div>
      {note && (
        <div className="mt-0.5 text-[10.5px] leading-tight text-muted-foreground">
          {note}
        </div>
      )}
    </div>
  );
}

/** 行式数值（左右对齐的明细行） */
function KVRow({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: "ok" | "warn" | "dang";
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <span className="text-body text-muted-foreground" title={hint}>
        {label}
      </span>
      <span
        className={cn(
          "tabular shrink-0 text-body font-semibold",
          tone === "ok" && "text-success",
          tone === "warn" && "text-warning",
          tone === "dang" && "text-destructive"
        )}
      >
        {value}
      </span>
    </div>
  );
}

// ====================================================================
// S5-0 储值健康度
// ====================================================================

/**
 * 储值健康度：会员储值总余额（头号卡）+ 剪刀差 + 在收未结负债。
 *
 * 三卡并置的用意 —— 这三个数必须放在一起才能读懂：
 * 余额是**存量**（欠会员多少），剪刀差是**流量方向**（在收还是在吃），
 * 未结负债是**总敞口**（储值 + 押金）。
 */
export function StorageHealthPanel({
  health,
  rangeLabel,
}: {
  health: StorageHealth;
  rangeLabel: string;
}) {
  const scissorsTone =
    health.scissors > 0 ? "ok" : health.scissors < 0 ? "warn" : "default";
  const coverageTone =
    health.coverageMonths === null
      ? "default"
      : health.coverageMonths > 3
        ? "warn"
        : "ok";
  const giftTone =
    health.giftRatio > 0.2 ? "warn" : health.giftRatio > 0 ? "default" : "default";
  const series = health.balanceSeries.map((p) => p.balance);
  const deltaTone =
    health.balanceDeltaPct === null
      ? "default"
      : health.balanceDeltaPct > 0
        ? "warn"
        : health.balanceDeltaPct < 0
          ? "ok"
          : "default";

  // 边界态：完全没有储值业务（新店 / 还没开充值）——
  // 此时三张卡全是 0，展示「0 元」会让人以为是亏了，其实是"还没发生过"。
  const noStorageBusiness =
    health.balance === 0 &&
    health.unpaidLiability === 0 &&
    health.recharge === 0 &&
    health.consume === 0;

  if (noStorageBusiness) {
    return (
      <PanelShell
        icon={<Wallet className="h-4 w-4" />}
        title="储值健康度"
        subtitle="会员储值总余额 · 剪刀差 · 在收未结负债"
        className="lg:col-span-3"
      >
        <EmptyState
          title="还没有储值业务"
          hint="会员一次都没充值、卡内余额与押金都是 0，所以这一区暂时是空的。等开卡充值后，这里会显示余额走势、剪刀差与未结负债。"
          icon={<Wallet className="h-5 w-5" />}
        />
      </PanelShell>
    );
  }

  return (
    <PanelShell
      icon={<Wallet className="h-4 w-4" />}
      title="储值健康度"
      subtitle="会员储值总余额 · 剪刀差 · 在收未结负债"
      className="lg:col-span-3"
    >
      <div className="grid gap-3 md:grid-cols-3">
        {/* 头号卡：会员储值总余额 */}
        <div className="rounded-2xl border border-primary/25 bg-primary-soft/40 px-4 py-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-caption font-medium text-primary-ink">
              会员储值总余额
            </span>
            <span
              className={cn(
                "tabular text-caption font-semibold",
                deltaTone === "warn" && "text-warning",
                deltaTone === "ok" && "text-success"
              )}
            >
              {health.balanceDeltaPct === null
                ? "—"
                : `${health.balanceDeltaPct >= 0 ? "▲" : "▼"} ${(
                    Math.abs(health.balanceDeltaPct) * 100
                  ).toFixed(1)}%`}
            </span>
          </div>
          <div className="tabular mt-1 text-[30px] font-semibold leading-none tracking-tight">
            ¥{formatYuan(health.balance)}
          </div>
          <div className="mt-1.5 flex items-center gap-3 text-[10.5px] text-muted-foreground">
            <span>
              本金 <b className="tabular text-foreground">¥{formatYuan(health.principalBalance)}</b>
            </span>
            <span>
              赠送金{" "}
              <b
                className={cn(
                  "tabular",
                  giftTone === "warn" ? "text-warning" : "text-foreground"
                )}
              >
                ¥{formatYuan(health.giftBalance)}
              </b>
              <span className="ml-1">({(health.giftRatio * 100).toFixed(1)}%)</span>
            </span>
          </div>
          {series.length > 1 && (
            <div className="mt-2">
              {/* 标签只标首末两期 —— 6 个标签塞进 240px 会互相压字 */}
              <Sparkline
                values={series}
                width={240}
                height={34}
                color="var(--chart-3)"
                labels={[
                  health.balanceSeries[0].label,
                  "",
                  "",
                  "",
                  "",
                  health.balanceSeries[health.balanceSeries.length - 1].label,
                ]}
              />
            </div>
          )}
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground">
            余额高不是坏事（钱已到手、服务待兑现），但要盯住核销节奏。
            {health.balanceDeltaPct !== null && health.balanceDeltaPct > 0
              ? "余额在涨 —— 卖卡多、兑现慢。"
              : health.balanceDeltaPct !== null && health.balanceDeltaPct < 0
                ? "余额在跌 —— 正在吃往期预收。"
                : ""}
          </p>
        </div>

        {/* 剪刀差 */}
        <div className="rounded-2xl border border-border/60 bg-background/40 px-4 py-3.5">
          <div className="text-caption font-medium text-muted-foreground">
            储值剪刀差
          </div>
          <div
            className={cn(
              "tabular mt-1 text-[26px] font-semibold leading-none tracking-tight",
              scissorsTone === "ok" && "text-success",
              scissorsTone === "warn" && "text-warning"
            )}
          >
            {health.scissors >= 0 ? "+" : "−"}¥{formatYuan(Math.abs(health.scissors))}
          </div>
          <div className="mt-1.5 space-y-0.5">
            <KVRow label="储值预收" value={`¥${formatYuan(health.recharge)}`} />
            <KVRow
              label="其中赠送金"
              value={`¥${formatYuan(health.rechargeGift)}`}
              hint="赠送金不是现金流入，是负债的一部分"
            />
            <KVRow label="储值消耗" value={`−¥${formatYuan(health.consume)}`} />
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground">
            {health.scissors < 0
              ? "消耗大于预收，正在吃往期存的储值 —— 营业额好看，但账户没进新的钱。"
              : "预收大于消耗，收的是未来的钱 —— 注意别让储值成为流水。"}
          </p>
        </div>

        {/* 在收未结负债 */}
        <div className="rounded-2xl border border-border/60 bg-background/40 px-4 py-3.5">
          <div className="text-caption font-medium text-muted-foreground">
            在收未结负债
          </div>
          <div className="tabular mt-1 text-[26px] font-semibold leading-none tracking-tight">
            ¥{formatYuan(health.unpaidLiability)}
          </div>
          <div className="mt-1.5 space-y-0.5">
            <KVRow label="会员储值余额" value={`¥${formatYuan(health.balance)}`} />
            <KVRow label="在住寄养押金" value={`¥${formatYuan(health.depositInHouse)}`} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                coverageTone === "warn"
                  ? "bg-warning/15 text-warning"
                  : "bg-muted text-muted-foreground"
              )}
            >
              ≈ {health.coverageMonths === null ? "—" : health.coverageMonths.toFixed(1)} 个月固定支出
            </span>
            <span className="text-[10.5px] text-muted-foreground">
              消耗率{" "}
              {health.consumeRate === null
                ? "—"
                : `${(health.consumeRate * 100).toFixed(1)}%`}
            </span>
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground">
            {rangeLabel}欠会员的钱。超过 3 个月固定支出说明预收过多、服务兑现压力大。
          </p>
        </div>
      </div>
    </PanelShell>
  );
}

// ====================================================================
// S5 客户健康
// ====================================================================

/** S5 客户健康：复购率 / 老客占比 / 次卡余量 / 会员贡献榜 */
export function CustomerHealthPanel({
  customer,
  packages,
  rangeLabel,
}: {
  customer: CustomerHealth;
  packages: PackageBalance;
  rangeLabel: string;
}) {
  const repeatPct =
    customer.repeatRate === null ? null : (customer.repeatRate * 100).toFixed(1);
  /**
   * ⚠️ 没有会员成交时，所有比率都是 0 —— 但那是「没有样本」不是「客户在流失」。
   * 之前这里给 0% 标了红色（dang），看着像在报警，其实无从判断。
   * 有成交才按健康带给色，没成交就保持中性。
   */
  const hasSample = customer.customerCount > 0;
  const repeatTone =
    customer.repeatRate === null || !hasSample
      ? "default"
      : customer.repeatRate >= 0.4
        ? "ok"
        : customer.repeatRate >= 0.2
          ? "warn"
          : "dang";

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <PanelShell
        icon={<Users className="h-4 w-4" />}
        title="客户健康"
        subtitle={`${rangeLabel}复购率 · 老客占比 · 新客`}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <MiniMetric
            label="复购率"
            value={
              !hasSample ? "—" : repeatPct === null ? "—" : `${repeatPct}%`
            }
            note={
              hasSample
                ? `回溯 ${customer.repeatWindowDays} 天内成交过的老客占比`
                : "本期没有会员成交，暂无复购样本"
            }
            tone={repeatTone}
          />
          <MiniMetric
            label="老客占比"
            value={
              !hasSample || customer.returningRate === null
                ? "—"
                : `${(customer.returningRate * 100).toFixed(1)}%`
            }
            note={`老客 ${customer.returningCount} 人 · 新客 ${customer.newCustomerCount} 人`}
          />
          <MiniMetric
            label="本期成交会员"
            value={`${customer.customerCount} 人`}
            note="有实付订单的会员（不含散客）"
          />
          <MiniMetric
            label="次卡余量"
            value={`${packages.remainingTimes} 次`}
            note={`已售 ${packages.soldCount} 张 · 核销率 ${
              packages.redeemRate === null
                ? "—"
                : `${(packages.redeemRate * 100).toFixed(0)}%`
            }`}
            tone={packages.remainingValue > 0 ? "warn" : "default"}
          />
        </div>

        {hasSample ? (
          <div className="mt-4 border-t border-border/60 pt-3.5">
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              <b className="font-medium text-foreground">复购 ≠ 老客</b>：
              老客是「历史上买过」，复购是「最近还在买」。
              一个会员三个月前买过一次、今天又来 —— 是老客，但不是复购。
              复购率持续偏低，说明客户在流失。
            </p>
          </div>
        ) : (
          /* 没有样本时讲「复购率持续偏低说明流失」是空谈 —— 先说清现在缺什么 */
          <div className="mt-4 border-t border-border/60 pt-3.5">
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              本期还没有会员成交，复购率与老客占比暂时无法计算。
              在收银台把订单绑定到会员，这里就会给出客户留存情况。
            </p>
          </div>
        )}

        {packages.remainingValue > 0 && (
          <div className="mt-3 rounded-xl border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed">
            <span className="mr-1.5">⚑</span>
            次卡还欠着 <b className="tabular">¥{formatYuan(packages.remainingValue)}</b>
            的服务（{packages.remainingTimes} 次，按售价折算）。已收钱、服务待兑现。
          </div>
        )}
      </PanelShell>

      <PanelShell
        icon={<TrendingUp className="h-4 w-4" />}
        title="会员贡献 Top"
        subtitle={`${rangeLabel}按净实收排序`}
      >
        {customer.topContributors.length === 0 ? (
          <EmptyState
            compact
            title="本期没有会员成交"
            hint="这一区的贡献榜只统计会员订单 —— 本区间全是散客单，所以排不出名次。"
          />
        ) : (
          <ol className="space-y-2">
            {customer.topContributors.slice(0, 8).map((m, i) => (
              <li key={m.memberId} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="tabular shrink-0 text-caption text-muted-foreground">
                    {i + 1}.
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-body">{m.name}</span>
                    <span className="block text-[10.5px] text-muted-foreground">
                      {m.phone ? `${m.phone.slice(-4)} · ` : ""}
                      {m.orderCount} 单
                    </span>
                  </span>
                </span>
                <span className="tabular shrink-0 text-body font-semibold">
                  ¥{formatYuan(m.revenue)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </PanelShell>
    </div>
  );
}

// ====================================================================
// S6 人效
// ====================================================================

/** S6 人效：人均产值 / 提成占比 */
export function StaffEfficiencyPanel({
  efficiency,
  rangeLabel,
}: {
  efficiency: StaffEfficiency;
  rangeLabel: string;
}) {
  const commissionPct =
    efficiency.commissionRatio === null
      ? null
      : (efficiency.commissionRatio * 100).toFixed(1);

  /**
   * 提成占服务实收的健康带。
   *
   * ⚠️ 阈值之前定在 20% —— 宠物店服务提成行业常见区间是 15%~25%，
   * 20% 一刀切会把**正常水平**标成警告，老板看着天天报警就麻木了。
   * 现在 > 30% 才提示偏高。
   */
  const commissionTone =
    efficiency.commissionRatio === null
      ? "default"
      : efficiency.commissionRatio > 0.3
        ? "warn"
        : "ok";

  return (
    <PanelShell
      icon={<Coins className="h-4 w-4" />}
      title="人效"
      subtitle={`${rangeLabel}人均产值 · 人力成本占比`}
    >
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <MiniMetric
          label="人均营业额"
          value={
            efficiency.revenuePerStaff === null
              ? "—"
              : `¥${formatYuan(efficiency.revenuePerStaff)}`
          }
          note={`${efficiency.staffCount} 名有成交员工`}
        />
        <MiniMetric
          label="人均订单"
          value={
            efficiency.ordersPerStaff === null
              ? "—"
              : efficiency.ordersPerStaff.toFixed(1)
          }
          note="有效订单 ÷ 有成交员工"
        />
        <MiniMetric
          label="人均服务单"
          value={
            efficiency.serviceOrdersPerStaff === null
              ? "—"
              : efficiency.serviceOrdersPerStaff.toFixed(1)
          }
          note="含服务条目的订单 ÷ 有成交员工"
        />
        <MiniMetric
          label="提成占服务实收"
          value={commissionPct === null ? "—" : `${commissionPct}%`}
          note="人力成本占服务收入的比例"
          tone={commissionTone}
        />
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
        只统计<b className="font-medium text-foreground">有成交</b>的员工 ——
        在岗但没开单的拉低了平均值，那是排班问题不是人效问题。
        {efficiency.staffCount === 0 && (
          <>
            {" "}
            当前没有任何员工开单，所以人均值显示「—」而不是 0。
          </>
        )}
        {commissionPct !== null && (
          <>
            {" "}
            提成占服务实收的行业常见区间是 15%~25%，超过 30% 才需要复核提成规则。
          </>
        )}
      </p>
    </PanelShell>
  );
}

// ====================================================================
// S7 运营健康
// ====================================================================

/** S7 运营健康：库存占压 + 滞销商品 */
export function OpsHealthPanel({
  ops,
  rangeLabel,
}: {
  ops: OpsHealth;
  rangeLabel: string;
}) {
  return (
    <PanelShell
      icon={<PackageCheck className="h-4 w-4" />}
      title="运营健康"
      subtitle={`${rangeLabel}库存占压 · 滞销商品`}
    >
      <div className="grid grid-cols-2 gap-2.5">
        <MiniMetric
          label="库存占压资金"
          value={`¥${formatYuan(ops.stockValue)}`}
          note={`${ops.stockSkuCount} 个 SKU 有库存（按进价算）`}
        />
        <MiniMetric
          label="滞销商品"
          value={`${ops.slowMovingCount} 个`}
          note={`有库存但${rangeLabel}一件没卖`}
          tone={ops.slowMovingCount > 0 ? "warn" : "ok"}
        />
      </div>

      {ops.slowMoving.length > 0 ? (
        <div className="mt-4 border-t border-border/60 pt-3.5">
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-body font-medium">滞销 Top</span>
            <span className="tabular text-caption text-muted-foreground">
              合计占压 ¥{formatYuan(ops.slowMovingValue)}
            </span>
          </div>
          <div className="space-y-2">
            {ops.slowMoving.slice(0, 6).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                  <span className="truncate text-body">{p.name}</span>
                  <span className="tabular shrink-0 text-[10.5px] text-muted-foreground">
                    余 {p.stock} 件
                  </span>
                </span>
                <span className="tabular shrink-0 text-body font-medium">
                  ¥{formatYuan(p.value)}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
            滞销 = 有库存但<b className="font-medium text-foreground">本期一件没卖</b>。
            这批货占着现金却不动，是最该先清的一笔。
          </p>
        </div>
      ) : ops.stockSkuCount === 0 ? (
        /* ⚠️ 区分两种「没有滞销」：
           - 压根没有商品库存 → 「还没建商品」，不是「卖得好」
           - 有库存但都卖动了 → 「本期没有滞销商品」
           之前两种都写「有库存的都卖动了」，会把空铺面说成经营良好。 */
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
          当前没有商品库存 —— 在库存管理里建档并入库后，这里会显示库存占压资金与滞销商品。
        </p>
      ) : (
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
          本期没有滞销商品 —— 有库存的都卖动了。
        </p>
      )}
    </PanelShell>
  );
}
