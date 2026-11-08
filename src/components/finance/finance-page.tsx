"use client";

// P1-C：财务管理页——利润报表 + 费用录入/列表
import { useCallback, useEffect, useState, useTransition } from "react";
import { Plus, Trash2, TrendingUp, TrendingDown, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Pagination, usePageSize } from "@/components/ui/pagination";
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
import { cn } from "@/lib/utils";
import {
  getProfitReport,
  getProfitDaily,
  listExpenses,
  addExpense,
  deleteExpense,
} from "@/app/(app)/finance/actions";
import type { ProfitReport, ProfitDailyPoint, ExpenseView } from "@/app/(app)/finance/actions";

const EXPENSE_CATEGORIES = ["房租", "水电", "工资", "采购", "其他"];

function fmt(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ProfitCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-[20px] bg-card p-5 shadow-card">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className="tabular text-title font-semibold">¥{value}</span>
        {note && <span className="text-caption text-muted-foreground">{note}</span>}
      </div>
    </div>
  );
}

export function FinancePage() {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [daily, setDaily] = useState<ProfitDailyPoint[]>([]);
  const [range, setRange] = useState<"today" | "week" | "month" | "all">("month");
  const [expenses, setExpenses] = useState<ExpenseView[]>([]);
  const [total, setTotal] = useState(0);
  const [expenseCount, setExpenseCount] = useState(0);
  const [expensePage, setExpensePage] = useState(1);
  const [expensePageSize, setExpensePageSize] = usePageSize();
  const [, startTransition] = useTransition();

  // 费用表单
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [remark, setRemark] = useState("");

  const loadReport = useCallback(() => {
    startTransition(async () => {
      const [r, d] = await Promise.all([getProfitReport(days), getProfitDaily(Math.min(days, 30))]);
      setReport(r);
      setDaily(d);
    });
  }, [days]);

  const loadExpenses = useCallback(() => {
    startTransition(async () => {
      const r = await listExpenses({
        range,
        skip: (expensePage - 1) * expensePageSize,
        take: expensePageSize,
      });
      setExpenses(r.expenses);
      setTotal(r.total);
      setExpenseCount(r.count);
    });
  }, [range, expensePage, expensePageSize]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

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
    void loadReport();
  };

  const removeExpense = async (id: string) => {
    if (!window.confirm("确定删除该费用记录吗？")) return;
    const r = await deleteExpense(id);
    if (r.error) {
      toast.error(r.error);
      return;
    }
    void loadExpenses();
    void loadReport();
  };

  // 利润明细柱状（今日 profit 相对值）
  const maxAbs = Math.max(...daily.map((d) => Math.abs(d.profit)), 1);

  return (
    <ListPageShell>
      {/* 利润汇总：固定区，不参与列表滚动 */}
      <ListPageHeader>
        <ListPageToolbar>
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary" />
            <span className="text-title font-semibold">利润报表</span>
            <span className="text-caption text-muted-foreground">近 {days} 天</span>
          </div>
          <Tabs value={String(days)} onValueChange={(v) => setDays(Number(v))}>
            <TabsList>
              {[7, 30, 90].map((d) => (
                <TabsTrigger key={d} value={String(d)}>
                  {d}天
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </ListPageToolbar>

        {report === null ? (
          <div className="text-caption text-muted-foreground">加载中…</div>
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            <ProfitCard label="实收" value={fmt(report.revenue)} />
            <ProfitCard label="商品成本" value={fmt(report.productCost)} note={report.costEstimated ? "含估算*" : undefined} />
            <ProfitCard label="费用" value={fmt(report.expense)} />
            <div
              className={cn(
                "rounded-[20px] p-5 shadow-card",
                report.profit >= 0 ? "bg-success/10" : "bg-destructive/10"
              )}
            >
              <div className="text-caption text-muted-foreground">利润</div>
              <div className="mt-1.5 flex items-center gap-1.5">
                {report.profit >= 0 ? (
                  <TrendingUp className="h-4 w-4 text-success" />
                ) : (
                  <TrendingDown className="h-4 w-4 text-destructive" />
                )}
                <span className={cn("tabular text-title font-semibold", report.profit >= 0 ? "text-success" : "text-destructive")}>
                  ¥{fmt(report.profit)}
                </span>
              </div>
            </div>
            <ProfitCard label="客单价" value={fmt(report.avgOrderValue)} note={`${report.orderCount} 单`} />
            <ProfitCard label="毛利率" value={`${(report.grossMargin * 100).toFixed(1)}%`} />
          </div>
        )}
        {report?.costEstimated && (
          <p className="text-caption text-warning">
            * 部分历史订单未记录成本快照，按商品当前进价估算
          </p>
        )}
      </ListPageHeader>

      {/* 下方两栏：左侧为利润明细 + 费用录入（非列表区块），右侧费用列表接入统一列表骨架 */}
      <div className="grid min-h-0 flex-1 gap-4 overflow-auto lg:grid-cols-2 lg:grid-rows-1 lg:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-4 lg:overflow-auto lg:pr-1">
          {/* 利润明细（按日） */}
          {daily.length > 0 && (
            <div className="shrink-0 rounded-[20px] bg-card p-5 shadow-card">
              <div className="mb-3 text-label text-muted-foreground">利润明细（按日）</div>
              <div className="flex h-36 items-end gap-2">
                {daily.map((d) => {
                  const h = Math.max(4, Math.round((Math.abs(d.profit) / maxAbs) * 100));
                  const negative = d.profit < 0;
                  return (
                    <div key={d.label} className="group flex flex-1 flex-col items-center gap-1">
                      <span className="tabular text-caption text-muted-foreground opacity-0 group-hover:opacity-100">
                        {fmt(d.profit)}
                      </span>
                      <div
                        className={cn(
                          "w-full rounded-t-md",
                          negative ? "bg-destructive/60" : "bg-success/60",
                          d.profit === 0 && "bg-muted"
                        )}
                        style={{ height: `${h}%`, minHeight: 4 }}
                        title={d.label}
                      />
                      <span className="text-caption text-muted-foreground">{d.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 录入费用 */}
          <div className="shrink-0 rounded-[20px] bg-card p-5 shadow-card">
            <div className="mb-4 text-title font-semibold">录入费用</div>
            <form onSubmit={submitExpense} className="space-y-3">
              <div>
                <Label>类别</Label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus:border-primary"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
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
                  <Input
                    type="date"
                    value={occurredAt}
                    onChange={(e) => setOccurredAt(e.target.value)}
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
              <Button type="submit" className="w-full">
                <Plus className="h-3.5 w-3.5" />
                记录费用
              </Button>
            </form>
          </div>
        </div>

        {/* 费用列表：统一列表骨架（内部滚动 + 底部分页） */}
        <div className="flex min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-title font-semibold">费用列表</div>
            <Tabs
              value={range}
              onValueChange={(v) => {
                setRange(v as "today" | "week" | "month" | "all");
                setExpensePage(1);
              }}
            >
              <TabsList>
                {(
                  [
                    ["today", "今日"],
                    ["week", "近7天"],
                    ["month", "本月"],
                    ["all", "全部"],
                  ] as const
                ).map(([k, label]) => (
                  <TabsTrigger key={k} value={k}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          <div className="shrink-0 text-caption text-muted-foreground">
            合计 <span className="tabular font-semibold text-foreground">¥{fmt(total)}</span>
          </div>

          <DataTableShell>
            <DataTableBody>
              {expenses.length === 0 ? (
                <DataTableState>暂无费用记录</DataTableState>
              ) : (
                <div className="space-y-2 p-4">
                  {expenses.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border/50 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge className="rounded-md bg-primary-soft text-primary">{e.category}</Badge>
                          <span className="tabular text-body font-semibold">¥{fmt(e.amount)}</span>
                        </div>
                        <div className="truncate text-caption text-muted-foreground">
                          {new Date(e.occurredAt).toLocaleDateString("zh-CN")}
                          {e.remark ? ` · ${e.remark}` : ""}
                          {e.staffName ? ` · ${e.staffName}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        title="删除"
                        onClick={() => void removeExpense(e.id)}
                        className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </DataTableBody>

            <DataTableFooter>
              <Pagination
                page={expensePage}
                pageSize={expensePageSize}
                total={expenseCount}
                unit="条费用记录"
                onPageChange={setExpensePage}
                onPageSizeChange={setExpensePageSize}
              />
            </DataTableFooter>
          </DataTableShell>
        </div>
      </div>
    </ListPageShell>
  );
}