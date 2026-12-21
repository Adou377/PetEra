"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Search, Undo2, ReceiptText, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { formatCents } from "@/lib/format";
import { Th, Td } from "@/components/ui/table";
import { ordersToCsv, downloadCsv, nowStamp, fmtDateTime } from "@/lib/export-csv";
import {
  listOrders,
  getOrderDetail,
  getOrderReceipt,
  refundOrder,
  cancelPendingOrder,
} from "@/app/(app)/orders/actions";
import type {
  OrderView,
  OrderDetailView,
  OrderItemView,
  OrderReceipt,
  ConvertOrderToMemberData,
} from "@/app/(app)/orders/actions";
import { ReceiptDialog } from "./receipt-dialog";
import { ConvertMemberDialog } from "./convert-member-dialog";

type StatusFilter = "ALL" | "PENDING" | "PAID" | "REFUNDED" | "CANCELLED";

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "ALL", label: "全部" },
  { key: "PENDING", label: "待结算" },
  { key: "PAID", label: "已支付" },
  { key: "REFUNDED", label: "已退款" },
  { key: "CANCELLED", label: "已取消" },
];

const METHOD_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  BALANCE: "余额",
  DEPOSIT: "押金",
};

const ITEM_KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "套餐核销",
  PACKAGE: "套餐购买",
};

