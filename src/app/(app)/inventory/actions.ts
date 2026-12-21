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
  StockLogView,
  BatchView,
  StocktakeListInput,
  StocktakeListResult,
  StocktakeDetail,
  StocktakeItemInput,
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

export async function listStockLogs(productId: string): Promise<StockLogView[]> {
  return invoke<StockLogView[]>(Channel.inventoryStockLogs, { productId });
}

// ============ P1-B：批次与盘点 ============

export async function listBatches(productId?: string): Promise<BatchView[]> {
  return invoke<BatchView[]>(Channel.inventoryListBatches, { productId });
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
): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryImportStocktakeItems, { stocktakeId, rows });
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
