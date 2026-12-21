"use client";

import { useEffect, useState, useTransition } from "react";
import { ListRestart, X, PauseCircle, ClipboardList, Trash2 } from "lucide-react";
import { Catalog, type PosCatalog } from "./catalog";
import { CartPanel } from "./cart-panel";
import { Settlement } from "./settlement";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { usePosCart } from "@/stores/pos-cart";
import {
  listPendingOrders,
  getPendingOrder,
  createPendingOrder,
  cancelPendingOrder,
} from "@/app/(app)/pos/actions";
import type { PendingOrderView } from "@/app/(app)/pos/actions";

function formatPendingTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return sameDay ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

const SOURCE_LABEL: Record<PendingOrderView["source"], string> = {
  HOLD: "挂单",
  APPOINTMENT: "预约",
};

export function PosPage({ catalog }: { catalog: PosCatalog }) {
  const loadPendingOrder = usePosCart((s) => s.loadPendingOrder);
  const clearPendingOrder = usePosCart((s) => s.clearPendingOrder);
  const pendingOrderNo = usePosCart((s) => s.pendingOrderNo);

  const items = usePosCart((s) => s.items);
  const member = usePosCart((s) => s.member);
  const clear = usePosCart((s) => s.clear);

  const [pendingOpen, setPendingOpen] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingOrderView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [holding, startHold] = useTransition();

  const reloadPending = () => {
    listPendingOrders()
      .then(setPendingOrders)
      .catch(() => setPendingOrders([]));
  };

  useEffect(() => {
    if (!pendingOpen) return;
    reloadPending();
  }, [pendingOpen]);

  const handleLoadPending = async (order: PendingOrderView) => {
    setLoading(true);
    try {
      const data = await getPendingOrder(order.id);
      loadPendingOrder({
        orderId: order.id,
        orderNo: data.orderNo,
        member: data.member,
        items: data.items.map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          unitPriceCents: i.unitPriceCents,
          quantity: i.quantity,
          ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
          ...(i.stock != null ? { stock: i.stock } : {}),
          ...(i.staffId ? { staffId: i.staffId } : {}),
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        })),
      });
      setPendingOpen(false);
      if (data.outOfStockLines.length > 0) {
        toast.warning(
          `待结算单 ${data.orderNo} 中有 ${data.outOfStockLines.length} 个商品库存不足，请调整后结算`
        );
      } else {
        toast.success(`已载入待结算单 ${data.orderNo}`);
      }
    } catch (e) {
      console.error(e);
      toast.error("载入待结算单失败");
    } finally {
      setLoading(false);
    }
  };

  // 挂单 = 创建 PENDING 订单：不扣库存、不收款
  const handleHold = () => {
    if (items.length === 0) {
      toast.error("购物车为空，无法挂单");
      return;
    }
    startHold(async () => {
      const r = await createPendingOrder({
        memberId: member?.id ?? null,
        items: items.map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          // 改原价后的金额作为本次原价快照
          unitPriceCents: i.customUnitPriceCents ?? i.unitPriceCents,
          quantity: i.quantity,
          discount: i.discount,
          ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
          ...(i.manualDiscount != null ? { manualDiscount: i.manualDiscount } : {}),
          ...(i.finalPriceCents != null ? { finalPriceCents: i.finalPriceCents } : {}),
          ...(i.staffId ? { staffId: i.staffId } : {}),
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        })),
      });
      if (r.ok) {
        toast.success(`已挂单 ${r.data.orderNo}`);
        clear();
        reloadPending();
      } else {
        toast.error(r.error);
      }
    });
  };

  const handleCancelPending = async (order: PendingOrderView) => {
    if (!window.confirm(`确认取消待结算单 ${order.orderNo}？取消后不可恢复。`)) return;
    const r = await cancelPendingOrder(order.id);
    if (r.ok) {
      toast.success(`已取消待结算单 ${order.orderNo}`);
      setPendingOrders((prev) => prev?.filter((o) => o.id !== order.id) ?? prev);
    } else {
      toast.error(r.error);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* 标题栏 + 挂单/待结算入口（同一个待结算模型） */}
      <div className="mb-3 flex shrink-0 items-center justify-between">
        <div className="flex items-center gap-3">
          {pendingOrderNo && (
            <span className="flex items-center gap-1.5 rounded-lg bg-warning/15 px-2.5 py-1 text-caption font-medium text-warning">
              <ListRestart className="h-3.5 w-3.5" />
              结算中：待结算单 {pendingOrderNo}
              <button
                onClick={clearPendingOrder}
                className="ml-1 text-warning/70 hover:text-warning"
                title="取消载入"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleHold}
            disabled={holding || loading || items.length === 0 || !!pendingOrderNo}
            title={pendingOrderNo ? "待结算单请直接结算，不能再次挂单" : "暂存当前购物车，不产生库存与收款"}
          >
            <PauseCircle className="h-3.5 w-3.5" />
            挂单
          </Button>

          {/* 待结算列表：挂单 + 预约签到统一入口 */}
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPendingOpen((v) => !v)}
              disabled={loading}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              待结算
              {pendingOrders && pendingOrders.length > 0 && (
                <span className="ml-1 rounded-full bg-warning/15 px-1.5 text-[10px] font-semibold text-warning">
                  {pendingOrders.length}
                </span>
              )}
            </Button>

            {pendingOpen && (
              <div className="absolute right-0 z-30 mt-1 w-96 space-y-1 rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover">
                {pendingOrders === null ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    加载中…
                  </div>
                ) : pendingOrders.length === 0 ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    暂无待结算单
                  </div>
                ) : (
                  pendingOrders.map((o) => (
                    <div
                      key={o.id}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-secondary"
                    >
                      <button
                        onClick={() => handleLoadPending(o)}
                        disabled={loading}
                        className="min-w-0 flex-1 text-left"
                        title="取单结算"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-body font-medium text-info">
                            {o.orderNo}
                          </span>
                          <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {SOURCE_LABEL[o.source]}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatPendingTime(o.createdAt)}
                          </span>
                        </div>
                        <div className="truncate text-caption text-muted-foreground">
                          {o.memberName ?? "散客"}
                          {o.memberPhone ? ` · ${o.memberPhone}` : ""}
                          {` · ${o.itemCount} 件`}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="tabular text-body font-semibold">
                          ¥{o.totalAmount.toFixed(2)}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-destructive"
                          title="取消待结算单"
                          onClick={() => handleCancelPending(o)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 已选清单与选择服务按 1:1 弹性分配，结算栏定宽 320；窄屏（<1280）退化为单列堆叠。
          行高锁死为容器高度，列内容各自内部滚动，避免任一列把整页撑高。 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_320px] xl:grid-rows-1">
        <div className="flex h-full min-h-0 flex-col rounded-2xl border border-border/60 bg-card p-4">
          <CartPanel />
        </div>
        <div className="flex h-full min-h-0 flex-col rounded-2xl border border-border/60 bg-card p-4">
          <Catalog catalog={catalog} />
        </div>
        <div className="h-full min-h-0">
          <Settlement />
        </div>
      </div>
    </div>
  );
}
