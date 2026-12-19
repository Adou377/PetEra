// 订单模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/orders.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  OrderFilter,
  OrderListResult,
  OrderDetailView,
  OrderReceipt,
  OrderActionResult,
} from "@/lib/contract/orders";

export type {
  OrderView,
  OrderFilter,
  OrderListResult,
  OrderDetailView,
  OrderReceipt,
  OrderActionResult,
} from "@/lib/contract/orders";

export async function listOrders(
  filter: OrderFilter = {}
): Promise<OrderListResult> {
  return invoke<OrderListResult>(Channel.orderList, { filter });
}

export async function getOrderDetail(orderId: string): Promise<OrderDetailView> {
  return invoke<OrderDetailView>(Channel.orderDetail, { orderId });
}

// P0-1：电子小票（订单中心再次查看）
export async function getOrderReceipt(orderId: string): Promise<OrderReceipt> {
  return invoke<OrderReceipt>(Channel.orderReceipt, { orderId });
}

export async function refundOrder(
  orderId: string,
  refundCents: number,
  staffId: string
): Promise<OrderActionResult> {
  return invoke<OrderActionResult>(Channel.orderRefund, {
    orderId,
    refundCents,
    staffId,
  });
}

// 待结算订单取消（PENDING → CANCELLED）
export async function cancelPendingOrder(orderId: string): Promise<OrderActionResult> {
  return invoke<OrderActionResult>(Channel.orderCancelPending, { orderId });
}