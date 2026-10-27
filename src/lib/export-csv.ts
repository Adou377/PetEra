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