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
  ConvertOrderToMemberInput,
  ConvertOrderToMemberResult,
  RefundOrderInput,
  RefundOrderResult,
} from "@/lib/contract/orders";

export type {
  OrderView,
  OrderFilter,
  OrderListResult,
  OrderDetailView,
  OrderReceipt,
  OrderItemView,
  OrderPaymentView,
  RefundRecordView,
  RefundOrderInput,
  RefundOrderResult,
  OrderActionResult,
  ConvertOrderToMemberInput,
  ConvertOrderToMemberData,
  ConvertOrderToMemberResult,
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

// 行级退款：按明细行退数量 / 金额（支持多次部分退款）
export async function refundOrder(input: RefundOrderInput): Promise<RefundOrderResult> {
  return invoke<RefundOrderResult>(Channel.orderRefund, input);
}

// 待结算订单取消（PENDING → CANCELLED）
export async function cancelPendingOrder(orderId: string): Promise<OrderActionResult> {
  return invoke<OrderActionResult>(Channel.orderCancelPending, { orderId });
}

// 散客已结算订单转会员：新建会员档案（或按手机号关联现有会员）并绑定订单
export async function convertOrderToMember(
  input: ConvertOrderToMemberInput
): Promise<ConvertOrderToMemberResult> {
  return invoke<ConvertOrderToMemberResult>(Channel.orderConvertToMember, input);
}