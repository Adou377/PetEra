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
};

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