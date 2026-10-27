// 交班/日结模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type ShiftSummary = {
  id: string;
  shiftNo: string;
  staffId: string;
  staffName: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  openingFloatYuan: number;
  closingFloatYuan: number | null;
  cashSalesYuan: number;
  wechatSalesYuan: number;
  alipaySalesYuan: number;
  balanceSalesYuan: number;
  orderCount: number;
  holdCount: number;
  refundAmountYuan: number;
  cashInDrawerYuan: number;
  // 现金盈亏（实点 - 应交）；未录入实点为 null
  cashVarianceYuan: number | null;
  note: string | null;
};

export type ShiftOrderRow = {
  id: string;
  orderNo: string;
  createdAt: string;
  memberName: string | null;
  actualAmountYuan: number;
  refundedAmountYuan: number;
  status: string;
  payments: { method: string; amountYuan: number; status: string }[];
};

export type ShiftDetail = ShiftSummary & { orders: ShiftOrderRow[] };

export type OpenShiftInput = {
  openingFloatYuan?: number;
};

export type CloseShiftInput = {
  shiftId: string;
  closingFloatYuan?: number | null;
  note?: string | null;
};

export type ShiftListParams = {
  // 仅 BOSS 可指定他人/全部；STAFF 强制为本人
  staffId?: string;
  status?: "OPEN" | "CLOSED";
  from?: string;
  to?: string;
  limit?: number;
  skip?: number;
  take?: number;
};

export type ShiftListResult = {
  shifts: ShiftSummary[];
  total: number;
};

export type ShiftActionResult =
  | { ok: true; data: ShiftSummary }
  | { ok: false; error: string };
