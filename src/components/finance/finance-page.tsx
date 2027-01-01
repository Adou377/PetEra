"use client";

// 支出管理页 —— 写侧：录入支出、维护台账、导出。
//
// ⚠️ **职责边界（2026-12-22 整改）**：
// 本页**不再展示利润报表**（营业额 / 商品成本 / 利润 / 毛利率 / 客单价）。
// 那些是「读」侧内容，已整体上移到**经营看板** —— 两边同时放会导致
// 「看板显示本月赚 27,850，支出管理页显示另一个数」这种对不上的情况。
//
// 本页只负责：
// 1. 录入支出（写）
// 2. 支出台账（查：分类汇总 + 明细流水 + 删除）
// 3. 导出（支出流水 / 利润表）
//
// 周期口径与经营看板**完全一致**（同一个 resolveRange），保证同区间可对账。

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Plus, Trash2, Download, FileSpreadsheet, Wallet, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DatePicker } from "@/components/ui/date-picker";
import { SelectField } from "@/components/ui/select-field";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
  ListPageHeader,
  ListPageShell,
  ListPageToolbar,
} from "@/components/layout/list-page";
import { toast } from "sonner";
import { dateKey, formatPeriodSummary } from "@/lib/date";
import { formatYuan } from "@/lib/format";
import {
  listExpenses,
  addExpense,
  deleteExpense,
  exportExpenses,
  getProfitReport,
  getProfitDaily,
} from "@/app/(app)/finance/actions";
import type {
  ExpenseView,
  FinanceRange,
  FinanceRangePreset,
} from "@/app/(app)/finance/actions";
import { downloadCsv, expensesToCsv, nowStamp, profitReportToCsv } from "@/lib/export-csv";
import { EmptyState } from "@/components/ui/empty-state";

const EXPENSE_CATEGORIES = ["房租", "水电", "工资", "采购", "其他"];

/** 固定费用类别（与看板内核的 FIXED_EXPENSE_CATEGORIES 一致） */
const FIXED_CATEGORIES = ["房租", "工资", "水电"];

/** 不计入利润的类别（采购走库存入库，避免与商品成本重复扣减） */
const NON_PROFIT_CATEGORIES = ["采购"];

// 时间范围预设：与经营看板同一套自然周期语义
const RANGE_OPTIONS: { value: FinanceRangePreset; label: string }[] = [
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
  { value: "thisQuarter", label: "本季度" },
  { value: "thisYear", label: "本年" },
  { value: "month", label: "指定月份" },
  { value: "custom", label: "自定义" },
];

/** 单笔金额上限（元）—— 防止手滑多打一个 0 */
const MAX_AMOUNT = 1_000_000;

