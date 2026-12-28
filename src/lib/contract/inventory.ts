// 库存模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型

// P1-B：效期状态（无批次效期 / 正常 / 临期 ≤90 天 / 已过期）
export type ExpiryStatus = "none" | "normal" | "warning" | "expired";

export type ProductSkuView = {
  id: string;
  name: string;
  barcode: string | null;
  costPrice: number;
  retailPrice: number;
  stock: number;
  status: "ON_SALE" | "OFF_SALE";
};

export type ProductView = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  // P0-4：品牌/供应商主数据
  brandId: string | null;
  brandName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  spec: string | null;
  barcode: string | null;
  costPrice: number;
  retailPrice: number;
  stock: number;
  warningThreshold: number;
  status: "ON_SALE" | "OFF_SALE";
  // P0-4：多规格（为空表示无规格商品）
  skus: ProductSkuView[];
  // P1-B：批次与效期
  batchCount: number;
  productionDate: string | null;
  expiryDate: string | null;
  expiryStatus: ExpiryStatus;
};

// ============ P0-4：品牌 / 供应商主数据 ============

export type BrandView = {
  id: string;
  name: string;
  note: string | null;
  productCount: number;
};

export type SupplierView = {
  id: string;
  name: string;
  contact: string | null;
  phone: string | null;
  note: string | null;
  productCount: number;
};

export type BrandInput = {
  name: string;
  note?: string | null;
};

export type SupplierInput = {
  name: string;
  contact?: string | null;
  phone?: string | null;
  note?: string | null;
};

export type ProductCategoryView = {
  id: string;
  name: string;
  sortOrder: number;
};

export type CreateCategoryInput = {
  name: string;
};

export type ActionResult = { ok: true; id?: string } | { ok: false; error: string };

/**
 * 盘点 CSV 导入结果。
 *
 * 单独定义而不是复用 `ActionResult`：导入是「部分成功」语义 ——
 * 有的条码匹配上了、有的没匹配上时必须**逐条报告**，否则用户不知道哪些数据没导进去。
 */
export type StocktakeImportResult =
  | {
      ok: true;
      /** 成功导入的行数 */
      matched: number;
      /** 未导入的条码及原因（全部匹配成功时为空数组） */
      skipped: { barcode: string; reason: string }[];
    }
  | { ok: false; error: string };

export type CreateSkuInput = {
  name: string;
  barcode?: string | null;
  costPrice: number;
  retailPrice: number;
  stock: number;
};

export type CreateProductInput = {
  categoryId: string;
  name: string;
  brandId?: string | null;
  supplierId?: string | null;
  spec?: string | null;
  barcode?: string | null;
  // 有规格时商品级价格 / 库存由各规格汇总，故可缺省（与后端 schema 一致）
  costPrice?: number;
  retailPrice?: number;
  stock?: number;
  warningThreshold: number;
  // P0-4：多规格；有规格时商品价格/库存由规格汇总
  skus?: CreateSkuInput[];
};

export type StockOpInput = {
  productId: string;
  quantity: number;
  remark?: string;
  // P0-4：按规格出入库
  skuId?: string | null;
};

// P1-B：入库可携带批次/效期信息（可空，未指定时系统自动生成默认批次）
export type StockInInput = StockOpInput & {
  batchNo?: string;
  productionDate?: string | null;
  expiryDate?: string | null;
};

export type StockOpResult =
  | { ok: true; balanceAfter: number }
  | { ok: false; error: string };

// ============ P1-B：批次 ============

export type BatchView = {
  id: string;
  batchNo: string;
  quantity: number;
  productionDate: string | null;
  expiryDate: string | null;
  createdAt: string;
  expiryStatus: ExpiryStatus;
  /** P2-8：规格名（无规格商品为 null）—— 同商品多规格的批次需要靠它区分 */
  skuName: string | null;
};

// ============ P1-B：盘点 ============

export type StocktakeView = {
  id: string;
  stocktakeNo: string;
  status: "DRAFT" | "CONFIRMED" | "CANCELLED";
  remark: string | null;
  staffName: string | null;
  itemCount: number;
  // 盈亏摘要（diff ≠ 0 的 SKU）
  gainCount: number;
  gainQty: number;
  lossCount: number;
  lossQty: number;
  createdAt: string;
  confirmedAt: string | null;
};

export type StocktakeListInput = {
  skip?: number;
  take?: number;
};

export type StocktakeListResult = {
  stocktakes: StocktakeView[];
  total: number;
};

export type StocktakeDetailItem = {
  id: string;
  productId: string;
  productName: string;
  /** 规格名（多规格商品的盘点明细按规格建行；无规格 / 历史明细为 null） */
  skuName: string | null;
  /** 规格条码（可直接扫枪核对） */
  skuBarcode: string | null;
  barcode: string | null;
  bookQty: number;
  actualQty: number;
  diff: number;
};

export type StocktakeDetail = {
  id: string;
  stocktakeNo: string;
  status: "DRAFT" | "CONFIRMED" | "CANCELLED";
  remark: string | null;
  staffName: string | null;
  createdAt: string;
  confirmedAt: string | null;
  items: StocktakeDetailItem[];
};

export type StocktakeActionInput = {
  stocktakeId: string;
  remark?: string;
};

export type StocktakeItemInput = {
  stocktakeId: string;
  itemId: string;
  actualQty: number;
};

export type ConfirmStocktakeResult =
  | { ok: true; diffCount: number; gainQty: number; lossQty: number }
  | { ok: false; error: string };

export type StockThresholdInput = {
  productId: string;
  warningThreshold: number;
};

export type StockStatusInput = {
  productId: string;
  status: "ON_SALE" | "OFF_SALE";
};

export type StockLogView = {
  id: string;
  type: string;
  quantity: number;
  balanceAfter: number;
  remark: string | null;
  // P1-B：批次号
  batchNo: string | null;
  // P0-4：规格名（流水归属规格时展示）
  skuName: string | null;
  createdAt: string;
  orderNo: string | null;
};

/** P2-12：库存流水列表（分页） */
export type ListStockLogsInput = {
  productId: string;
  skip?: number;
  take?: number;
};

export type ListStockLogsResult = {
  logs: StockLogView[];
  total: number;
};

/** P2-12：批次列表（分页） */
export type ListBatchesInput = {
  productId?: string;
  skip?: number;
  take?: number;
};

export type ListBatchesResult = {
  batches: BatchView[];
  total: number;
};