export function OrdersPage() {
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ orders: OrderView[]; total: number } | null>(null);
  const searchParams = useSearchParams();
  // 支持通过 ?order=<id> 深链打开（全局搜索结果跳转用）：渲染期读取，避免 effect 内 setState
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("order"));
  const [refreshKey, setRefreshKey] = useState(0);
  const [pageSize, setPageSize] = usePageSize();
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const list = await listOrders({
        status,
        keyword: keyword || undefined,
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      // 退款等操作可能让当前页超出总页数，收敛到最后一页后重新拉取
      const lastPage = Math.max(1, Math.ceil(list.total / pageSize));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setData(list);
    });
  }, [status, keyword, page, pageSize]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // 打开后清理 URL 中的 order 参数（仅 replaceState，不触发 setState）
  useEffect(() => {
    if (!searchParams.get("order")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("order");
    const qs = params.toString();
    window.history.replaceState({}, "", qs ? `/orders?${qs}` : "/orders");
  }, [searchParams]);

  // 搜索总是从第一页开始；页码已在第一页时直接重新拉取
  const handleKeyword = () => {
    if (page !== 1) setPage(1);
    else load();
  };

  // P1-F：导出当前筛选的订单流水 CSV（最多 1000 条）
  const exportCsv = async () => {
    toast.loading("正在导出…", { id: "export-orders" });
    try {
      const list = await listOrders({ status, keyword: keyword || undefined, take: 1000 });
      const rows = list.orders.map((o) => ({
        orderNo: o.orderNo,
        createdAt: fmtDateTime(o.createdAt),
        memberName: o.memberName,
        memberPhone: o.memberPhone,
        actualAmount: o.actualAmount,
        discountAmount: o.discountAmount,
        paymentMethods: o.paymentMethods,
        staffName: o.staffName,
        status: o.status,
      }));
      downloadCsv(`订单流水_${nowStamp()}.csv`, ordersToCsv(rows));
      toast.success(`已导出 ${rows.length} 条订单`, { id: "export-orders" });
    } catch {
      toast.error("导出失败", { id: "export-orders" });
    }
  };

  return (
    <ListPageShell>
      <ListPageHeader>
        <ListPageToolbar>
          <Tabs
            value={status}
            onValueChange={(v) => {
              setStatus(v as StatusFilter);
              setPage(1);
            }}
          >
            <TabsList>
              {STATUS_FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key}>
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setPage(1);
                }}
                onKeyDown={(e) => e.key === "Enter" && handleKeyword()}
                placeholder="单号 / 会员姓名 / 手机号"
                className="h-9 w-64 rounded-lg border border-input bg-card pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <Button variant="outline" size="sm" onClick={handleKeyword}>
              <Search className="h-4 w-4" />
              搜索
            </Button>
            <Button variant="outline" size="sm" onClick={() => void exportCsv()}>
              <Download className="h-4 w-4" />
              导出 CSV
            </Button>
          </div>
        </ListPageToolbar>
      </ListPageHeader>

      <DataTableShell>
        <DataTableBody>
          {data === null ? (
            <DataTableState>加载中…</DataTableState>
          ) : data.orders.length === 0 ? (
            <DataTableState>
              <div className="mb-1 text-4xl">🧾</div>
              <p>没有符合条件的订单</p>
            </DataTableState>
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border/60">
                  <Th>订单号</Th>
                  <Th>会员</Th>
                  <Th>项目</Th>
                  <Th className="text-right">实付</Th>
                  <Th>支付</Th>
                  <Th>状态</Th>
                  <Th className="text-right">时间</Th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => setSelectedId(o.id)}
                    className="cursor-pointer border-b border-border/40 last:border-0 hover:bg-secondary/40"
                  >
                    <Td className="text-info">{o.orderNo}</Td>
                    <Td>
                      <div className="font-medium">{o.memberName ?? "散客"}</div>
                      {o.memberPhone && (
                        <div className="text-caption text-muted-foreground">{o.memberPhone}</div>
                      )}
                    </Td>
                    <Td>
                      <div className="text-body">{o.itemCount} 项</div>
                      <div className="text-caption text-muted-foreground">
                        {o.staffName ? `${o.staffName} 收银` : "—"}
                      </div>
                    </Td>
                    <Td className="tabular text-right font-semibold">
                      <div>¥{o.actualAmount.toFixed(2)}</div>
                      {o.refundedAmount > 0 && (
                        <div className="text-caption font-normal text-destructive">
                          已退 ¥{o.refundedAmount.toFixed(2)}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {o.paymentMethods.length === 0 ? (
                          <span className="text-caption text-muted-foreground">—</span>
                        ) : (
                          o.paymentMethods.map((m) => (
                            <Badge key={m} variant="secondary" className="rounded-md">
                              {METHOD_LABEL[m] ?? m}
                            </Badge>
                          ))
                        )}
                      </div>
                    </Td>
                    <Td>
                      <StatusBadge status={o.status} />
                    </Td>
                    <Td className="tabular text-right text-caption text-muted-foreground">
                      {new Date(o.createdAt).toLocaleString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </DataTableBody>

        <DataTableFooter>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            unit="笔订单"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </DataTableFooter>
      </DataTableShell>

      <OrderDetailSheet
        orderId={selectedId}
        onOpenChange={(v) => !v && setSelectedId(null)}
        onRefunded={() => setRefreshKey((k) => k + 1)}
      />
    </ListPageShell>
  );
}

function StatusBadge({ status }: { status: OrderView["status"] }) {
  const map = {
    PENDING: { label: "待结算", cls: "bg-warning/15 text-warning" },
    PAID: { label: "已支付", cls: "bg-success/10 text-success" },
    REFUNDED: { label: "已退款", cls: "bg-secondary text-muted-foreground" },
    CANCELLED: { label: "已取消", cls: "bg-secondary text-muted-foreground" },
  } as const;
  const m = map[status];
  return <Badge className={cn("rounded-md", m.cls)}>{m.label}</Badge>;
}

function OrderDetailSheet({
  orderId,
  onOpenChange,
  onRefunded,
}: {
  orderId: string | null;
  onOpenChange: (v: boolean) => void;
  onRefunded: () => void;
}) {
  const [detail, setDetail] = useState<OrderDetailView | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [detailVersion, setDetailVersion] = useState(0);
  const [refundOpen, setRefundOpen] = useState(false);
  // P0-1：电子小票（可重复查看历史订单的小票快照）
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  // 散客订单转会员
  const [convertOpen, setConvertOpen] = useState(false);
  // 取消待结算单的二次确认
  const [cancelPendingOpen, setCancelPendingOpen] = useState(false);

  // 转会员成功：更新详情中的会员信息并刷新列表
  const handleConverted = (data: ConvertOrderToMemberData) => {
    setDetail((d) =>
      d && d.id === data.orderId
        ? { ...d, memberName: data.memberName, memberPhone: data.memberPhone }
        : d
    );
    setReceipt((r) => (r ? data.receipt : r));
    onRefunded();
  };

  // 仅在异步回调中 setState，避免在 effect 体内同步 setState 引发级联渲染
  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    getOrderDetail(orderId).then((d) => {
      if (cancelled) return;
      setDetail(d);
      setLoadedFor(orderId);
    }).catch(() => {
      if (cancelled) return;
      setDetail(null);
      setLoadedFor(orderId);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId, detailVersion]);

  // 加载中 = 已打开但尚未加载到当前订单数据
  const loading = orderId !== null && loadedFor !== orderId;

  const openReceipt = async () => {
    if (!detail) return;
    try {
      const r = await getOrderReceipt(detail.id);
      setReceipt(r);
      setReceiptOpen(true);
    } catch {
      toast.error("小票加载失败");
    }
  };

  // 取消待结算单：二次确认通过后执行
  const confirmCancelPending = async () => {
    if (!detail) return;
    setCancelPendingOpen(false);
    const r = await cancelPendingOrder(detail.id);
    if (r.ok) {
      toast.success("待结算单已取消");
      onRefunded();
      onOpenChange(false);
    } else {
      toast.error(r.error);
    }
  };

  return (
    <>
      <Sheet open={orderId !== null} onOpenChange={onOpenChange}>
        <SheetContent size="lg">
          <SheetHeader className="flex-row items-center justify-between gap-2 border-b border-border/60 px-6 py-4 pr-14">
            <SheetTitle className="min-w-0">
              {detail ? (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-info">{detail.orderNo}</span>
                  <StatusBadge status={detail.status} />
                </span>
              ) : (
                "订单详情"
              )}
            </SheetTitle>
            {detail && !loading && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void openReceipt()}
              >
                <ReceiptText className="h-3.5 w-3.5" />
                电子小票
              </Button>
            )}
          </SheetHeader>

          {loading || !detail ? (
            <div className="p-6 text-caption text-muted-foreground">加载中…</div>
          ) : (
            <div className="space-y-5 p-6">
              {/* 基础信息 */}
              <div className="grid grid-cols-2 gap-y-3 rounded-xl border border-border/40 bg-card p-4 text-body">
                <Info label="会员" value={detail.memberName ?? "散客"} />
                <Info label="收银" value={detail.staffName ?? "—"} />
                <Info label="下单时间" value={formatTime(detail.createdAt)} />
                <Info
                  label="原价"
                  value={`¥${detail.totalAmount.toFixed(2)}`}
                />
                <Info
                  label="优惠"
                  value={
                    detail.discountAmount > 0
                      ? `-¥${detail.discountAmount.toFixed(2)}`
                      : "—"
                  }
                />
                <Info
                  label="实付"
                  value={`¥${detail.actualAmount.toFixed(2)}`}
                  accent
                />
                {detail.remark && <Info label="备注" value={detail.remark} full />}
              </div>

              {/* 订单明细 */}
              <div>
                <div className="mb-2 text-label text-muted-foreground">订单明细</div>
                <div className="space-y-2">
                  {detail.items.map((i) => {
                    const hasRefund = i.refundedAmount > 0 || i.refundedQuantity > 0;
                    const paidDiffers = Math.abs(i.paidAmount - i.subtotal) >= 0.005;
                    return (
                      <div
                        key={i.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border/40 bg-card px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-body font-medium">{i.name}</div>
                          <div className="text-caption text-muted-foreground">
                            {ITEM_KIND_LABEL[i.kind] ?? i.kind}
                            {i.redeemKind
                              ? ` · 核销${ITEM_KIND_LABEL[i.redeemKind] ?? i.redeemKind}`
                              : ""}{" "}
                            × {i.quantity}
                            {i.refundedQuantity > 0 || i.refundedAmount > 0
                              ? ` · 已退 ${i.refundedQuantity} 件 / ¥${i.refundedAmount.toFixed(2)}`
                              : ""}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="tabular text-body font-medium">
                            ¥{i.subtotal.toFixed(2)}
                          </div>
                          {paidDiffers && (
                            <div className="tabular text-caption text-muted-foreground">
                              行实付 ¥{i.paidAmount.toFixed(2)}
                            </div>
                          )}
                          {hasRefund && i.paidAmount - i.refundedAmount > 0 && (
                            <div className="tabular text-caption text-destructive">
                              可退 ¥{Math.max(0, i.paidAmount - i.refundedAmount).toFixed(2)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 支付记录 */}
              <div>
                <div className="mb-2 text-label text-muted-foreground">支付记录</div>
                <div className="space-y-2">
                  {detail.payments.length === 0 ? (
                    <div className="text-caption text-muted-foreground">无支付记录</div>
                  ) : (
                    detail.payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-border/40 bg-card px-3 py-2"
                      >
                        <span className="text-body">
                          {METHOD_LABEL[p.method] ?? p.method}
                        </span>
                        <span className="tabular text-body font-medium">
                          ¥{p.amount.toFixed(2)}
                          <span className="ml-2 text-caption text-muted-foreground">
                            {p.status === "SUCCESS" ? "成功" : p.status === "REFUNDED" ? "已退" : p.status}
                          </span>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* 退款记录（行级） */}
              {detail.refunds.length > 0 && (
                <div>
                  <div className="mb-2 text-label text-muted-foreground">退款记录</div>
                  <div className="space-y-2">
                    {detail.refunds.map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="tabular text-body font-medium text-destructive">
                            -¥{r.amount.toFixed(2)}
                          </span>
                          <span className="text-caption text-muted-foreground">
                            {formatTime(r.createdAt)}
                            {r.staffName ? ` · ${r.staffName}` : ""}
                          </span>
                        </div>
                        <div className="mt-1 space-y-0.5 text-caption text-muted-foreground">
                          {r.items.map((ri) => (
                            <div key={ri.id} className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate">
                                {ri.name}
                                {ri.quantity > 0 ? ` × ${ri.quantity}` : ""}
                              </span>
                              <span className="tabular shrink-0">¥{ri.amount.toFixed(2)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-1.5 text-caption text-muted-foreground">
                          退回余额 ¥{r.balanceRefundAmount.toFixed(2)}
                          {r.externalRefundAmount > 0
                            ? ` · 线下退还 ¥${r.externalRefundAmount.toFixed(2)}`
                            : ""}
                          {r.reason ? ` · ${r.reason}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 待结算订单：取消（PENDING → CANCELLED，无库存 / 资金副作用） */}
              {detail.status === "PENDING" && (
                <div className="rounded-xl border border-warning/30 bg-warning/5 p-4">
                  <div className="text-body font-medium">待结算订单</div>
                  <p className="mt-1 text-caption text-muted-foreground">
                    该订单尚未收款。可在收银台取单结算，或在此取消；取消后订单标记为「已取消」，不产生库存与资金副作用。
                  </p>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="mt-3"
                    onClick={() => setCancelPendingOpen(true)}
                  >
                    <X className="h-4 w-4" />
                    取消待结算单
                  </Button>
                </div>
              )}

              {/* 散客已结算订单：转为会员（补建 / 关联会员档案并绑定本单） */}
              {detail.status === "PAID" && !detail.memberName && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-soft/40 p-4">
                  <div>
                    <div className="text-body font-medium">散客订单</div>
                    <div className="mt-0.5 text-caption text-muted-foreground">
                      补建会员档案并关联本单，方便后续复购与储值；手机号已是会员则直接关联
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="shrink-0"
                    onClick={() => setConvertOpen(true)}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    转为会员
                  </Button>
                </div>
              )}

              {/* 退款区 */}
              {detail.status === "PAID" && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-body font-medium text-destructive">退款 / 退货</div>
                      <div className="mt-0.5 text-caption text-muted-foreground">
                        按明细行退款：可只退洗护 / 只退商品；商品按退款数量精确回库；储值 / 押金抵充部分按比例退回余额，其余由店员线下退还；整单退完才恢复券、作废套餐
                      </div>
                    </div>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setRefundOpen(true)}
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      发起退款
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <RefundDialog
        open={refundOpen}
        detail={detail}
        onOpenChange={setRefundOpen}
        onRefunded={() => {
          setRefundOpen(false);
          // 刷新当前详情（行已退金额 / 退款记录）与列表
          setDetailVersion((v) => v + 1);
          onRefunded();
        }}
      />

      <ReceiptDialog
        open={receiptOpen}
        receipt={receipt}
        orderId={detail?.id}
        onOpenChange={setReceiptOpen}
        onConverted={handleConverted}
      />

      {detail && !detail.memberName && detail.status === "PAID" && (
        <ConvertMemberDialog
          open={convertOpen}
          orderId={detail.id}
          orderNo={detail.orderNo}
          onOpenChange={setConvertOpen}
          onConverted={handleConverted}
        />
      )}

      {/* 取消待结算单 */}
      <ConfirmDialog
        open={cancelPendingOpen}
        onOpenChange={(open) => setCancelPendingOpen(open)}
        title={`取消待结算单 ${detail?.orderNo ?? ""}？`}
        description="取消后该单据不可恢复，但不产生库存与资金变动。"
        confirmLabel="取消该单"
        tone="destructive"
        onConfirm={() => void confirmCancelPending()}
      />
    </>
  );
}

function RefundDialog({
  open,
  detail,
  onOpenChange,
  onRefunded,
}: {
  open: boolean;
  detail: OrderDetailView | null;
  onOpenChange: (v: boolean) => void;
  onRefunded: () => void;
}) {
  // 选中明细 -> 退款数量 / 退款金额（元，文本输入）
  const [selected, setSelected] = useState<
    Record<string, { quantity: string; amount: string }>
  >({});
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  // 打开 / 切换订单时重置（渲染期调整状态，避免 effect 内同步 setState 引发级联渲染）
  const resetKey = `${open ? "1" : "0"}:${detail?.id ?? ""}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setSelected({});
    setReason("");
  }

  if (!detail) return null;

  const rows = detail.items.map((it) => {
    const remainingQty = Math.max(0, it.quantity - it.refundedQuantity);
    const remainingCents = Math.max(
      0,
      Math.round(it.paidAmount * 100) - Math.round(it.refundedAmount * 100)
    );
    return { it, remainingQty, remainingCents };
  });
  const refundableRows = rows.filter(
    (r) => r.remainingQty > 0 || r.remainingCents > 0
  );

  const toggle = (it: OrderItemView, remainingQty: number, remainingCents: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[it.id]) {
        delete next[it.id];
      } else {
        next[it.id] = {
          quantity: String(remainingQty),
          amount: formatCents(remainingCents),
        };
      }
      return next;
    });
  };

  const updateField = (id: string, field: "quantity" | "amount", value: string) => {
    setSelected((prev) =>
      prev[id] ? { ...prev, [id]: { ...prev[id], [field]: value } } : prev
    );
  };

  const submit = () => {
    const items = Object.entries(selected)
      .map(([orderItemId, v]) => ({
        orderItemId,
        quantity: Math.max(0, Math.floor(Number(v.quantity) || 0)),
        refundCents: Math.max(0, Math.round((parseFloat(v.amount) || 0) * 100)),
      }))
      .filter((i) => i.quantity > 0 || i.refundCents > 0);
    if (items.length === 0)
      return toast.error("请选择要退款的明细并填写退款数量或金额");

    startTransition(async () => {
      const r = await refundOrder({
        orderId: detail.id,
        items,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (r.ok) {
        toast.success(
          `已退款 ¥${formatCents(r.data.refundCents)}` +
            (r.data.fullyRefunded ? "，订单已全额退款" : "") +
            (r.data.balanceRefundCents > 0
              ? `（退回余额 ¥${formatCents(r.data.balanceRefundCents)}）`
              : "")
        );
        onRefunded();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle hint="勾选要退的明细行，可单独退洗护或只退商品；商品按退款数量精确回库，储值/押金抵充部分按比例退回余额">
            退款 · {detail.orderNo}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-2">
            <Label>选择退款明细</Label>
            {refundableRows.length === 0 ? (
              <div className="rounded-lg bg-secondary/60 px-3 py-2 text-caption text-muted-foreground">
                该订单明细已全部退完
              </div>
            ) : (
              <div className="space-y-2">
                {rows.map(({ it, remainingQty, remainingCents }) => {
                  const disabled = remainingQty === 0 && remainingCents === 0;
                  const sel = selected[it.id];
                  return (
                    <div
                      key={it.id}
                      className={cn(
                        "rounded-xl border px-3 py-2.5",
                        sel
                          ? "border-destructive/40 bg-destructive/5"
                          : "border-border/40 bg-card",
                        disabled && "opacity-50"
                      )}
                    >
                      <label
                        className={cn(
                          "flex items-center justify-between gap-2",
                          !disabled && "cursor-pointer"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!!sel}
                            disabled={disabled}
                            onChange={() => toggle(it, remainingQty, remainingCents)}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-body font-medium">
                              {it.name}
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              实付 ¥{it.paidAmount.toFixed(2)} · 已退 ¥
                              {it.refundedAmount.toFixed(2)}
                              {remainingQty > 0 ? ` · 可退 ${remainingQty} 件` : ""}
                            </span>
                          </span>
                        </span>
                      </label>
                      {sel && (
                        <div className="mt-2 grid grid-cols-2 gap-2 pl-5">
                          <div>
                            <Label className="text-caption">
                              退款数量（最多 {remainingQty}）
                            </Label>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={remainingQty}
                              step={1}
                              value={sel.quantity}
                              onChange={(e) =>
                                updateField(it.id, "quantity", e.target.value)
                              }
                              className="tabular h-8"
                            />
                          </div>
                          <div>
                            <Label className="text-caption">
                              退款金额（最多 ¥{formatCents(remainingCents)}）
                            </Label>
                            <Input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              max={remainingCents / 100}
                              step={0.01}
                              value={sel.amount}
                              onChange={(e) =>
                                updateField(it.id, "amount", e.target.value)
                              }
                              className="tabular h-8"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <Label>退款原因（选填）</Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="如：洗护损伤协商退款 / 商品未拆封退回"
            />
          </div>

          <p className="text-caption text-muted-foreground">
            退款金额不超过所选行的实付余额；商品行按退款数量回库；储值 / 押金抵充部分按比例退回会员余额，其余由店员线下退还。
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={submit}
              disabled={pending || Object.keys(selected).length === 0}
            >
              <Undo2 className="h-4 w-4" />
              {pending ? "退款中…" : "确认退款"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Info({
  label,
  value,
  accent,
  full,
}: {
  label: string;
  value: string;
  accent?: boolean;
  full?: boolean;
}) {
  return (
    <div className={cn(full && "col-span-2")}>
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className={cn("tabular text-body", accent && "font-semibold text-primary-ink")}>
        {value}
      </div>
    </div>
  );
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

