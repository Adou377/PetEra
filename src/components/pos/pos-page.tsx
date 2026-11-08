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
  listHoldOrders,
  getHoldOrder,
  createHoldOrder,
  cancelHoldOrder,
  getPosConfig,
} from "@/app/(app)/pos/actions";
import type { PendingOrderView, HoldOrderView } from "@/app/(app)/pos/actions";
import { useAuth } from "@/providers/auth-provider";

function formatHoldTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return sameDay ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

export function PosPage({ catalog }: { catalog: PosCatalog }) {
  const { user } = useAuth();
  const loadPendingOrder = usePosCart((s) => s.loadPendingOrder);
  const clearPendingOrder = usePosCart((s) => s.clearPendingOrder);
  const pendingOrderNo = usePosCart((s) => s.pendingOrderNo);

  // 挂单相关 store 状态
  const items = usePosCart((s) => s.items);
  const member = usePosCart((s) => s.member);
  const waiveCents = usePosCart((s) => s.waiveCents);
  const holdNo = usePosCart((s) => s.holdNo);
  const clear = usePosCart((s) => s.clear);
  const loadHoldOrder = usePosCart((s) => s.loadHoldOrder);

  const [pendingOpen, setPendingOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingOrderView[] | null>(null);
  const [holds, setHolds] = useState<HoldOrderView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [holding, startHold] = useTransition();
  // 手动折扣/抹零权限：BOSS 恒可用；STAFF 取决于门店设置 allowManualDiscount
  const isBoss = user?.role === "BOSS";
  const [staffDiscountAllowed, setStaffDiscountAllowed] = useState(false);
  useEffect(() => {
    if (isBoss) return;
    let cancelled = false;
    getPosConfig()
      .then((c) => {
        if (!cancelled) setStaffDiscountAllowed(c.allowManualDiscount);
      })
      .catch(() => {
        if (!cancelled) setStaffDiscountAllowed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isBoss]);
  const discountAllowed = isBoss || staffDiscountAllowed;

  useEffect(() => {
    if (!pendingOpen) return;
    listPendingOrders()
      .then(setPendingOrders)
      .catch(() => setPendingOrders([]));
  }, [pendingOpen]);

  useEffect(() => {
    if (!holdOpen) return;
    listHoldOrders()
      .then(setHolds)
      .catch(() => setHolds([]));
  }, [holdOpen]);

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
          // P0-4：规格
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        })),
      });
      setPendingOpen(false);
      toast.success(`已载入待结算订单 ${data.orderNo}`);
    } catch (e) {
      console.error(e);
      toast.error("载入待结算订单失败");
    } finally {
      setLoading(false);
    }
  };

  // 挂单：仅快照购物车，不产生订单/库存副作用
  const handleHold = () => {
    if (items.length === 0) {
      toast.error("购物车为空，无法挂单");
      return;
    }
    if (pendingOrderNo) {
      toast.error("待结算订单请直接完成结算，不能挂单");
      return;
    }
    startHold(async () => {
      const r = await createHoldOrder({
        memberId: member?.id ?? null,
        waiveCents,
        items: items.map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          unitPriceCents: i.unitPriceCents,
          quantity: i.quantity,
          discount: i.discount,
          ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
          ...(i.manualDiscount != null
            ? { manualDiscount: i.manualDiscount }
            : {}),
          // P0-4：规格
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        })),
      });
      if (r.ok) {
        toast.success(`已挂单 ${r.data.holdNo}`);
        clear();
        setHoldOpen(false);
      } else {
        toast.error(r.error);
      }
    });
  };

  // 取单：购物车须为空；实时库存回填，缺货行提示
  const handleTakeHold = async (hold: HoldOrderView) => {
    if (items.length > 0 || pendingOrderNo) {
      toast.error("请先结算或清空当前购物车，再取单");
      return;
    }
    setLoading(true);
    try {
      const data = await getHoldOrder(hold.id);
      loadHoldOrder({
        holdId: data.id,
        holdNo: data.holdNo,
        member: data.member,
        waiveCents: data.waiveCents,
        items: data.items.map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          unitPriceCents: i.unitPriceCents,
          quantity: i.quantity,
          ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
          ...(i.stock != null ? { stock: i.stock } : {}),
          ...(i.manualDiscount != null
            ? { manualDiscount: i.manualDiscount }
            : {}),
          // P0-4：规格
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        })),
      });
      setHoldOpen(false);
      if (data.outOfStockLines.length > 0) {
        toast.warning(
          `挂单 ${data.holdNo} 中有 ${data.outOfStockLines.length} 个商品库存不足，请调整后结算`
        );
      } else {
        toast.success(`已取单 ${data.holdNo}`);
      }
    } catch (e) {
      console.error(e);
      toast.error("取单失败");
    } finally {
      setLoading(false);
    }
  };

  const handleCancelHold = async (hold: HoldOrderView) => {
    if (!window.confirm(`确认取消挂单 ${hold.holdNo}？取消后不可恢复。`)) return;
    const r = await cancelHoldOrder(hold.id);
    if (r.ok) {
      toast.success(`已取消挂单 ${r.data.holdNo}`);
      setHolds((prev) => prev?.filter((h) => h.id !== hold.id) ?? prev);
    } else {
      toast.error(r.error);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* 标题栏 + 挂单/待结算入口 */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          {pendingOrderNo && (
            <span className="flex items-center gap-1.5 rounded-lg bg-warning/15 px-2.5 py-1 text-caption font-medium text-warning">
              <ListRestart className="h-3.5 w-3.5" />
              结算中：待结算订单 {pendingOrderNo}
              <button
                onClick={clearPendingOrder}
                className="ml-1 text-warning/70 hover:text-warning"
                title="取消载入"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
          {holdNo && !pendingOrderNo && (
            <span className="flex items-center gap-1.5 rounded-lg bg-primary-soft px-2.5 py-1 text-caption font-medium text-primary">
              <PauseCircle className="h-3.5 w-3.5" />
              取单结算：{holdNo}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleHold}
            disabled={holding || loading || items.length === 0}
            title="暂存当前购物车，不产生订单"
          >
            <PauseCircle className="h-3.5 w-3.5" />
            挂单
          </Button>

          {/* 挂单列表 */}
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setHoldOpen((v) => !v)}
              disabled={loading}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              挂单列表
              {holds && holds.length > 0 && (
                <span className="ml-1 rounded-full bg-primary-soft px-1.5 text-[10px] font-semibold text-primary">
                  {holds.length}
                </span>
              )}
            </Button>
            {holdOpen && (
              <div className="absolute right-0 z-30 mt-1 w-96 space-y-1 rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover">
                {holds === null ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    加载中…
                  </div>
                ) : holds.length === 0 ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    暂无挂单
                  </div>
                ) : (
                  holds.map((h) => (
                    <div
                      key={h.id}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-secondary"
                    >
                      <button
                        onClick={() => handleTakeHold(h)}
                        disabled={loading}
                        className="min-w-0 flex-1 text-left"
                        title="取单"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-body font-medium text-info">
                            {h.holdNo}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatHoldTime(h.createdAt)}
                          </span>
                        </div>
                        <div className="truncate text-caption text-muted-foreground">
                          {h.memberName ?? "散客"}
                          {h.memberPhone ? ` · ${h.memberPhone}` : ""}
                          {` · ${h.itemCount} 件`}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="tabular text-body font-semibold">
                          ¥{((h.totalCents - h.waiveCents) / 100).toFixed(2)}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-destructive"
                          title="取消挂单"
                          onClick={() => handleCancelHold(h)}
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

          {/* 待结算订单 */}
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPendingOpen((v) => !v)}
              disabled={loading}
            >
              <ListRestart className="h-3.5 w-3.5" />
              待结算订单
              {pendingOrders && pendingOrders.length > 0 && (
                <span className="ml-1 rounded-full bg-warning/15 px-1.5 text-[10px] font-semibold text-warning">
                  {pendingOrders.length}
                </span>
              )}
            </Button>

            {pendingOpen && (
              <div className="absolute right-0 z-30 mt-1 w-80 space-y-1 rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover">
                {pendingOrders === null ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    加载中…
                  </div>
                ) : pendingOrders.length === 0 ? (
                  <div className="px-2 py-3 text-center text-caption text-muted-foreground">
                    暂无待结算订单
                  </div>
                ) : (
                  pendingOrders.map((o) => (
                    <button
                      key={o.id}
                      onClick={() => handleLoadPending(o)}
                      disabled={loading}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-secondary"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-body font-medium text-info">
                          {o.orderNo}
                        </div>
                        <div className="truncate text-caption text-muted-foreground">
                          {o.memberName ?? "散客"}
                          {o.memberPhone ? ` · ${o.memberPhone}` : ""}
                        </div>
                      </div>
                      <div className="tabular shrink-0 text-body font-semibold">
                        ¥{o.actualAmount.toFixed(2)}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 选择服务与已选清单按 1:1 弹性分配，结算栏定宽 320；窄屏（<1280）退化为单列堆叠，避免列被压扁 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_320px]">
        <div className="flex h-full flex-col rounded-2xl border border-border/60 bg-card p-4">
          <Catalog catalog={catalog} />
        </div>
        <div className="flex h-full flex-col rounded-2xl border border-border/60 bg-card p-4">
          <CartPanel discountAllowed={discountAllowed} />
        </div>
        <div className="h-full">
          <Settlement discountAllowed={discountAllowed} />
        </div>
      </div>
    </div>
  );
}
