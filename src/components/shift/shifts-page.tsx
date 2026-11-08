"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { ArrowLeft, Clock, Printer, Inbox, Power, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import {
  listShifts,
  getShift,
  closeShift,
} from "@/app/(app)/shifts/actions";
import type { ShiftSummary, ShiftDetail } from "@/app/(app)/shifts/actions";
import { useAuth } from "@/providers/auth-provider";
import { ReportSummary, printReport } from "@/components/shift/shift-dialog";
import { cn } from "@/lib/utils";

const yuan = (n: number) => `¥${n.toFixed(2)}`;

function fmtTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

type RangeKey = "today" | "7d" | "30d" | "all";

function rangeOf(key: RangeKey): { from?: Date; to?: Date } {
  if (key === "all") return {};
  const now = new Date();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const days = key === "today" ? 0 : key === "7d" ? 7 : 30;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return { from, to };
}

export function ShiftsPage() {
  const { user } = useAuth();
  const isBoss = user?.role === "BOSS";

  const [status, setStatus] = useState<"ALL" | "OPEN" | "CLOSED">("CLOSED");
  const [range, setRange] = useState<RangeKey>("7d");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ShiftSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<ShiftDetail | null>(null);
  const [pageSize, setPageSize] = usePageSize();
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const r = rangeOf(range);
      try {
        const data = await listShifts({
          ...(status !== "ALL" ? { status } : {}),
          ...(r.from ? { from: r.from.toISOString() } : {}),
          ...(r.to ? { to: r.to.toISOString() } : {}),
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        // 页码越界（如筛选后总数变少）自动收敛
        const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setList(data.shifts);
        setTotal(data.total);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "加载失败");
        setList([]);
        setTotal(0);
      }
    });
  }, [status, range, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <ListPageShell>
      <ListPageHeader>
        <ListPageToolbar>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={status}
              onValueChange={(v) => {
                setStatus(v as "ALL" | "OPEN" | "CLOSED");
                setPage(1);
              }}
            >
              <TabsList>
                {(
                  [
                    ["CLOSED", "已交班"],
                    ["OPEN", "进行中"],
                    ["ALL", "全部"],
                  ] as const
                ).map(([key, label]) => (
                  <TabsTrigger key={key} value={key}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Tabs
              value={range}
              onValueChange={(v) => {
                setRange(v as RangeKey);
                setPage(1);
              }}
            >
              <TabsList>
                {(
                  [
                    ["today", "今天"],
                    ["7d", "近 7 天"],
                    ["30d", "近 30 天"],
                    ["all", "全部"],
                  ] as const
                ).map(([key, label]) => (
                  <TabsTrigger key={key} value={key}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <Button
            variant="outline"
            onClick={() => (page !== 1 ? setPage(1) : load())}
          >
            <RefreshCw className="h-4 w-4" />
            刷新
          </Button>
        </ListPageToolbar>
      </ListPageHeader>

      {detail ? (
        <DetailView detail={detail} onBack={() => setDetail(null)} />
      ) : (
        <DataTableShell>
          <DataTableBody>
            {list === null ? (
              <DataTableState>加载中…</DataTableState>
            ) : list.length === 0 ? (
              <DataTableState>
                <Inbox className="h-8 w-8" />
                <span className="text-caption">暂无班次记录</span>
              </DataTableState>
            ) : (
              <div className="divide-y divide-border/50">
              {list.map((s) => {
                const sum =
                  s.cashSalesYuan +
                  s.wechatSalesYuan +
                  s.alipaySalesYuan +
                  s.balanceSalesYuan;
                return (
                  <button
                    key={s.id}
                    onClick={() =>
                      getShift(s.id)
                        .then(setDetail)
                        .catch((e) => toast.error(e.message))
                    }
                    className="grid w-full grid-cols-12 items-center gap-2 px-4 py-3 text-left hover:bg-secondary/40"
                  >
                    <div className="col-span-3 flex items-center gap-2">
                      <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <div>
                        <div className="text-body font-medium text-info">
                          {s.shiftNo}
                        </div>
                        {isBoss && (
                          <div className="text-[11px] text-muted-foreground">
                            {s.staffName}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="col-span-3 text-caption text-muted-foreground">
                      {fmtTime(s.openedAt)}
                      <br />
                      至 {s.closedAt ? fmtTime(s.closedAt) : "进行中"}
                    </div>
                    <div className="col-span-2 text-caption">
                      <span
                        className={cn(
                          "rounded-md px-1.5 py-0.5 text-[11px]",
                          s.status === "OPEN"
                            ? "bg-success/15 text-success"
                            : "bg-secondary text-muted-foreground"
                        )}
                      >
                        {s.status === "OPEN" ? "进行中" : "已交班"}
                      </span>
                      <div className="mt-1 text-muted-foreground">
                        {s.orderCount} 笔订单 · {s.holdCount} 挂单
                      </div>
                    </div>
                    <div className="col-span-2 text-caption">
                      {s.cashVarianceYuan != null && s.cashVarianceYuan !== 0 ? (
                        <span
                          className={cn(
                            "font-medium",
                            s.cashVarianceYuan > 0
                              ? "text-success"
                              : "text-destructive"
                          )}
                        >
                          {s.cashVarianceYuan > 0 ? "长款" : "短款"}{" "}
                          {yuan(Math.abs(s.cashVarianceYuan))}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">账实相符</span>
                      )}
                    </div>
                    <div className="col-span-2 text-right tabular text-body font-semibold">
                      {yuan(sum)}
                    </div>
                  </button>
                );
              })}
              </div>
            )}
          </DataTableBody>

          <DataTableFooter>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              unit="个班次"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </DataTableFooter>
        </DataTableShell>
      )}
    </ListPageShell>
  );
}

function DetailView({
  detail,
  onBack,
}: {
  detail: ShiftDetail;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const isBoss = user?.role === "BOSS";
  const canForceClose = detail.status === "OPEN" && isBoss && detail.staffId !== user?.id;
  const [forcing, setForcing] = useState(false);

  const forceClose = async () => {
    if (!window.confirm(`确认代 ${detail.staffName} 强制交班 ${detail.shiftNo}？`)) return;
    setForcing(true);
    const r = await closeShift({ shiftId: detail.id, closingFloatYuan: null });
    setForcing(false);
    if (r.ok) {
      toast.success(`已强制交班 ${r.data.shiftNo}`);
      onBack();
    } else {
      toast.error(r.error);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
            返回列表
          </Button>
          {detail.status === "CLOSED" ? (
            <Button variant="outline" size="sm" onClick={() => printReport(detail)}>
              <Printer className="h-3.5 w-3.5" />
              打印日结单
            </Button>
          ) : canForceClose ? (
            <Button variant="destructive" size="sm" onClick={forceClose} disabled={forcing}>
              <Power className="h-4 w-4" />
              {forcing ? "处理中…" : "强制交班"}
            </Button>
          ) : null}
        </div>
        <ReportSummary shift={detail} />
      </div>
      <div className="rounded-xl border border-border/60 bg-card">
        <div className="border-b border-border/60 px-4 py-2.5 text-body font-medium">
          本班订单（{detail.orders.length}）
        </div>
        <div className="max-h-[60vh] divide-y divide-border/40 overflow-y-auto">
          {detail.orders.length === 0 ? (
            <div className="py-12 text-center text-caption text-muted-foreground">
              本班无订单
            </div>
          ) : (
            detail.orders.map((o) => (
              <div key={o.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between text-caption">
                  <div>
                    <span className="tabular text-info">{o.orderNo}</span>
                    <span className="ml-2 text-muted-foreground">
                      {o.memberName ?? "散客"}
                    </span>
                  </div>
                  <span className="tabular text-body font-medium">
                    {yuan(o.actualAmountYuan)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {o.payments
                    .filter((p) => p.status === "SUCCESS")
                    .map((p, i) => (
                      <span
                        key={i}
                        className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground"
                      >
                        {methodLabel(p.method)} {yuan(p.amountYuan)}
                      </span>
                    ))}
                  {o.refundedAmountYuan > 0 && (
                    <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">
                      退款 {yuan(o.refundedAmountYuan)}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function methodLabel(m: string): string {
  return (
    { WECHAT: "微信", ALIPAY: "支付宝", CASH: "现金", BALANCE: "余额" } as Record<
      string,
      string
    >
  )[m] ?? m;
}
