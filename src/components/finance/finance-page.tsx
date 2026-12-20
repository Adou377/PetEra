"use client";

// P1-C：财务管理页——利润报表 + 费用录入/列表
// 统计周期与经营看板一致：自然周期（本月/上月/本季度/本年/指定月份/自定义区间）
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Plus, Trash2, TrendingUp, TrendingDown, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DateField } from "@/components/ui/date-field";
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
import type {
  ProfitReport,
  ProfitTrend,
  ExpenseView,
  ExpenseRange,
  FinanceRangeInput,
  FinanceRangePreset,
} from "@/app/(app)/finance/actions";

const EXPENSE_CATEGORIES = ["房租", "水电", "工资", "采购", "其他"];

// 时间范围预设：自然周期（整月/整季/整年）+ 任意指定月份 + 自定义区间（同经营看板）
const RANGE_OPTIONS: { value: FinanceRangePreset; label: string }[] = [
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
  { value: "thisQuarter", label: "本季度" },
  { value: "thisYear", label: "本年" },
  { value: "month", label: "指定月份" },
  { value: "custom", label: "自定义" },
];

const EXPENSE_RANGE_OPTIONS: { value: ExpenseRange; label: string }[] = [
  { value: "today", label: "今日" },
  { value: "thisWeek", label: "本周" },
  { value: "thisMonth", label: "本月" },
  { value: "all", label: "全部" },
];

const GRANULARITY_LABELS: Record<ProfitTrend["granularity"], string> = {
  day: "按日",
  week: "按周",
  month: "按月",
};

const MAX_CUSTOM_DAYS = 366;

