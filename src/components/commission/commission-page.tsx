"use client";

// 员工提成页 —— 员工汇总 / 计提明细 / 月度结算单 三视图 + 导出。
//
// 口径说明：所有金额与规则均来自主进程返回的 `CommissionOverview`，
// 计算内核在 `@/lib/commission`（纯函数），看板与本页共用同一份实现。
// 详见 `docs/plans/员工提成计算页设计方案.md` §5.1。

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Coins, Lock, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatCard } from "@/components/ui/stat-card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { DatePicker } from "@/components/ui/date-picker";
import { SelectField } from "@/components/ui/select-field";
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
import { dateKey, formatPeriodSummary } from "@/lib/date";
import { formatYuan } from "@/lib/format";
import {
  commissionDetailToCsv,
  commissionStaffToCsv,
  downloadCsv,
  type CommissionDetailExportRow,
} from "@/lib/export-csv";
import {
  confirmCommissionPeriod,
  deleteCommissionPeriod,
  exportCommissionDetails,
  generateCommissionPeriod,
  getCommissionOverview,
  listCommissionPeriods,
  markCommissionPeriodPaid,
  resetCommissionPeriod,
  voidCommissionPeriod,
} from "@/app/(app)/commission/actions";
import type {
  CommissionDetailView,
  CommissionOverview,
  CommissionOverviewInput,
  CommissionPeriodStatus,
  CommissionPeriodView,
  CommissionRangePreset,
  CommissionStaffView,
} from "@/app/(app)/commission/actions";

/** 统计周期：与经营看板 / 财务共用同一套自然周期语义 */
const RANGE_OPTIONS: { value: CommissionRangePreset; label: string }[] = [
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
  { value: "thisQuarter", label: "本季度" },
  { value: "thisYear", label: "本年" },
  { value: "month", label: "指定月份" },
  { value: "custom", label: "自定义" },
];

type ViewKey = "staff" | "detail" | "period";

/** 归属来源文案 */
const ATTRIBUTION_LABELS: Record<string, string> = {
  ITEM: "条目销售员",
  ORDER: "整单回退",
  UNASSIGNED: "未归属",
};

/** 结算单状态文案与配色 */
const PERIOD_STATUS: Record<
  CommissionPeriodStatus,
  { label: string; cls: string }
> = {
  DRAFT: { label: "草稿", cls: "bg-secondary text-muted-foreground" },
  CONFIRMED: { label: "已锁定", cls: "bg-info/10 text-info" },
  PAID: { label: "已发放", cls: "bg-success/10 text-success" },
  VOID: { label: "已作废", cls: "bg-destructive/10 text-destructive" },
};

