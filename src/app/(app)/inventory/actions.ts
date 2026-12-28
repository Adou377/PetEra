// 库存模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  ProductView,
  ProductCategoryView,
  CreateCategoryInput,
  ActionResult,
  CreateProductInput,
  StockOpInput,
  StockInInput,
  StockOpResult,
  StockThresholdInput,
  ListStockLogsResult,
  ListBatchesResult,
  StocktakeListInput,
  StocktakeListResult,
  StocktakeDetail,
  StocktakeItemInput,
  StocktakeImportResult,
  StocktakeActionInput,
  ConfirmStocktakeResult,
  BrandView,
  SupplierView,
  BrandInput,
  SupplierInput,
} from "@/lib/contract/inventory";

export type * from "@/lib/contract/inventory";

export const listBrands = createInvoke<BrandView[]>(Channel.inventoryBrands);

export const createBrand = createInvoke<ActionResult, BrandInput>(
  Channel.inventoryCreateBrand
);

export const listSuppliers = createInvoke<SupplierView[]>(Channel.inventorySuppliers);

export const createSupplier = createInvoke<ActionResult, SupplierInput>(
  Channel.inventoryCreateSupplier
);

export const listProducts = createInvoke<ProductView[]>(Channel.inventoryList);

export const listProductCategories = createInvoke<ProductCategoryView[]>(
  Channel.inventoryCategories
);

export const createProductCategory = createInvoke<ActionResult, CreateCategoryInput>(
  Channel.inventoryCreateCategory
);

export const createProduct = createInvoke<ActionResult, CreateProductInput>(
  Channel.inventoryCreateProduct
);

export const recordStockIn = createInvoke<StockOpResult, StockInInput>(
  Channel.inventoryStockIn
);

export const recordStockOut = createInvoke<StockOpResult, StockOpInput>(
  Channel.inventoryStockOut
);

export const recordWastage = createInvoke<StockOpResult, StockOpInput>(
  Channel.inventoryWastage
);

export const updateStockThreshold = createInvoke<ActionResult, StockThresholdInput>(
  Channel.inventoryThreshold
);

export async function updateProductStatus(
  productId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryStatus, { productId, status });
}

// P2-12：分页 —— 返回 { logs, total }，前端用 Pagination 控件翻页
export async function listStockLogs(
  productId: string,
  opts?: { skip?: number; take?: number }
): Promise<ListStockLogsResult> {
  return invoke<ListStockLogsResult>(Channel.inventoryStockLogs, {
    productId,
    ...(opts?.skip !== undefined ? { skip: opts.skip } : {}),
    ...(opts?.take !== undefined ? { take: opts.take } : {}),
  });
}

// ============ P1-B：批次与盘点 ============

// P2-12：分页 —— 返回 { batches, total }
export async function listBatches(
  productId?: string,
  opts?: { skip?: number; take?: number }
): Promise<ListBatchesResult> {
  return invoke<ListBatchesResult>(Channel.inventoryListBatches, {
    productId,
    ...(opts?.skip !== undefined ? { skip: opts.skip } : {}),
    ...(opts?.take !== undefined ? { take: opts.take } : {}),
  });
}

export async function createStocktake(remark?: string): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCreateStocktake, { remark });
}

export const updateStocktakeItem = createInvoke<ActionResult, StocktakeItemInput>(
  Channel.inventoryUpdateStocktakeItem
);

export async function importStocktakeItems(
  stocktakeId: string,
  rows: { barcode: string; actualQty: number }[]
): Promise<StocktakeImportResult> {
  return invoke<StocktakeImportResult>(Channel.inventoryImportStocktakeItems, {
    stocktakeId,
    rows,
  });
}

export const confirmStocktake = createInvoke<
  ConfirmStocktakeResult,
  StocktakeActionInput
>(Channel.inventoryConfirmStocktake);

export const cancelStocktake = createInvoke<ActionResult, StocktakeActionInput>(
  Channel.inventoryCancelStocktake
);

export async function listStocktakes(
  input: StocktakeListInput = {}
): Promise<StocktakeListResult> {
  return invoke<StocktakeListResult>(Channel.inventoryListStocktakes, input);
}

export async function getStocktakeDetail(stocktakeId: string): Promise<StocktakeDetail> {
  return invoke<StocktakeDetail>(Channel.inventoryStocktakeDetail, { stocktakeId });
}
