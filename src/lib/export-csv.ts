// P1-F：CSV 导出工具（前端 Blob 下载，零依赖）
// - \ufeff BOM 前缀防 Excel 中文乱码
// - 金额输出为元、两位小数；日期 yyyy-MM-dd HH:mm

function esc(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export type OrdersExportRow = {
  orderNo: string;
  createdAt: string;
  memberName: string | null;
  memberPhone: string | null;
  actualAmount: number;
  discountAmount: number;
  paymentMethods: string[];
  staffName: string | null;
  status: string;
};

// 订单流水表
export function ordersToCsv(rows: OrdersExportRow[]): string {
  const header = ["订单号", "时间", "会员", "手机号", "实收(元)", "折扣(元)", "支付方式", "店员", "状态"];
  const lines = rows.map((r) =>
    [
      r.orderNo,
      r.createdAt,
      r.memberName,
      r.memberPhone,
      r.actualAmount.toFixed(2),
      r.discountAmount.toFixed(2),
      r.paymentMethods.join("/"),
      r.staffName,
      r.status,
    ]
      .map(esc)
      .join(",")
  );
  return "\ufeff" + [header.join(","), ...lines].join("\r\n");
}

export type GoodsExportRow = {
  name: string;
  barcode: string | null;
  quantity: number;
  sales: number;
  cost: number;
  grossProfit: number;
};

// 商品销售汇总表
export function goodsToCsv(rows: GoodsExportRow[]): string {
  const header = ["商品", "条码", "销量", "销售额(元)", "成本(元)", "毛利(元)"];
  const lines = rows.map((r) =>
    [r.name, r.barcode, r.quantity, r.sales.toFixed(2), r.cost.toFixed(2), r.grossProfit.toFixed(2)]
      .map(esc)
      .join(",")
  );
  return "\ufeff" + [header.join(","), ...lines].join("\r\n");
}

export type InventoryExportRow = {
  name: string;
  barcode: string | null;
  stock: number;
  warningThreshold: number;
  batchCount: number;
  expiryDate: string | null;
  expiryStatus: string;
};

// 库存列表表
export function inventoryToCsv(rows: InventoryExportRow[]): string {
  const header = ["商品", "条码", "库存", "预警线", "批次数", "最近效期", "效期状态"];
  const lines = rows.map((r) =>
    [r.name, r.barcode, r.stock, r.warningThreshold, r.batchCount, r.expiryDate, r.expiryStatus]
      .map(esc)
      .join(",")
  );
  return "\ufeff" + [header.join(","), ...lines].join("\r\n");
}

// ============ 员工提成导出 ============

export type CommissionStaffExportRow = {
  staffName: string;
  position: string | null;
  /** 未归属行标记（不分配给任何员工，但计入合计） */
  unassigned: boolean;
  serviceCount: number;
  orderCount: number;
  revenue: number;
  commission: number;
  /** 综合提成率（0-1）；实收为 0 时为 null */
  avgRate: number | null;
};

/**
 * 员工提成汇总表。
 * 末尾附合计行：与页面顶部指标卡一致（提成合计含未归属）。
 */
export function commissionStaffToCsv(rows: CommissionStaffExportRow[]): string {
  const header = [
    "员工",
    "岗位",
    "计提单数",
    "订单数",
    "服务实收(元)",
    "提成合计(元)",
    "提成率",
  ];
  const lines = rows.map((r) =>
    [
      r.staffName,
      r.position ?? "",
      r.serviceCount,
      r.orderCount,
      r.revenue.toFixed(2),
      r.commission.toFixed(2),
      r.avgRate === null ? "" : `${(r.avgRate * 100).toFixed(1)}%`,
    ]
      .map(esc)
      .join(",")
  );
  const totalService = rows.reduce((s, r) => s + r.serviceCount, 0);
  const totalOrder = rows.reduce((s, r) => s + r.orderCount, 0);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const totalCommission = rows.reduce((s, r) => s + r.commission, 0);
  const totalRate = totalRevenue > 0 ? totalCommission / totalRevenue : null;
  const totalLine = [
    "合计",
    "",
    totalService,
    totalOrder,
    totalRevenue.toFixed(2),
    totalCommission.toFixed(2),
    totalRate === null ? "" : `${(totalRate * 100).toFixed(1)}%`,
  ]
    .map(esc)
    .join(",");
  return "\ufeff" + [header.join(","), ...lines, totalLine].join("\r\n");
}

export type CommissionDetailExportRow = {
  occurredAt: string;
  orderNo: string;
  memberName: string | null;
  staffName: string | null;
  /** 归属来源：条目销售员 / 整单回退 / 未归属 */
  attribution: string;
  serviceName: string | null;
  quantity: number;
  unitPrice: number;
  revenue: number;
  refundedAmount: number;
  /** 提成规则展示文本，如「30%」「固定 ¥5.00」 */
  ruleText: string;
  commission: number;
  /** 规则来源为「服务当前值」回退（缺快照） */
  estimated: boolean;
};

/** 计提明细表（逐条，可用于与员工对账） */
export function commissionDetailToCsv(rows: CommissionDetailExportRow[]): string {
  const header = [
    "日期",
    "订单号",
    "会员",
    "归属员工",
    "归属来源",
    "服务项目",
    "数量",
    "单价(元)",
    "实收(元)",
    "退款扣减(元)",
    "提成规则",
    "提成金额(元)",
  ];
  const lines = rows.map((r) =>
    [
      r.occurredAt,
      r.orderNo,
      r.memberName ?? "",
      r.staffName ?? "",
      r.attribution,
      r.serviceName ?? "",
      r.quantity,
      r.unitPrice.toFixed(2),
      r.revenue.toFixed(2),
      r.refundedAmount.toFixed(2),
      r.ruleText,
      r.commission.toFixed(2),
    ]
      .map(esc)
      .join(",")
  );
  const total = rows.reduce((s, r) => s + r.commission, 0);
  const totalLine = ["合计", "", "", "", "", "", "", "", "", "", "", total.toFixed(2)]
    .map(esc)
    .join(",");
  return "\ufeff" + [header.join(","), ...lines, totalLine].join("\r\n");
}

// ============ 支出流水导出 ============

export type ExpenseExportRow = {
  occurredAt: string;
  category: string;
  amount: number;
  remark: string | null;
  staffName: string | null;
  /** 是否计入利润（「采购」为 false） */
  countsInProfit: boolean;
};

/**
 * 支出流水表。
 *
 * 末尾附合计行：与页面显示的合计一致（导出与页面同源同数）。
 */
export function expensesToCsv(rows: ExpenseExportRow[]): string {
  const header = ["日期", "类别", "金额(元)", "备注", "经办人", "计入利润"];
  const lines = rows.map((r) =>
    [
      r.occurredAt.slice(0, 10),
      r.category,
      r.amount.toFixed(2),
      r.remark ?? "",
      r.staffName ?? "",
      r.countsInProfit ? "是" : "否",
    ]
      .map(esc)
      .join(",")
  );
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const totalLine = ["合计", "", total.toFixed(2), "", "", ""].map(esc).join(",");
  return "\ufeff" + [header.join(","), ...lines, totalLine].join("\r\n");
}

// ============ 利润表导出 ============

export type ProfitReportExportRow = {
  /** 行名 */
  label: string;
  /** 金额（元） */
  amount: number;
  /** 占比 / 比率（0-1）；无则 null */
  ratio: number | null;
  /** 补充说明 */
  note?: string;
};

/**
 * 利润表（区间汇总）。
 *
 * ⚠️ 数据源与经营看板**完全同源**（同一内核），导出内容与看板数值逐项相等。
 */
export function profitReportToCsv(rows: ProfitReportExportRow[]): string {
  const header = ["项目", "金额(元)", "占营业额"];
  const lines = rows.map((r) =>
    [
      r.label,
      r.amount.toFixed(2),
      r.ratio === null ? "" : `${(r.ratio * 100).toFixed(1)}%`,
    ]
      .map(esc)
      .join(",")
  );
  return "\ufeff" + [header.join(","), ...lines].join("\r\n");
}

// 触发浏览器下载
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// 当前时间戳文件名（yyyyMMdd_HHmm）
export function nowStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

// 统一日期格式 yyyy-MM-dd HH:mm
export function fmtDateTime(d: string | Date): string {
  const x = typeof d === "string" ? new Date(d) : d;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`;
}