"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ListRestart, X, PauseCircle, ClipboardList, Trash2 } from "lucide-react";
import { Catalog, type PosCatalog } from "./catalog";
import { CartPanel } from "./cart-panel";
import { Settlement } from "./settlement";
import { resolveLoadPendingAction } from "./load-pending-policy";
import { toPendingLines } from "@/lib/pos-pending-lines";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
  BOARDING: "寄养",
};

export function PosPage({ catalog }: { catalog: PosCatalog }) {
  const loadPendingOrder = usePosCart((s) => s.loadPendingOrder);
  const clearPendingOrder = usePosCart((s) => s.clearPendingOrder);
  const pendingOrderNo = usePosCart((s) => s.pendingOrderNo);

  const items = usePosCart((s) => s.items);
  const member = usePosCart((s) => s.member);
  const boardingDrafts = usePosCart((s) => s.boardingDrafts);
  const clear = usePosCart((s) => s.clear);

  const [pendingOpen, setPendingOpen] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingOrderView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [holding, startHold] = useTransition();
  // 二次确认：载入待结算单（覆盖当前清单）/ 取消待结算单 / 取消载入
  const [loadConfirmTarget, setLoadConfirmTarget] = useState<PendingOrderView | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PendingOrderView | null>(null);
  const [unloadOpen, setUnloadOpen] = useState(false);

  // 请求序号：仅采纳最后一次响应，避免挂载/聚焦/轮询并发时旧结果覆盖新数量
  const reloadSeqRef = useRef(0);
  const reloadPending = useCallback(() => {
    const seq = ++reloadSeqRef.current;
    listPendingOrders()
      .then((orders) => {
        if (seq === reloadSeqRef.current) setPendingOrders(orders);
      })
      .catch(() => {
        if (seq === reloadSeqRef.current) setPendingOrders([]);
      });
  }, []);

  // 跨页「载入收银台」落点：目标页挂载后才消费暂存会员，避免未保存守卫取消时提前改状态
  const consumePendingBringMember = usePosCart((s) => s.consumePendingBringMember);
  const resetForMemberChange = usePosCart((s) => s.resetForMemberChange);
  useEffect(() => {
    const target = consumePendingBringMember();
    if (target) {
      resetForMemberChange(target);
      toast.success(`已载入会员 ${target.name}`);
    }
  }, [consumePendingBringMember, resetForMemberChange]);

  // 进入收银台即拉取待结算数量（不再等首次展开下拉），并在驻留期间保持同步：
  // 预约签到 / 寄养登记离店 / 订单中心取消等跨页面变更，回到窗口或轮询后会即时反映到角标
  useEffect(() => {
    reloadPending();
    const onFocus = () => reloadPending();
    const onVisibility = () => {
      if (document.visibilityState === "visible") reloadPending();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = setInterval(reloadPending, 15_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(timer);
    };
  }, [reloadPending]);

  // 展开下拉时取最新列表
  useEffect(() => {
    if (pendingOpen) reloadPending();
  }, [pendingOpen, reloadPending]);

  // 载入/结清/取消载入待结算单后同步角标（结清在该 store 字段归零时触发）
  useEffect(() => {
    reloadPending();
  }, [pendingOrderNo, reloadPending]);

  const loadPendingById = async (orderId: string) => {
    setLoading(true);
    try {
      const data = await getPendingOrder(orderId);
      loadPendingOrder({
        orderId,
        orderNo: data.orderNo,
        member: data.member,
        boardingInfo: data.boardingInfo,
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

  const handleLoadPending = (order: PendingOrderView) => {
    // 处置策略：能挂单就挂单（不丢单），否则沿用覆盖清空逻辑
    const action = resolveLoadPendingAction({
      hasMember: !!member,
      itemCount: items.length,
      pendingLoaded: !!pendingOrderNo,
    });
    if (action === "HOLD_THEN_LOAD") {
      void holdAndLoad(order);
      return;
    }
    if (action === "CONFIRM_OVERWRITE") {
      setLoadConfirmTarget(order);
      return;
    }
    void loadPendingById(order.id);
  };

  // 挂单当前清单后再载入目标待结算单：挂单不扣库存、不收款，原单可随时取回
  const holdAndLoad = async (order: PendingOrderView) => {
    setLoading(true);
    try {
      const r = await createPendingOrder({
        memberId: member?.id ?? null,
        items: toPendingLines(items),
        ...(boardingDrafts.length > 0
          ? {
              boardingDrafts: boardingDrafts.map((d) => ({
                boardingId: d.boardingId,
                actualCheckOutAt: d.actualCheckOutAt,
                discountCents: d.discountCents,
                extraFeeCents: d.extraFeeCents,
              })),
            }
          : {}),
      });
      if (!r.ok) {
        toast.error(`挂单失败：${r.error}`);
        return;
      }
      // 当前清单已落库为挂单，收银台清空后再载入目标单（挂单失败则保留原清单）
      clear();
      toast.success(`当前清单已挂单 ${r.data.orderNo}`);
      await loadPendingById(order.id);
      reloadPending();
    } catch (e) {
      console.error(e);
      toast.error("挂单失败，未载入待结算单");
    } finally {
      setLoading(false);
    }
  };

  const confirmLoadPending = async () => {
    const order = loadConfirmTarget;
    if (!order) return;
    setLoadConfirmTarget(null);
    await loadPendingById(order.id);
  };

  // 寄养登记后「跳转收银台结账」：挂载/被通知时自动载入对应待结算单
  const autoLoadOrderId = usePosCart((s) => s.autoLoadOrderId);
  const setAutoLoadOrderId = usePosCart((s) => s.setAutoLoadOrderId);
  const autoLoadedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoLoadOrderId || autoLoadedRef.current === autoLoadOrderId) return;
    autoLoadedRef.current = autoLoadOrderId;
    setAutoLoadOrderId(null);
    void loadPendingById(autoLoadOrderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoadOrderId]);

  // 挂单 = 创建 PENDING 订单：不扣库存、不收款
  const handleHold = () => {
    if (items.length === 0) {
      toast.error("购物车为空，无法挂单");
      return;
    }
    startHold(async () => {
      const r = await createPendingOrder({
        memberId: member?.id ?? null,
        items: toPendingLines(items),
        ...(boardingDrafts.length > 0
          ? {
              boardingDrafts: boardingDrafts.map((d) => ({
                boardingId: d.boardingId,
                actualCheckOutAt: d.actualCheckOutAt,
                discountCents: d.discountCents,
                extraFeeCents: d.extraFeeCents,
              })),
            }
          : {}),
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

  const confirmCancelPending = async () => {
    const order = cancelTarget;
    if (!order) return;
    setCancelTarget(null);
    const r = await cancelPendingOrder(order.id);
    if (r.ok) {
      toast.success(`已取消待结算单 ${order.orderNo}`);
      reloadPending();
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
              <Button variant="link" size="sm" iconOnly
                onClick={() => setUnloadOpen(true)}
                className="ml-1 text-warning/70 hover:text-warning"
                title="取消载入"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="md"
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
              size="md"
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
                      <Button variant="text" size="md" bareContent pressFeedback={false}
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
                          {o.boardingInfo
                            ? `${o.boardingInfo.petName} · ${o.boardingInfo.cageCode} 笼 · ${o.boardingInfo.days} 天`
                            : `${o.memberName ?? "散客"}${o.memberPhone ? ` · ${o.memberPhone}` : ""}`}
                          {` · ${o.itemCount} 件`}
                        </div>
                      </Button>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="tabular text-body font-semibold">
                          ¥{o.totalAmount.toFixed(2)}
                        </span>
                        <Button
                          variant="outline"
                          size="md" iconOnly
                          danger
                          title="取消待结算单"
                          aria-label="取消待结算单"
                          onClick={() => setCancelTarget(o)}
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

      {/* 载入待结算单：当前清单非空时覆盖前二次确认 */}
      <ConfirmDialog
        open={loadConfirmTarget !== null}
        onOpenChange={(open) => {
          if (!open) setLoadConfirmTarget(null);
        }}
        title={`载入待结算单 ${loadConfirmTarget?.orderNo ?? ""}？`}
        description={
          pendingOrderNo
            ? "当前收银台清单会被替换，已载入的待结算单仍保留在待结算列表。"
            : "载入将替换当前收银台清单，清单中的商品与寄养草稿会丢失。"
        }
        confirmLabel="覆盖并载入"
        tone="destructive"
        onConfirm={() => void confirmLoadPending()}
      />

      {/* 取消待结算单 */}
      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title={`取消待结算单 ${cancelTarget?.orderNo ?? ""}？`}
        description="取消后该单据不可恢复，但不产生库存与资金变动。"
        confirmLabel="取消该单"
        tone="destructive"
        onConfirm={() => void confirmCancelPending()}
      />

      {/* 取消载入：清空当前清单 */}
      <ConfirmDialog
        open={unloadOpen}
        onOpenChange={(open) => setUnloadOpen(open)}
        title="取消载入待结算单？"
        description="当前收银台清单会被清空，待结算单仍保留在待结算列表。"
        confirmLabel="取消载入"
        tone="destructive"
        onConfirm={() => {
          clearPendingOrder();
          setUnloadOpen(false);
        }}
      />
    </div>
  );
}