function fmt(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// 本地自然日 yyyy-MM-dd（避免 toLocaleDateString 斜杠格式 / UTC 跨日偏移）
function fmtDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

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
  const [preset, setPreset] = useState<FinanceRangePreset>("thisMonth");
  const [month, setMonth] = useState(currentMonthLabel);
  const [custom, setCustom] = useState(defaultCustomRange);
  const [activeRange, setActiveRange] = useState<FinanceRangeInput>({ preset: "thisMonth" });
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [trend, setTrend] = useState<ProfitTrend | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [expenses, setExpenses] = useState<ExpenseView[]>([]);
  const [range, setRange] = useState<ExpenseRange>("thisMonth");
  const [total, setTotal] = useState(0);
  const [expenseCount, setExpenseCount] = useState(0);
  const [expensePage, setExpensePage] = useState(1);
  const [expensePageSize, setExpensePageSize] = usePageSize();
  const [, startTransition] = useTransition();
  const reportReqRef = useRef(0);

  // 费用表单
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [remark, setRemark] = useState("");

  // 利润明细柱图容器宽度（用于按实际可用宽度动态决定显示多少个日期标签）
  const [chartEl, setChartEl] = useState<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  useEffect(() => {
    if (!chartEl) return;
    const update = () => setChartWidth(chartEl.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(chartEl);
    return () => ro.disconnect();
  }, [chartEl]);

  const customError = preset === "custom" ? customRangeError(custom.start, custom.end) : null;

  const loadReport = useCallback(() => {
    const reqId = ++reportReqRef.current;
    startTransition(async () => {
      try {
        const [r, t] = await Promise.all([
          getProfitReport(activeRange),
          getProfitDaily(activeRange),
        ]);
        if (reqId !== reportReqRef.current) return;
        setReport(r);
        setTrend(t);
      } catch (e) {
        if (reqId !== reportReqRef.current) return;
        toast.error((e as Error).message || "利润报表加载失败");
      }
    });
  }, [activeRange]);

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

  const handlePresetChange = (value: FinanceRangePreset) => {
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

  // 利润明细柱状（所选周期内按日/周/月聚合）
  const trendPoints = useMemo(() => trend?.points ?? [], [trend]);
  const maxAbs = Math.max(...trendPoints.map((d) => Math.abs(d.profit)), 1);
  const hoveredPoint = hoverIdx !== null ? trendPoints[hoverIdx] : undefined;

  // 测量日期标签实际文字宽度（画布按 10px 实际字体测量，兼容中文“月”和跨年标签）
  const labelWidth = useMemo(() => {
    if (trendPoints.length === 0) return 0;
    if (typeof document === "undefined") return 6 * Math.max(...trendPoints.map((p) => p.label.length));
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return 6 * Math.max(...trendPoints.map((p) => p.label.length));
    const fontFamily = getComputedStyle(document.body).fontFamily || "sans-serif";
    ctx.font = `10px ${fontFamily}`;
    return Math.max(...trendPoints.map((p) => ctx.measureText(p.label).width));
  }, [trendPoints]);

  // 根据容器宽度计算可完整展示且互不重叠的日期标签索引（尽量多显示）
  const visibleLabelIndexes = useMemo(() => {
    const visible = new Set<number>();
    const n = trendPoints.length;
    if (n === 0) return visible;
    if (n === 1) {
      visible.add(0);
      return visible;
    }
    if (chartWidth <= 0) {
      visible.add(n - 1);
      return visible;
    }
    const colGap = 4; // 与柱列 gap-1 对应
    const colWidth = (chartWidth - (n - 1) * colGap) / n;
    const pitch = colWidth + colGap; // 相邻柱中心距
    const minSpacing = labelWidth + 10; // 标签之间至少留 10px 空隙
    const step = Math.max(1, Math.ceil(minSpacing / pitch));
    // 从最后一列（最近日期）往前按最小满足间距的步长铺开，保证尽可能密且不重叠
    for (let i = n - 1; i >= 0; i -= step) visible.add(i);
    // 首列若与最近已显示标签仍保持足够间距，则补上首列日期
    const firstShown = n - 1 - Math.floor((n - 1) / step) * step;
    if (firstShown > 0 && firstShown * pitch >= minSpacing) visible.add(0);
    return visible;
  }, [trendPoints.length, chartWidth, labelWidth]);

  return (
    <ListPageShell>
      {/* 利润汇总：固定区，不参与列表滚动 */}
      <ListPageHeader>
        <ListPageToolbar>
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary" />
            <span className="text-title font-semibold">利润报表</span>
          </div>
          <Tabs
            value={preset}
            onValueChange={(v) => handlePresetChange(v as FinanceRangePreset)}
          >
            <TabsList>
              {RANGE_OPTIONS.map((o) => (
                <TabsTrigger key={o.value} value={o.value}>
                  {o.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </ListPageToolbar>

        {/* 固定高度信息行：周期说明与日期控件同行，切换周期不跳动 */}
        <div className="flex min-h-8 items-center justify-between gap-3">
          <p
            className={cn(
              "min-w-0 truncate text-caption",
              customError ? "text-destructive" : "text-muted-foreground"
            )}
            title={customError ?? undefined}
          >
            {customError ??
              (report
                ? `统计周期：${report.range.periodLabel}（${report.range.startLabel} ~ ${report.range.endLabel}，共 ${report.range.days} 天）`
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
        <div className="flex min-h-0 min-w-0 flex-col gap-4 lg:overflow-auto lg:pr-1">
          {/* 利润明细（按所选自然周期） */}
          {trend && trendPoints.length > 0 && (
            <div className="min-w-0 shrink-0 overflow-hidden rounded-[20px] bg-card p-5 shadow-card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="shrink-0 text-label text-muted-foreground">
                  利润明细（{GRANULARITY_LABELS[trend.granularity]}）
                </span>
                <span
                  className={cn(
                    "min-w-0 truncate text-caption",
                    hoveredPoint ? "tabular text-foreground" : "text-muted-foreground"
                  )}
                >
                  {hoveredPoint
                    ? `${hoveredPoint.label} · 利润 ¥${fmt(hoveredPoint.profit)}`
                    : report?.range.periodLabel}
                </span>
              </div>
              <div ref={setChartEl} className="flex w-full min-w-0 gap-1">
                {trendPoints.map((d, i) => {
                  const h = Math.max(4, Math.round((Math.abs(d.profit) / maxAbs) * 100));
                  const negative = d.profit < 0;
                  const showLabel = visibleLabelIndexes.has(i);
                  return (
                    <div
                      key={`${d.label}-${i}`}
                      className="group flex min-w-0 flex-1 flex-col items-center"
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx((cur) => (cur === i ? null : cur))}
                    >
                      <div className="flex h-28 w-full items-end justify-center">
                        <div
                          className={cn(
                            "w-full max-w-6 rounded-t-md transition-opacity",
                            negative ? "bg-destructive/60" : "bg-success/60",
                            d.profit === 0 && "bg-muted",
                            hoverIdx !== null && hoverIdx !== i && "opacity-45"
                          )}
                          style={{ height: `${h}%`, minHeight: 4 }}
                          title={`${d.label} · 利润 ¥${fmt(d.profit)}`}
                        />
                      </div>
                      {/* 标签按列居中但允许溢出到相邻空列，避免窄列把日期裁切不全 */}
                      <span className="mt-1.5 block h-3.5 w-full min-w-max text-center text-[10px] leading-none whitespace-nowrap text-muted-foreground">
                        {showLabel ? d.label : ""}
                      </span>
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
                  <DateField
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
                setRange(v as ExpenseRange);
                setExpensePage(1);
              }}
            >
              <TabsList>
                {EXPENSE_RANGE_OPTIONS.map((o) => (
                  <TabsTrigger key={o.value} value={o.value}>
                    {o.label}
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
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-caption text-muted-foreground">
                          <span className="tabular shrink-0">{fmtDay(e.occurredAt)}</span>
                          {e.remark && <span className="min-w-0 truncate">· {e.remark}</span>}
                          {e.staffName && <span className="shrink-0">· {e.staffName}</span>}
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