export function FinancePage() {
  const {
    preset,
    month,
    custom,
    customError,
    range: activeRange,
    handlePresetChange,
    updateMonth,
    updateCustom,
  } = useDateRange<FinanceRangePreset>({ initialPreset: "thisMonth" });

  const [expenses, setExpenses] = useState<ExpenseView[]>([]);
  const [summary, setSummary] = useState<{
    range: FinanceRange;
    total: number;
    count: number;
    byCategory: { category: string; amount: number; count: number }[];
    profitCountingTotal: number;
    fixedTotal: number;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseView | null>(null);
  const [expensePage, setExpensePage] = useState(1);
  const [expensePageSize, setExpensePageSize] = usePageSize();
  const [, startTransition] = useTransition();
  const [exporting, setExporting] = useState(false);

  // 费用表单
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [remark, setRemark] = useState("");

  const loadExpenses = useCallback(() => {
    startTransition(async () => {
      try {
        const r = await listExpenses({
          range: activeRange,
          skip: (expensePage - 1) * expensePageSize,
          take: expensePageSize,
        });
        setExpenses(r.expenses);
        setSummary({
          range: r.range,
          total: r.total,
          count: r.count,
          byCategory: r.byCategory,
          profitCountingTotal: r.profitCountingTotal,
          fixedTotal: r.fixedTotal,
        });
      } catch (e) {
        toast.error((e as Error).message || "费用列表加载失败");
      }
    });
  }, [activeRange, expensePage, expensePageSize]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(amount);
    if (!(amt > 0)) {
      toast.error("请输入正确的费用金额");
      return;
    }
    if (amt > MAX_AMOUNT) {
      toast.error(`单笔金额不能超过 ${MAX_AMOUNT.toLocaleString("zh-CN")} 元`);
      return;
    }
    // 未来日期多半是录错了 —— 提前拦住，避免费用落到错误的周期
    if (occurredAt) {
      const d = new Date(occurredAt);
      if (Number.isNaN(d.getTime())) {
        toast.error("发生日期格式不正确");
        return;
      }
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (d.getTime() > today.getTime()) {
        toast.error("发生日期不能晚于今天");
        return;
      }
    }
    const r = await addExpense({
      category,
      amount: Math.round(amt * 100) / 100,
      ...(occurredAt ? { occurredAt } : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
    });
    if (r.error) {
      toast.error(r.error);
      return;
    }
    toast.success("费用已记录");
    setAmount("");
    setRemark("");
    setOccurredAt("");
    void loadExpenses();
  };

  const removeExpense = async (id: string) => {
    const r = await deleteExpense(id);
    if (r.error) {
      toast.error(r.error);
      return;
    }
    void loadExpenses();
  };

  // 删除费用记录：二次确认通过后执行
  const confirmRemoveExpense = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    await removeExpense(target.id);
  };

  /** 导出支出流水（全部记录，不只是当前页） */
  const handleExportExpenses = async () => {
    setExporting(true);
    try {
      const rows = await exportExpenses(activeRange);
      downloadCsv(
        `支出流水_${nowStamp()}.csv`,
        expensesToCsv(
          rows.map((r) => ({
            occurredAt: r.occurredAt,
            category: r.category,
            amount: r.amount,
            remark: r.remark,
            staffName: r.staffName,
            countsInProfit: r.countsInProfit,
          }))
        )
      );
      toast.success(`已导出 ${rows.length} 条支出记录`, { id: "export-expenses" });
    } catch {
      toast.error("导出失败", { id: "export-expenses" });
    } finally {
      setExporting(false);
    }
  };

  /** 导出利润表（数据源与经营看板完全同源） */
  const handleExportProfit = async () => {
    setExporting(true);
    try {
      const [report, trend] = await Promise.all([
        getProfitReport(activeRange),
        getProfitDaily(activeRange),
      ]);
      const revenue = report.revenue;
      const rows = [
        { label: "营业额", amount: report.revenue, ratio: revenue > 0 ? 1 : null },
        {
          label: "商品成本",
          amount: report.productCost,
          ratio: revenue > 0 ? report.productCost / revenue : null,
        },
        {
          label: "毛利",
          amount: report.revenue - report.productCost,
          ratio: revenue > 0 ? (report.revenue - report.productCost) / revenue : null,
        },
        {
          label: "期间费用（已排除采购类）",
          amount: report.expense,
          ratio: revenue > 0 ? report.expense / revenue : null,
        },
        {
          label: "净利",
          amount: report.profit,
          ratio: revenue > 0 ? report.profit / revenue : null,
        },
        { label: "有效订单数", amount: report.orderCount, ratio: null },
        {
          label: "客单价",
          amount: report.avgOrderValue,
          ratio: null,
          note: "营业额 ÷ 有效订单数",
        },
        {
          label: "服务单均实收",
          amount: report.serviceAvgValue,
          ratio: null,
          note: "营业额 ÷ 含服务条目的订单数",
        },
      ];
      // 附周期趋势明细
      const trendRows = trend.points.map((p) => ({
        label: `趋势 ${p.label}`,
        amount: p.profit,
        ratio: p.revenue > 0 ? p.profit / p.revenue : null,
        note: `营业额 ${p.revenue.toFixed(2)} · 成本 ${p.productCost.toFixed(2)} · 费用 ${p.expense.toFixed(2)}`,
      }));
      downloadCsv(
        `利润表_${nowStamp()}.csv`,
        profitReportToCsv([...rows, ...trendRows])
      );
      toast.success("已导出利润表", { id: "export-profit" });
    } catch {
      toast.error("导出失败", { id: "export-profit" });
    } finally {
      setExporting(false);
    }
  };

  const maxCategoryAmount = useMemo(
    () => Math.max(...(summary?.byCategory.map((c) => c.amount) ?? [0]), 1),
    [summary]
  );

  return (
    <ListPageShell>
      <ListPageHeader>
        <ListPageToolbar>
          <DateRangePicker
            presets={RANGE_OPTIONS}
            preset={preset}
            onPresetChange={handlePresetChange}
            month={month}
            onMonthChange={updateMonth}
            custom={custom}
            onCustomChange={updateCustom}
            error={customError}
            summary={summary ? formatPeriodSummary(summary.range) : "加载中…"}
            className="gap-x-2 gap-y-2"
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="md" disabled={exporting} onClick={() => void handleExportExpenses()}>
              <Download className="h-4 w-4" />
              导出支出流水
            </Button>
            <Button variant="outline" size="md" disabled={exporting} onClick={() => void handleExportProfit()}>
              <FileSpreadsheet className="h-4 w-4" />
              导出利润表
            </Button>
          </div>
        </ListPageToolbar>
      </ListPageHeader>

      {/* 职责边界提示：经营结果去经营看板看 */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border/50 bg-muted/30 px-3.5 py-2.5 text-caption text-muted-foreground">
        <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          本页只管<strong className="font-medium text-foreground">支出</strong>的录入与台账。
          营业额、利润、毛利率这些经营结果在
          <strong className="font-medium text-foreground">经营看板</strong>看（口径同源，导出可直接对账）。
        </span>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 overflow-auto lg:grid-cols-2 lg:grid-rows-1 lg:overflow-hidden">
        {/* 左栏：录入 + 分类汇总 */}
        <div className="flex min-h-0 min-w-0 flex-col gap-4 lg:overflow-auto lg:pr-1">
          {/* 录入支出 */}
          <div className="shrink-0 rounded-[20px] bg-card p-5 shadow-card">
            <div className="mb-4 text-title font-semibold">录入支出</div>
            <form onSubmit={submitExpense} className="space-y-3">
              <div>
                <Label>类别</Label>
                <SelectField
                  value={category}
                  onValueChange={setCategory}
                  className="mt-1"
                  options={EXPENSE_CATEGORIES.map((c) => ({
                    value: c,
                    label: c,
                  }))}
                />
                {NON_PROFIT_CATEGORIES.includes(category) && (
                  <p className="mt-1.5 text-caption text-warning">
                    「采购」不计入利润 —— 商品进货请在库存模块入库，此处只记非货品支出，避免与商品成本重复扣减。
                  </p>
                )}
                {FIXED_CATEGORIES.includes(category) && (
                  <p className="mt-1.5 text-caption text-muted-foreground">
                    固定费用 —— 计入保本线（固定支出 ÷ 毛利率）。
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>金额（元）</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="如 1200.00"
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label>发生日期</Label>
                  <DatePicker
                    value={occurredAt}
                    onChange={setOccurredAt}
                    clearable
                    aria-label="发生日期"
                    className="mt-1"
                  />
                </div>
              </div>
              <div>
                <Label>备注（选填）</Label>
                <Textarea
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  placeholder="如 9月电费"
                />
              </div>
              <Button type="submit" size="lg" className="w-full">
                <Plus className="h-3.5 w-3.5" />
                记录支出
              </Button>
            </form>
          </div>

          {/* 分类汇总（支出侧视角：钱花在哪了） */}
          <div className="shrink-0 rounded-[20px] bg-card p-5 shadow-card">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <span className="text-label">分类汇总</span>
              <span className="tabular text-caption text-muted-foreground">
                合计 ¥{formatYuan(summary?.total ?? 0)} ·{" "}
                {summary?.count ?? 0} 笔
              </span>
            </div>

            {summary && summary.byCategory.length > 0 ? (
              <>
                <div className="space-y-2.5">
                  {summary.byCategory.map((c) => {
                    const isFixed = FIXED_CATEGORIES.includes(c.category);
                    const isNonProfit = NON_PROFIT_CATEGORIES.includes(c.category);
                    return (
                      <div key={c.category} className="flex items-center gap-3">
                        <span className="w-14 shrink-0 truncate text-body text-muted-foreground">
                          {c.category}
                        </span>
                        <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                          <span
                            className="block h-full rounded-full bg-chart-1 transition-[width] duration-500"
                            style={{
                              width: `${((c.amount / maxCategoryAmount) * 100).toFixed(1)}%`,
                            }}
                          />
                        </span>
                        <span className="tabular w-[86px] shrink-0 text-right text-body">
                          <b className="font-medium">¥{formatYuan(c.amount)}</b>
                        </span>
                        <span className="tabular w-9 shrink-0 text-right text-caption text-muted-foreground">
                          {c.count} 笔
                        </span>
                        {isNonProfit ? (
                          <span
                            className="w-11 shrink-0 whitespace-nowrap rounded-full bg-warning/15 px-1 py-0.5 text-center text-[10px] text-warning"
                            title="采购走库存入库，不计入利润"
                          >
                            不计利
                          </span>
                        ) : isFixed ? (
                          <span
                            className="w-11 shrink-0 whitespace-nowrap rounded-full bg-muted px-1 py-0.5 text-center text-[10px] text-muted-foreground"
                            title="固定费用：计入保本线"
                          >
                            固定
                          </span>
                        ) : (
                          <span className="w-11 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 space-y-1.5 border-t border-border/60 pt-3.5 text-caption">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">计入利润的支出</span>
                    <span className="tabular font-semibold text-foreground">
                      ¥{formatYuan(summary.profitCountingTotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">其中固定费用</span>
                    <span className="tabular font-semibold text-foreground">
                      ¥{formatYuan(summary.fixedTotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">采购（走库存，不计利）</span>
                    <span className="tabular font-semibold text-foreground">
                      ¥
                      {formatYuan(
                        summary.total - summary.profitCountingTotal
                      )}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-caption text-muted-foreground">
                本区间还没有支出记录
              </p>
            )}
          </div>
        </div>

        {/* 右栏：支出台账明细 */}
        <div className="flex min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-title font-semibold">支出台账</div>
            <span className="tabular text-caption text-muted-foreground">
              合计 ¥{formatYuan(summary?.total ?? 0)} · {summary?.count ?? 0} 笔
            </span>
          </div>

          <DataTableShell>
            <DataTableBody>
              {expenses.length === 0 ? (
                <DataTableState>
                  <EmptyState
                    compact
                    title="本区间还没有支出记录"
                    hint="先在左侧录入一笔支出，或切换时间范围查看其他区间"
                  />
                </DataTableState>
              ) : (
                <div className="space-y-2 p-4">
                  {expenses.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border/50 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge className="rounded-md bg-primary-soft text-primary-ink">
                            {e.category}
                          </Badge>
                          {!e.countsInProfit && (
                            <span
                              className="whitespace-nowrap rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] text-warning"
                              title="采购走库存入库，不计入利润"
                            >
                              不计利
                            </span>
                          )}
                          <span className="tabular text-body font-semibold">
                            ¥{formatYuan(e.amount)}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-caption text-muted-foreground">
                          <span className="tabular shrink-0">
                            {dateKey(new Date(e.occurredAt))}
                          </span>
                          {e.remark && (
                            <span className="min-w-0 truncate">· {e.remark}</span>
                          )}
                          {e.staffName && <span className="shrink-0">· {e.staffName}</span>}
                        </div>
                      </div>
                      <Button variant="outline" size="sm" iconOnly
                        danger
                        type="button"
                        title="删除"
                        aria-label="删除支出记录"
                        onClick={() => setDeleteTarget(e)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </DataTableBody>

            <DataTableFooter>
              <Pagination
                page={expensePage}
                pageSize={expensePageSize}
                total={summary?.count ?? 0}
                unit="条支出记录"
                onPageChange={setExpensePage}
                onPageSizeChange={setExpensePageSize}
              />
            </DataTableFooter>
          </DataTableShell>

          {/* 利润报表已上移到经营看板 —— 留一个明确入口，避免找不到 */}
          <div className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-border/50 px-3.5 py-2.5 text-caption">
            <span className="text-muted-foreground">
              想看利润、毛利率、费用率？去经营看板。
            </span>
            <Button
              variant="link"
              size="md"
              className="h-auto shrink-0 gap-1 px-0 font-medium"
              render={<Link href="/dashboard" />}
            >
              经营看板
              <ArrowRight className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </div>

      {/* 删除支出记录 */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="删除该支出记录？"
        description="删除后不可恢复，该笔支出不再计入费用台账。"
        confirmLabel="删除记录"
        tone="destructive"
        onConfirm={() => void confirmRemoveExpense()}
      >
        <p>
          {deleteTarget
            ? `${deleteTarget.category} · ¥${formatYuan(deleteTarget.amount)} · ${dateKey(new Date(deleteTarget.occurredAt))}${deleteTarget.remark ? ` · ${deleteTarget.remark}` : ""}`
            : ""}
        </p>
      </ConfirmDialog>
    </ListPageShell>
  );
}