export function CommissionPage() {
  // 支持从别处带周期跳转过来（如经营看板 → 提成页）：
  // URL 参数 ?preset=thisMonth&month=2026-12&start=...&end=...
  const searchParams = useSearchParams();
  const initialRange = useMemo<CommissionOverviewInput | undefined>(() => {
    const preset = searchParams.get("preset");
    const month = searchParams.get("month");
    const start = searchParams.get("start");
    const end = searchParams.get("end");
    if (!preset) return undefined;
    const valid: CommissionRangePreset[] = [
      "thisMonth",
      "lastMonth",
      "thisQuarter",
      "thisYear",
      "month",
      "custom",
    ];
    if (!valid.includes(preset as CommissionRangePreset)) return undefined;
    return {
      preset: preset as CommissionRangePreset,
      ...(month ? { month } : {}),
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
    };
  }, [searchParams]);

  const {
    preset,
    month,
    custom,
    customError,
    range: activeRange,
    handlePresetChange,
    updateMonth,
    updateCustom,
  } = useDateRange<CommissionRangePreset>({
    initialPreset: "thisMonth",
    initialRange,
  });

  const [view, setView] = useState<ViewKey>("staff");
  const [data, setData] = useState<CommissionOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // 明细筛选与分页
  const [staffFilter, setStaffFilter] = useState("");
  const [keyword, setKeyword] = useState("");
  const [estimatedOnly, setEstimatedOnly] = useState(false);
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = usePageSize();

  // 结算单
  const [periods, setPeriods] = useState<CommissionPeriodView[]>([]);
  const [periodMonth, setPeriodMonth] = useState(() => dateKey(new Date()).slice(0, 7));

  const [, startTransition] = useTransition();
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const reqId = ++reqRef.current;
    startTransition(async () => {
      try {
        const result = await getCommissionOverview({
          ...activeRange,
          skip: (detailPage - 1) * detailPageSize,
          take: detailPageSize,
          ...(staffFilter ? { staffId: staffFilter } : {}),
          ...(keyword.trim() ? { serviceKeyword: keyword.trim() } : {}),
          ...(estimatedOnly ? { estimatedOnly: true } : {}),
        });
        if (reqId !== reqRef.current) return;
        setData(result);
        setLoadError(null);
      } catch (e) {
        if (reqId !== reqRef.current) return;
        setData(null);
        setLoadError((e as Error).message || "提成数据加载失败");
      }
    });
  }, [activeRange, detailPage, detailPageSize, staffFilter, keyword, estimatedOnly]);

  const loadPeriods = useCallback(() => {
    startTransition(async () => {
      try {
        const rows = await listCommissionPeriods({ period: periodMonth });
        setPeriods(rows);
      } catch (e) {
        toast.error((e as Error).message || "结算单加载失败");
      }
    });
  }, [periodMonth]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadPeriods();
  }, [loadPeriods]);

  // 筛选条件变化时回到第一页（在事件处理器里直接重置，避免 effect 内 setState 造成级联渲染）
  const resetPage = useCallback(() => setDetailPage(1), []);
  const onStaffFilterChange = useCallback(
    (v: string) => {
      setStaffFilter(v);
      resetPage();
    },
    [resetPage]
  );
  const onKeywordChange = useCallback(
    (v: string) => {
      setKeyword(v);
      resetPage();
    },
    [resetPage]
  );
  const onEstimatedOnlyChange = useCallback(
    (v: boolean) => {
      setEstimatedOnly(v);
      resetPage();
    },
    [resetPage]
  );
  // 每页条数变化同样回第一页（Pagination 内部只改条数，不改页码）
  const onPageSizeChange = useCallback(
    (n: number) => {
      setDetailPageSize(n);
      resetPage();
    },
    [resetPage, setDetailPageSize]
  );

  const staffOptions = useMemo(() => {
    const opts = (data?.byStaff ?? []).map((r) => ({
      value: r.staffId ?? "unassigned",
      label: r.staffName,
    }));
    return [{ value: "", label: "全部员工" }, ...opts];
  }, [data?.byStaff]);

  const exportStaff = async () => {
    toast.loading("正在导出…", { id: "export-commission" });
    try {
      const rows = (data?.byStaff ?? []).map((r) => ({
        staffName: r.staffName,
        position: r.position,
        unassigned: r.unassigned,
        serviceCount: r.serviceCount,
        orderCount: r.orderCount,
        revenue: r.revenue,
        commission: r.commission,
        avgRate: r.avgRate,
      }));
      if (rows.length === 0) {
        toast.warning("所选周期内没有可导出的数据", { id: "export-commission" });
        return;
      }
      downloadCsv(
        `员工提成表_${data?.range.startLabel ?? ""}_${data?.range.endLabel ?? ""}.csv`,
        commissionStaffToCsv(rows)
      );
      toast.success(`已导出 ${rows.length} 行提成汇总`, { id: "export-commission" });
    } catch {
      toast.error("导出失败", { id: "export-commission" });
    }
  };

  const exportDetails = async () => {
    toast.loading("正在导出明细…", { id: "export-detail" });
    try {
      const rows = await exportCommissionDetails(activeRange);
      if (rows.length === 0) {
        toast.warning("所选周期内没有可导出的明细", { id: "export-detail" });
        return;
      }
      const csvRows: CommissionDetailExportRow[] = rows.map((d) => ({
        occurredAt: d.occurredAt.slice(0, 10),
        orderNo: d.orderNo,
        memberName: d.memberName,
        staffName: d.staffName,
        attribution: ATTRIBUTION_LABELS[d.attribution] ?? d.attribution,
        serviceName: d.serviceName,
        quantity: d.effectiveQuantity,
        unitPrice: d.unitPrice,
        revenue: d.revenue,
        refundedAmount: d.refundedAmount,
        ruleText: ruleText(d),
        commission: d.commission,
        estimated: d.estimated,
      }));
      downloadCsv(
        `计提明细_${data?.range.startLabel ?? ""}_${data?.range.endLabel ?? ""}.csv`,
        commissionDetailToCsv(csvRows)
      );
      toast.success(`已导出 ${csvRows.length} 条明细`, { id: "export-detail" });
    } catch {
      toast.error("导出失败", { id: "export-detail" });
    }
  };

  const totals = data?.totals;

  return (
    <ListPageShell>
      {/* 顶部固定区：周期选择 + 指标卡 */}
      <ListPageHeader>
        <DateRangePicker
          presets={RANGE_OPTIONS}
          preset={preset}
          onPresetChange={handlePresetChange}
          month={month}
          onMonthChange={updateMonth}
          custom={custom}
          onCustomChange={updateCustom}
          error={customError}
          summary={data ? formatPeriodSummary(data.range) : "加载中…"}
          className="gap-x-2 gap-y-2"
        />

        {totals ? (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard size="md" label="提成合计" value={`¥${formatYuan(totals.commission)}`} />
            <StatCard size="md" label="服务实收" value={`¥${formatYuan(totals.revenue)}`} />
            <StatCard size="md" label="计提单数" value={`${totals.serviceCount} 条`} />
            <StatCard
              size="md"
              label="参与员工"
              value={`${totals.staffCount} 人`}
              hint={totals.estimatedCount > 0 ? `${totals.estimatedCount} 条按当前规则估算` : undefined}
            />
          </div>
        ) : (
          <div className="text-caption text-muted-foreground">加载中…</div>
        )}
      </ListPageHeader>

      {/* 数据区 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <ListPageToolbar>
          <Tabs value={view} onValueChange={(v) => setView(v as ViewKey)}>
            <TabsList>
              <TabsTrigger value="staff">员工汇总</TabsTrigger>
              <TabsTrigger value="detail">计提明细</TabsTrigger>
              <TabsTrigger value="period">月度结算单</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            {view === "detail" && (
              <Input
                value={keyword}
                onChange={(e) => onKeywordChange(e.target.value)}
                placeholder="搜索服务项目"
                className="h-9 w-[160px]"
              />
            )}
            <Button variant="outline" size="md" onClick={() => void exportStaff()}>
              <Download className="h-3.5 w-3.5" />
              导出提成表
            </Button>
            {view !== "period" && (
              <Button variant="outline" size="md" onClick={() => void exportDetails()}>
                <Download className="h-3.5 w-3.5" />
                导出明细
              </Button>
            )}
          </div>
        </ListPageToolbar>

        {loadError ? (
          <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-4 text-body">
            <div className="font-medium">提成数据加载失败</div>
            <p className="mt-1 text-caption text-muted-foreground">{loadError}</p>
            <Button variant="outline" size="md" className="mt-3" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        ) : view === "staff" ? (
          <StaffTable rows={data?.byStaff ?? []} totals={data?.totals} />
        ) : view === "detail" ? (
          <DetailTable
            rows={data?.details ?? []}
            total={data?.detailCount ?? 0}
            page={detailPage}
            pageSize={detailPageSize}
            onPageChange={setDetailPage}
            onPageSizeChange={onPageSizeChange}
            staffOptions={staffOptions}
            staffFilter={staffFilter}
            onStaffFilterChange={onStaffFilterChange}
            estimatedOnly={estimatedOnly}
            onEstimatedOnlyChange={onEstimatedOnlyChange}
          />
        ) : (
          <PeriodPanel
            periods={periods}
            month={periodMonth}
            onMonthChange={setPeriodMonth}
            onReload={loadPeriods}
            staffOptions={staffOptions}
          />
        )}
      </div>
    </ListPageShell>
  );
}

// ============ 员工汇总 ============

function StaffTable({
  rows,
  totals,
}: {
  rows: CommissionStaffView[];
  totals: CommissionOverview["totals"] | undefined;
}) {
  if (rows.length === 0) {
    return (
      <DataTableShell>
        <DataTableState>
          <Coins className="h-8 w-8 text-muted-foreground" />
          <div>所选周期内没有可计提的服务订单</div>
          <div className="text-caption text-muted-foreground">
            若服务已配置提成规则，可在「服务管理」检查提成设置
          </div>
        </DataTableState>
      </DataTableShell>
    );
  }
  return (
    <DataTableShell>
      <DataTableBody>
        <table className="w-full text-body">
          <thead className="text-caption text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">员工</th>
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">岗位</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">计提单数</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">服务实收</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">提成合计</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">提成率</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.staffId ?? "unassigned"}
                className="border-b border-border/40 last:border-0"
              >
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={cn(r.unassigned && "text-muted-foreground")}>
                      {r.staffName}
                    </span>
                    {r.unassigned && (
                      <Badge className="rounded-md bg-secondary text-muted-foreground">
                        不分配
                      </Badge>
                    )}
                    {!r.active && !r.unassigned && (
                      <Badge className="rounded-md bg-secondary text-muted-foreground">
                        {r.leaveDate ? "已离职" : "已停用"}
                      </Badge>
                    )}
                    {r.leaveDate && !r.unassigned && (
                      <span className="tabular text-caption text-muted-foreground">
                        {r.leaveDate}
                      </span>
                    )}
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {r.position ?? "—"}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  {r.serviceCount}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  ¥{formatYuan(r.revenue)}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right font-semibold">
                  ¥{formatYuan(r.commission)}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right text-muted-foreground">
                  {r.avgRate === null ? "—" : `${(r.avgRate * 100).toFixed(1)}%`}
                </td>
              </tr>
            ))}
            {totals && (
              <tr className="border-t border-border/60 bg-secondary/40 font-medium">
                <td className="whitespace-nowrap px-4 py-3">合计</td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">—</td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  {totals.serviceCount}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  ¥{formatYuan(totals.revenue)}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  ¥{formatYuan(totals.commission)}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  {totals.revenue > 0
                    ? `${((totals.commission / totals.revenue) * 100).toFixed(1)}%`
                    : "—"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DataTableBody>
    </DataTableShell>
  );
}

// ============ 计提明细 ============

function ruleText(d: CommissionDetailView): string {
  if (d.noRule) return "未配置";
  if (d.commissionType === "PERCENT") return `${d.commissionRate}%`;
  if (d.commissionType === "FIXED") return `固定 ¥${formatYuan(d.commissionFixed ?? 0)}`;
  return "—";
}

function DetailTable({
  rows,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  staffOptions,
  staffFilter,
  onStaffFilterChange,
  estimatedOnly,
  onEstimatedOnlyChange,
}: {
  rows: CommissionDetailView[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (n: number) => void;
  staffOptions: { value: string; label: string }[];
  staffFilter: string;
  onStaffFilterChange: (v: string) => void;
  estimatedOnly: boolean;
  onEstimatedOnlyChange: (v: boolean) => void;
}) {
  return (
    <DataTableShell>
      <DataTableBody>
        <table className="w-full text-body">
          <thead className="text-caption text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">日期</th>
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">订单号</th>
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">归属员工</th>
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">服务项目</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">数量</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">实收</th>
              <th className="whitespace-nowrap px-4 py-3 text-left font-medium">提成规则</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-medium">提成金额</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.orderItemId} className="border-b border-border/40 last:border-0">
                <td className="tabular whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {d.occurredAt.slice(0, 10)}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3">{d.orderNo}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <span className={cn(d.attribution === "UNASSIGNED" && "text-muted-foreground")}>
                      {d.staffName ?? "未归属"}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {ATTRIBUTION_LABELS[d.attribution]}
                    </span>
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3">{d.serviceName ?? "—"}</td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  {d.effectiveQuantity}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                  ¥{formatYuan(d.revenue)}
                  {d.refundedAmount > 0 && (
                    <span className="ml-1 text-caption text-destructive">
                      (退 ¥{formatYuan(d.refundedAmount)})
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {ruleText(d)}
                  {d.estimated && (
                    <Badge className="ml-1.5 rounded-md bg-warning/10 text-warning">
                      估算
                    </Badge>
                  )}
                  {d.noRule && (
                    <Badge className="ml-1.5 rounded-md bg-destructive/10 text-destructive">
                      无规则
                    </Badge>
                  )}
                </td>
                <td className="tabular whitespace-nowrap px-4 py-3 text-right font-semibold">
                  ¥{formatYuan(d.commission)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8}>
                  <DataTableState>
                    <div>所选周期内没有符合筛选条件的计提明细</div>
                  </DataTableState>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DataTableBody>
      <DataTableFooter>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              value={staffFilter}
              onValueChange={(v) => onStaffFilterChange(v ?? "")}
              options={staffOptions}
              className="h-8 w-[160px] text-body"
              aria-label="按员工筛选"
            />
            <Button
              variant={estimatedOnly ? "primary" : "outline"}
              size="md"
              onClick={() => onEstimatedOnlyChange(!estimatedOnly)}
            >
              仅看估算
            </Button>
          </div>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            unit="条计提明细"
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      </DataTableFooter>
    </DataTableShell>
  );
}

// ============ 月度结算单 ============

type PeriodAction =
  | { kind: "confirm"; period: CommissionPeriodView }
  | { kind: "paid"; period: CommissionPeriodView }
  | { kind: "void"; period: CommissionPeriodView }
  | { kind: "reset"; period: CommissionPeriodView }
  | { kind: "delete"; period: CommissionPeriodView }
  | null;

function PeriodPanel({
  periods,
  month,
  onMonthChange,
  onReload,
  staffOptions,
}: {
  periods: CommissionPeriodView[];
  month: string;
  onMonthChange: (v: string) => void;
  onReload: () => void;
  staffOptions: { value: string; label: string }[];
}) {
  const [action, setAction] = useState<PeriodAction>(null);
  const [pending, setPending] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [genStaff, setGenStaff] = useState("");

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) => {
    setPending(true);
    try {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error || "操作失败");
        return;
      }
      toast.success(okMsg);
      onReload();
    } catch (e) {
      toast.error((e as Error).message || "操作失败");
    } finally {
      setPending(false);
      setAction(null);
    }
  };

  const generate = async () => {
    if (!genStaff) {
      toast.error("请选择员工");
      return;
    }
    setPending(true);
    try {
      const r = await generateCommissionPeriod({ staffId: genStaff, period: month });
      if (!r.ok) {
        toast.error(r.error || "生成结算单失败");
        return;
      }
      toast.success(r.reused ? "该员工本月已有结算单，已复用" : "结算单已生成");
      setGenOpen(false);
      onReload();
    } catch (e) {
      toast.error((e as Error).message || "生成结算单失败");
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DataTableShell>
        <DataTableBody>
          <table className="w-full text-body">
            <thead className="text-caption text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium">结算月</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium">员工</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">计提单数</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">服务实收</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">提成合计</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium">状态</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => {
                const st = PERIOD_STATUS[p.status];
                return (
                  <tr key={p.id} className="border-b border-border/40 last:border-0">
                    <td className="tabular whitespace-nowrap px-4 py-3">{p.period}</td>
                    <td className="whitespace-nowrap px-4 py-3">{p.staffName}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                      {p.serviceCount}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                      ¥{formatYuan(p.revenue)}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right font-semibold">
                      ¥{formatYuan(p.commission)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <Badge className={cn("rounded-md", st.cls)}>{st.label}</Badge>
                        {p.drift && Math.abs(p.drift.amount) >= 0.01 && (
                          <span className="text-caption text-warning">
                            与当前计算相差 ¥{formatYuan(p.drift.amount)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        {p.status === "DRAFT" && (
                          <>
                            <Button
                              variant="outline"
                              size="md"
                              onClick={() => setAction({ kind: "confirm", period: p })}
                            >
                              <Lock className="h-3.5 w-3.5" />
                              锁定
                            </Button>
                            <Button
                              variant="text"
                              size="md"
                              onClick={() => setAction({ kind: "reset", period: p })}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              重算
                            </Button>
                            <Button
                              variant="text"
                              danger
                              size="md"
                              onClick={() => setAction({ kind: "delete", period: p })}
                            >
                              删除
                            </Button>
                          </>
                        )}
                        {p.status === "CONFIRMED" && (
                          <>
                            <Button
                              variant="outline"
                              size="md"
                              onClick={() => setAction({ kind: "paid", period: p })}
                            >
                              <Wallet className="h-3.5 w-3.5" />
                              标记已发放
                            </Button>
                            <Button
                              variant="text"
                              size="md"
                              onClick={() => setAction({ kind: "void", period: p })}
                            >
                              作废
                            </Button>
                          </>
                        )}
                        {p.status === "PAID" && (
                          <Button
                            variant="text"
                            size="md"
                            onClick={() => setAction({ kind: "void", period: p })}
                          >
                            作废
                          </Button>
                        )}
                        {p.status === "VOID" && (
                          <span className="text-caption text-muted-foreground">已作废</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {periods.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <DataTableState>
                      <div>该月还没有结算单</div>
                      <div className="text-caption text-muted-foreground">
                        点击右上角「生成结算单」按员工生成本月提成快照
                      </div>
                    </DataTableState>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </DataTableBody>
      </DataTableShell>

      {/* 结算月切换 + 生成入口 */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <DatePicker
          type="month"
          value={month}
          onChange={onMonthChange}
          className="w-[150px]"
          aria-label="选择结算月"
        />
        <Button size="md" onClick={() => setGenOpen(true)}>
          生成结算单
        </Button>
      </div>

      {/* 生成结算单 */}
      <ConfirmDialog
        open={genOpen}
        onOpenChange={(v) => !v && setGenOpen(false)}
        title={`生成 ${month} 提成结算单`}
        description="按当前计算结果生成本月提成快照，生成后金额不再随订单变化。同一员工同月重复生成会复用已有结算单。"
        confirmLabel="生成"
        pending={pending}
        onConfirm={() => void generate()}
      >
        <div className="mt-2">
          <SelectField
            value={genStaff}
            onValueChange={(v) => setGenStaff(v ?? "")}
            options={staffOptions.filter((o) => o.value !== "")}
            placeholder="选择员工"
            aria-label="选择员工"
          />
        </div>
      </ConfirmDialog>

      {/* 锁定 / 发放 / 作废 / 重算 确认 */}
      <ConfirmDialog
        open={action?.kind === "confirm"}
        onOpenChange={(v) => !v && setAction(null)}
        title="锁定该结算单？"
        description="锁定后提成金额按当前计算冻结，后续订单改动或退款不再影响这一单。"
        confirmLabel="锁定"
        pending={pending}
        onConfirm={() => {
          const target = action?.period;
          if (!target) return;
          void run(() => confirmCommissionPeriod({ id: target.id }), "结算单已锁定");
        }}
      />
      <ConfirmDialog
        open={action?.kind === "paid"}
        onOpenChange={(v) => !v && setAction(null)}
        title="标记为已发放？"
        description="标记后该单不可再重算，如需修改只能作废后重新生成。"
        confirmLabel="标记已发放"
        pending={pending}
        onConfirm={() => {
          const target = action?.period;
          if (!target) return;
          void run(() => markCommissionPeriodPaid({ id: target.id }), "已标记为已发放");
        }}
      />
      <ConfirmDialog
        open={action?.kind === "reset"}
        onOpenChange={(v) => !v && setAction(null)}
        title="按当前计算重算该结算单？"
        description="会用当前计算结果覆盖快照并回到草稿状态。"
        confirmLabel="重算"
        pending={pending}
        onConfirm={() => {
          const target = action?.period;
          if (!target) return;
          void run(() => resetCommissionPeriod({ id: target.id }), "已按当前计算重算");
        }}
      />

      {/* 作废需填原因 */}
      <PromptDialog
        open={action?.kind === "void"}
        onOpenChange={(v) => !v && setAction(null)}
        title="作废该结算单？"
        description="作废后该单不再计入发放，可重新生成一份。"
        label="作废原因"
        placeholder="如：金额计算有误，重新核对"
        submitLabel="确认作废"
        maxLength={200}
        onSubmit={async (reason) => {
          const target = action?.period;
          if (!target) return { ok: false, error: "结算单不存在" };
          const r = await voidCommissionPeriod({ id: target.id, reason });
          if (!r.ok) return { ok: false, error: r.error };
          toast.success("结算单已作废");
          setAction(null);
          onReload();
          return { ok: true };
        }}
      />

      {/* 删除草稿结算单（不可恢复） */}
      <ConfirmDialog
        open={action?.kind === "delete"}
        onOpenChange={(v) => !v && setAction(null)}
        title="删除该草稿结算单？"
        description="删除后不可恢复；若要保留这笔提成记录，请改为锁定后作废。"
        confirmLabel="确认删除"
        tone="destructive"
        pending={pending}
        onConfirm={() => {
          const target = action?.period;
          if (!target) return;
          void run(() => deleteCommissionPeriod({ id: target.id }), "草稿结算单已删除");
        }}
      />
    </>
  );
}
