// 订单模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type OrderStatus = "PENDING" | "PAID" | "REFUNDED" | "CANCELLED";

export type OrderView = {
  id: string;
  orderNo: string;
  memberName: string | null;
  memberPhone: string | null;
  staffName: string | null;
  status: OrderStatus;
  totalAmount: number;
  discountAmount: number;
  actualAmount: number;
  balanceAmount: number;
  // 累计已退金额（部分退款后仍为 PAID）
  refundedAmount: number;
  itemCount: number;
  paymentMethods: string[];
  createdAt: string;
};

export type OrderFilter = {
  status?: "PENDING" | "PAID" | "REFUNDED" | "CANCELLED" | "ALL";
  keyword?: string;
  skip?: number;
  take?: number;
};

export type OrderListResult = {
  orders: OrderView[];
  total: number;
};

export type OrderItemView = {
  id: string;
  kind: string;
  redeemKind: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  // 行实付（分摊整单优惠/券/抹零后的实际支付，行级退款可退上限）
  paidAmount: number;
  // 行级累计已退金额 / 数量
  refundedAmount: number;
  refundedQuantity: number;
};

// ============ 行级退款记录 ============

export type RefundRecordItemView = {
  id: string;
  name: string;
  quantity: number;
  amount: number;
};

export type RefundRecordView = {
  id: string;
  amount: number;
  // 退回会员余额的部分（储值 / 押金抵充）
  balanceRefundAmount: number;
  // 由店员线下退还的部分（现金 / 微信 / 支付宝）
  externalRefundAmount: number;
  reason: string | null;
  staffName: string | null;
  createdAt: string;
  items: RefundRecordItemView[];
};

// 行级退款入参：指定订单明细行，退数量（可为 0，仅退金额）与金额（分）
export type RefundLineInput = {
  orderItemId: string;
  quantity: number;
  refundCents: number;
};

export type RefundOrderInput = {
  orderId: string;
  items: RefundLineInput[];
  reason?: string;
};

export type RefundOrderData = {
  refundCents: number;
  balanceRefundCents: number;
  externalRefundCents: number;
  fullyRefunded: boolean;
};

export type RefundOrderResult =
  | { ok: true; data: RefundOrderData }
  | { ok: false; error: string };

export type OrderPaymentView = {
  id: string;
  method: string;
  amount: number;
  status: string;
};

export type OrderDetailView = OrderView & {
  remark: string | null;
  items: OrderItemView[];
  payments: OrderPaymentView[];
  // 行级退款记录（按时间升序）
  refunds: RefundRecordView[];
};

// ============ 电子小票（P0-1） ============

export type ReceiptItem = {
  name: string;
  spec: string | null;
  quantity: number;
  unitCents: number;
  subtotalCents: number;
};

export type ReceiptPayment = {
  method: string;
  cents: number;
};

// 结算时快照落库（Order.receiptSnapshot），订单中心可原样复现
export type OrderReceipt = {
  orderNo: string;
  createdAt: string;
  storeName: string;
  storePhone: string | null;
  staffName: string | null;
  memberName: string | null;
  memberPhone: string | null;
  items: ReceiptItem[];
  totalCents: number;
  discountCents: number;
  waiveCents: number;
  actualCents: number;
  balancePaidCents: number;
  payments: ReceiptPayment[];
  balanceAfterCents: number | null;
  couponName: string | null;
};

export type OrderActionResult =
  | { ok: true }
  | { ok: false; error: string };

// ============ 散客订单转会员 ============

export type ConvertOrderToMemberInput = {
  orderId: string;
  // 新建会员时必填；手机号已是会员时忽略
  name?: string;
  phone: string;
  wechat?: string | null;
  birthday?: string | null;
  gender?: "MALE" | "FEMALE" | null;
  remark?: string | null;
};

export type ConvertOrderToMemberData = {
  orderId: string;
  orderNo: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  // 手机号已对应会员档案：直接关联现有会员
  linkedExisting: boolean;
  // 转会员后重算的小票快照
  receipt: OrderReceipt;
};

export type ConvertOrderToMemberResult =
  | { ok: true; data: ConvertOrderToMemberData }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };