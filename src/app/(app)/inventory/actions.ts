// 库存模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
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

export type {
  ProductView,
  ExpiryStatus,
  ProductCategoryView,
  CreateCategoryInput,
  ActionResult,
  CreateProductInput,
  CreateSkuInput,
  ProductSkuView,
  BrandView,
  SupplierView,
  BrandInput,
  SupplierInput,
  StockOpInput,
  StockInInput,
  StockOpResult,
  StockThresholdInput,
  StockStatusInput,
  StockLogView,
  BatchView,
  StocktakeView,
  StocktakeListInput,
  StocktakeListResult,
  StocktakeDetail,
  StocktakeDetailItem,
  StocktakeItemInput,
  StocktakeActionInput,
  ConfirmStocktakeResult,
} from "@/lib/contract/inventory";

export async function listBrands(): Promise<BrandView[]> {
  return invoke<BrandView[]>(Channel.inventoryBrands);
}

export async function createBrand(input: BrandInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCreateBrand, input);
}

export async function listSuppliers(): Promise<SupplierView[]> {
  return invoke<SupplierView[]>(Channel.inventorySuppliers);
}

export async function createSupplier(input: SupplierInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCreateSupplier, input);
}

export async function listProducts(): Promise<ProductView[]> {
  return invoke<ProductView[]>(Channel.inventoryList);
}

export async function listProductCategories(): Promise<ProductCategoryView[]> {
  return invoke<ProductCategoryView[]>(Channel.inventoryCategories);
}

export async function createProductCategory(input: CreateCategoryInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCreateCategory, input);
}

export async function createProduct(input: CreateProductInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCreateProduct, input);
}

export async function recordStockIn(input: StockInInput): Promise<StockOpResult> {
  return invoke<StockOpResult>(Channel.inventoryStockIn, input);
}

export async function recordStockOut(input: StockOpInput): Promise<StockOpResult> {
  return invoke<StockOpResult>(Channel.inventoryStockOut, input);
}

export async function recordWastage(input: StockOpInput): Promise<StockOpResult> {
  return invoke<StockOpResult>(Channel.inventoryWastage, input);
}

export async function updateStockThreshold(input: StockThresholdInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryThreshold, input);
}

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

export async function updateStocktakeItem(input: StocktakeItemInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryUpdateStocktakeItem, input);
}

export async function importStocktakeItems(
  stocktakeId: string,
  rows: { barcode: string; actualQty: number }[]
): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryImportStocktakeItems, { stocktakeId, rows });
}

export async function confirmStocktake(input: StocktakeActionInput): Promise<ConfirmStocktakeResult> {
  return invoke<ConfirmStocktakeResult>(Channel.inventoryConfirmStocktake, input);
}

export async function cancelStocktake(input: StocktakeActionInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.inventoryCancelStocktake, input);
}

export async function listStocktakes(
  input: StocktakeListInput = {}
): Promise<StocktakeListResult> {
  return invoke<StocktakeListResult>(Channel.inventoryListStocktakes, input);
}

export async function getStocktakeDetail(stocktakeId: string): Promise<StocktakeDetail> {
  return invoke<StocktakeDetail>(Channel.inventoryStocktakeDetail, { stocktakeId });
}