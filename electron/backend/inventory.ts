// 库存业务 handler（迁移自 src/app/(app)/inventory/actions.ts 服务端函数体）
// requireRole("BOSS") 由 registerChannel 的 role: "BOSS" 拦截替代。
// P1-B：入库/出库支持批次与效期；出库按 FEFO（先到期先出）；盘点单 = 账面快照 → 实盘 → diff 调整。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deductStockFEFO, genBatchNo } from "@/lib/ledger";
import type { Tx } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  ProductView,
  ExpiryStatus,
  ProductCategoryView,
  CreateCategoryInput,
  ActionResult,
  CreateProductInput,
  StockOpInput,
  StockInInput,
  StockOpResult,
  StockThresholdInput,
  StockStatusInput,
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

// P1-B：临期预警阈值（天）
export const EXPIRY_WARNING_DAYS = 90;

// 效期状态：按商品/批次 expiryDate 判定（null → none）
export function expiryStatusOf(expiryDate: Date | null | undefined, now = new Date()): ExpiryStatus {
  if (!expiryDate) return "none";
  const ms = expiryDate.getTime() - now.getTime();
  if (ms < 0) return "expired";
  if (ms <= EXPIRY_WARNING_DAYS * 86400000) return "warning";
  return "normal";
}

export async function listProducts(_args: unknown, _ctx: Ctx): Promise<ProductView[]> {
  const products = await prisma.product.findMany({
    orderBy: [{ category: { sortOrder: "asc" } }, { name: "asc" }],
    include: {
      category: true,
      brandRef: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
      skus: { orderBy: { sortOrder: "asc" } },
      batches: { select: { id: true, expiryDate: true, quantity: true } },
    },
  });
  const now = new Date();

  return products.map((p) => {
    // 有效批次中的最近效期（用于预警展示）
    let expiryDate: Date | null = null;
    for (const b of p.batches) {
      if (b.expiryDate && (!expiryDate || b.expiryDate < expiryDate)) {
        expiryDate = b.expiryDate;
      }
    }
    return {
      id: p.id,
      categoryId: p.categoryId,
      categoryName: p.category.name,
      name: p.name,
      brand: p.brand,
      brandId: p.brandId,
      brandName: p.brandRef?.name ?? p.brand ?? null,
      supplierId: p.supplierId,
      supplierName: p.supplier?.name ?? null,
      spec: p.spec,
      barcode: p.barcode,
      costPrice: Number(p.costPrice),
      retailPrice: Number(p.retailPrice),
      stock: p.stock,
      warningThreshold: p.warningThreshold,
      allowPointsRedeem: p.allowPointsRedeem,
      pointsCost: p.pointsCost,
      status: p.status,
      skus: p.skus.map((s) => ({
        id: s.id,
        name: s.name,
        barcode: s.barcode,
        costPrice: Number(s.costPrice),
        retailPrice: Number(s.retailPrice),
        stock: s.stock,
        status: s.status,
      })),
      batchCount: p.batches.length,
      productionDate: p.productionDate ? p.productionDate.toISOString() : null,
      expiryDate: expiryDate ? expiryDate.toISOString() : null,
      expiryStatus: expiryStatusOf(expiryDate, now),
    };
  });
}

// ============ P0-4：品牌 / 供应商主数据 ============

export async function listBrands(_args: unknown, _ctx: Ctx): Promise<BrandView[]> {
  const list = await prisma.brand.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });
  return list.map((b) => ({
    id: b.id,
    name: b.name,
    note: b.note,
    productCount: b._count.products,
  }));
}

export async function createBrand(args: BrandInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z
    .object({ name: z.string().trim().min(1, "品牌名称必填").max(30), note: z.string().max(100).optional().nullable() })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  try {
    const b = await prisma.brand.create({
      data: { name: parsed.data.name, note: parsed.data.note || null },
    });
    return { ok: true, id: b.id };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { ok: false, error: "品牌名称已存在" };
    return { ok: false, error: "创建品牌失败" };
  }
}

export async function listSuppliers(_args: unknown, _ctx: Ctx): Promise<SupplierView[]> {
  const list = await prisma.supplier.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });
  return list.map((s) => ({
    id: s.id,
    name: s.name,
    contact: s.contact,
    phone: s.phone,
    note: s.note,
    productCount: s._count.products,
  }));
}

export async function createSupplier(args: SupplierInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z
    .object({
      name: z.string().trim().min(1, "供应商名称必填").max(30),
      contact: z.string().max(30).optional().nullable(),
      phone: z.string().max(20).optional().nullable(),
      note: z.string().max(100).optional().nullable(),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  try {
    const s = await prisma.supplier.create({
      data: {
        name: parsed.data.name,
        contact: parsed.data.contact || null,
        phone: parsed.data.phone || null,
        note: parsed.data.note || null,
      },
    });
    return { ok: true, id: s.id };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { ok: false, error: "供应商名称已存在" };
    return { ok: false, error: "创建供应商失败" };
  }
}

export async function listProductCategories(_args: unknown, _ctx: Ctx): Promise<ProductCategoryView[]> {
  const cats = await prisma.productCategory.findMany({
    orderBy: { sortOrder: "asc" },
  });
  return cats.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder }));
}

const createCategorySchema = z.object({
  name: z.string().min(1, "分类名称必填").max(20),
});

export async function createProductCategory(args: CreateCategoryInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = createCategorySchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  try {
    const cat = await prisma.productCategory.create({
      data: { name: parsed.data.name },
    });
    return { ok: true, id: cat.id };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "分类名称已存在" };
    }
    return { ok: false, error: "创建分类失败" };
  }
}

const createSkuSchema = z.object({
  name: z.string().trim().min(1, "规格名称必填").max(30),
  barcode: z.string().max(30).optional().nullable(),
  costPrice: z.number().nonnegative("进价不能为负"),
  retailPrice: z.number().positive("规格零售价必须大于 0"),
  stock: z.number().int().min(0, "库存不能为负"),
});

const createProductSchema = z.object({
  categoryId: z.string().min(1, "请选择分类"),
  name: z.string().min(1, "商品名称必填").max(40),
  brand: z.string().max(30).optional().nullable(),
  brandId: z.string().optional().nullable(),
  supplierId: z.string().optional().nullable(),
  spec: z.string().max(50).optional().nullable(),
  barcode: z.string().max(30).optional().nullable(),
  // 有规格时价格/库存由规格汇总，故允许缺省
  costPrice: z.number().nonnegative("进价不能为负").optional(),
  retailPrice: z.number().positive("零售价必须大于 0").optional(),
  stock: z.number().int().min(0, "库存不能为负").optional(),
  warningThreshold: z.number().int().min(0),
  allowPointsRedeem: z.boolean(),
  pointsCost: z.number().int().min(0).optional().nullable(),
  skus: z.array(createSkuSchema).max(50, "规格数量过多").optional(),
});

export async function createProduct(args: CreateProductInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = createProductSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const d = parsed.data;
  const skus = d.skus ?? [];
  // 规格名称不可重复
  const names = new Set<string>();
  for (const s of skus) {
    if (names.has(s.name)) return { ok: false, error: `规格名称重复：${s.name}` };
    names.add(s.name);
  }
  if (skus.length === 0) {
    if (d.costPrice == null || d.retailPrice == null || d.stock == null) {
      return { ok: false, error: "请填写进价、零售价与库存" };
    }
  }
  if (d.allowPointsRedeem && !(d.pointsCost && d.pointsCost > 0)) {
    return { ok: false, error: "允许积分兑换时需填写兑换积分" };
  }

  // 商品级汇总值：多规格时取最低价与库存合计
  const totalStock = skus.length > 0 ? skus.reduce((s, k) => s + k.stock, 0) : d.stock!;
  const costPrice = skus.length > 0 ? Math.min(...skus.map((s) => s.costPrice)) : d.costPrice!;
  const retailPrice = skus.length > 0 ? Math.min(...skus.map((s) => s.retailPrice)) : d.retailPrice!;

  try {
    return await prisma.$transaction(async (tx) => {
      const p = await tx.product.create({
        data: {
          categoryId: d.categoryId,
          name: d.name,
          brand: d.brand || null,
          brandId: d.brandId || null,
          supplierId: d.supplierId || null,
          spec: d.spec || null,
          barcode: d.barcode || null,
          costPrice,
          retailPrice,
          stock: totalStock,
          warningThreshold: d.warningThreshold,
          allowPointsRedeem: d.allowPointsRedeem,
          pointsCost: d.allowPointsRedeem ? d.pointsCost : null,
          status: "ON_SALE",
        },
      });

      // 初始库存记入库流水，并生成默认批次（P1-B）
      if (totalStock > 0) {
        const batch = await tx.productBatch.create({
          data: {
            productId: p.id,
            batchNo: genBatchNo(),
            quantity: totalStock,
            productionDate: null,
            expiryDate: null,
          },
        });

        if (skus.length > 0) {
          // 逐规格建档 + 分规格流水（balanceAfter 记商品累计库存）
          let running = 0;
          for (let idx = 0; idx < skus.length; idx += 1) {
            const s = skus[idx]!;
            const created = await tx.productSku.create({
              data: {
                productId: p.id,
                name: s.name,
                barcode: s.barcode?.trim() || null,
                costPrice: s.costPrice,
                retailPrice: s.retailPrice,
                stock: s.stock,
                status: "ON_SALE",
                sortOrder: idx,
              },
            });
            if (s.stock > 0) {
              running += s.stock;
              await tx.stockLog.create({
                data: {
                  productId: p.id,
                  type: "PURCHASE_IN",
                  quantity: s.stock,
                  balanceAfter: running,
                  batchId: batch.id,
                  skuId: created.id,
                  remark: `初始库存 · ${s.name}`,
                },
              });
            }
          }
        } else {
          await tx.stockLog.create({
            data: {
              productId: p.id,
              type: "PURCHASE_IN",
              quantity: totalStock,
              balanceAfter: totalStock,
              batchId: batch.id,
              remark: "初始库存",
            },
          });
        }
      }

      return { ok: true as const, id: p.id };
    });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") return { ok: false, error: "条码已存在" };
    if (code === "P2003") return { ok: false, error: "品牌或供应商不存在" };
    return { ok: false, error: "创建商品失败" };
  }
}

const stockOutSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1, "数量必须大于 0"),
  remark: z.string().max(100).optional(),
  skuId: z.string().optional().nullable(),
});

// ============ P1-B：入库（可携带批次/效期） ============

const stockInSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1, "数量必须大于 0"),
  remark: z.string().max(100).optional(),
  batchNo: z.string().max(30).optional(),
  productionDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  skuId: z.string().optional().nullable(),
});

export async function recordStockIn(args: StockInInput, _ctx: Ctx): Promise<StockOpResult> {
  const parsed = stockInSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const { productId, quantity, remark, skuId } = parsed.data;
  const productionDate = parsed.data.productionDate
    ? new Date(parsed.data.productionDate)
    : null;
  const expiryDate = parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null;

  try {
    return await prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId } });
      if (!product) throw new Error("商品不存在");

      // P0-4：按规格入库时校验归属
      if (skuId) {
        const sku = await tx.productSku.findFirst({
          where: { id: skuId, productId },
          select: { id: true },
        });
        if (!sku) throw new Error("规格不属于该商品");
        await tx.productSku.update({
          where: { id: skuId },
          data: { stock: { increment: quantity } },
        });
      }

      // 批次：指定 batchNo 则并入同号批次；否则生成默认批次
      const batchNo = parsed.data.batchNo?.trim() || genBatchNo();
      let batch = await tx.productBatch.findFirst({
        where: { productId, batchNo },
      });
      if (batch) {
        batch = await tx.productBatch.update({
          where: { id: batch.id },
          data: {
            quantity: { increment: quantity },
            ...(productionDate ? { productionDate } : {}),
            ...(expiryDate ? { expiryDate } : {}),
          },
        });
      } else {
        batch = await tx.productBatch.create({
          data: {
            productId,
            batchNo,
            quantity,
            productionDate,
            expiryDate,
          },
        });
      }

      // 商品库存 + 效期（取最新入库批次效期，可空；为空时不覆盖原值）
      const after = product.stock + quantity;
      await tx.product.update({
        where: { id: productId },
        data: {
          stock: after,
          ...(expiryDate ? { expiryDate } : {}),
        },
      });
      await tx.stockLog.create({
        data: {
          productId,
          type: "PURCHASE_IN",
          quantity,
          balanceAfter: after,
          batchId: batch.id,
          skuId: skuId ?? undefined,
          remark: remark || (parsed.data.batchNo ? `批次 ${batchNo} 入库` : "默认批次入库"),
        },
      });
      return { ok: true as const, balanceAfter: after };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || "入库失败" };
  }
}

// 出库（SALE_OUT / WASTAGE）：FEFO 批次扣减
async function applyStockOut(input: StockOpInput, type: "SALE_OUT" | "WASTAGE"): Promise<StockOpResult> {
  const parsed = stockOutSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const { productId, quantity, remark, skuId } = parsed.data;
  try {
    return await prisma.$transaction(async (tx) => {
      await deductStockFEFO(tx, productId, quantity, {
        type,
        remark,
        ...(skuId ? { skuId } : {}),
      });
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { stock: true },
      });
      return { ok: true as const, balanceAfter: product?.stock ?? 0 };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || "操作失败" };
  }
}

export async function recordStockOut(args: StockOpInput, _ctx: Ctx): Promise<StockOpResult> {
  return applyStockOut(args, "SALE_OUT");
}

export async function recordWastage(args: StockOpInput, _ctx: Ctx): Promise<StockOpResult> {
  return applyStockOut(args, "WASTAGE");
}

const thresholdSchema = z.object({
  productId: z.string().min(1),
  warningThreshold: z.number().int().min(0, "预警阈值不能为负"),
});

export async function updateStockThreshold(args: StockThresholdInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = thresholdSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  try {
    await prisma.product.update({
      where: { id: parsed.data.productId },
      data: { warningThreshold: parsed.data.warningThreshold },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新预警阈值失败" };
  }
}

export async function updateProductStatus(args: StockStatusInput, _ctx: Ctx): Promise<ActionResult> {
  try {
    await prisma.product.update({
      where: { id: args?.productId },
      data: { status: args?.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}

export async function listStockLogs(args: { productId: string }, _ctx: Ctx): Promise<StockLogView[]> {
  const logs = await prisma.stockLog.findMany({
    where: { productId: args?.productId },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      redemption: { select: { redemptionNo: true } },
      batch: { select: { batchNo: true } },
      sku: { select: { name: true } },
    },
  });

  const orderIds = [...new Set(logs.map((l) => l.orderId).filter(Boolean))] as string[];
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, orderNo: true },
      })
    : [];
  const orderNoById = new Map(orders.map((o) => [o.id, o.orderNo]));

  return logs.map((l) => ({
    id: l.id,
    type: l.type,
    quantity: l.quantity,
    balanceAfter: l.balanceAfter,
    remark: l.remark,
    // P1-B：批次号
    batchNo: l.batch?.batchNo ?? null,
    // P0-4：规格名
    skuName: l.sku?.name ?? null,
    createdAt: l.createdAt.toISOString(),
    orderNo: l.orderId ? orderNoById.get(l.orderId) ?? null : null,
    redemptionNo: l.redemption?.redemptionNo ?? null,
  }));
}

// ============ P1-B：批次列表 ============

export async function listBatches(args: { productId?: string }, _ctx: Ctx): Promise<BatchView[]> {
  const batches = await prisma.productBatch.findMany({
    where: { ...(args?.productId ? { productId: args.productId } : {}), quantity: { gt: 0 } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const now = new Date();
  return batches.map((b) => ({
    id: b.id,
    batchNo: b.batchNo,
    quantity: b.quantity,
    productionDate: b.productionDate ? b.productionDate.toISOString() : null,
    expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
    createdAt: b.createdAt.toISOString(),
    expiryStatus: expiryStatusOf(b.expiryDate, now),
  }));
}

// ============ P1-B：盘点 ============

// 创建盘点单：快照全部启售商品账面数（bookQty = 当前 stock，actualQty 默认 = bookQty）
export async function createStocktake(args: { remark?: string }, ctx: Ctx): Promise<ActionResult> {
  const remark = (args?.remark ?? "").trim() || undefined;
  try {
    const stocktakeNo = await nextStocktakeNo();
    const products = await prisma.product.findMany({
      where: { status: "ON_SALE" },
      select: { id: true, stock: true },
      orderBy: { name: "asc" },
    });
    const st = await prisma.stocktake.create({
      data: {
        stocktakeNo,
        status: "DRAFT",
        remark,
        staffId: ctx.userId,
        items: {
          create: products.map((p) => ({
            productId: p.id,
            bookQty: p.stock,
            actualQty: p.stock,
            diff: 0,
          })),
        },
      },
    });
    return { ok: true, id: st.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "创建盘点单失败" };
  }
}

// 盘点单号：PD + yyyyMMdd + 当日 3 位序号
async function nextStocktakeNo(): Promise<string> {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const prefix = `PD${date}-`;
  const todays = await prisma.stocktake.count({
    where: { stocktakeNo: { startsWith: prefix } },
  });
  return `${prefix}${String(todays + 1).padStart(3, "0")}`;
}

// 修改实盘数量（仅 DRAFT 允许）
export async function updateStocktakeItem(args: StocktakeItemInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z
    .object({
      stocktakeId: z.string().min(1),
      itemId: z.string().min(1),
      actualQty: z.number().int().min(0, "实盘数不能为负"),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  try {
    const st = await prisma.stocktake.findUnique({
      where: { id: parsed.data.stocktakeId },
      select: { status: true },
    });
    if (!st || st.status !== "DRAFT") return { ok: false, error: "仅草稿状态的盘点单可修改" };
    const item = await prisma.stocktakeItem.findFirst({
      where: { id: parsed.data.itemId, stocktakeId: parsed.data.stocktakeId },
    });
    if (!item) return { ok: false, error: "盘点明细不存在" };
    await prisma.stocktakeItem.update({
      where: { id: item.id },
      data: { actualQty: parsed.data.actualQty, diff: parsed.data.actualQty - item.bookQty },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "更新盘点数失败" };
  }
}

// CSV 导入实盘数：入参 [{ barcode, actualQty }]，按条码匹配该盘点单内商品
export async function importStocktakeItems(
  args: { stocktakeId: string; rows: { barcode: string; actualQty: number }[] },
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = z
    .object({
      stocktakeId: z.string().min(1),
      rows: z
        .array(
          z.object({ barcode: z.string().min(1), actualQty: z.number().int().min(0) })
        )
        .max(2000),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  const { stocktakeId, rows } = parsed.data;
  try {
    const st = await prisma.stocktake.findUnique({
      where: { id: stocktakeId },
      select: { status: true },
    });
    if (!st || st.status !== "DRAFT") return { ok: false, error: "仅草稿状态的盘点单可导入" };

    const products = await prisma.product.findMany({
      where: { barcode: { in: [...new Set(rows.map((r) => r.barcode))] } },
      select: { id: true, barcode: true },
    });
    const idByBarcode = new Map(products.map((p) => [p.barcode, p.id]));
    const items = await prisma.stocktakeItem.findMany({
      where: { stocktakeId },
      select: { id: true, productId: true, bookQty: true },
    });

    let matched = 0;
    for (const r of rows) {
      const productId = idByBarcode.get(r.barcode);
      if (!productId) continue;
      const item = items.find((i) => i.productId === productId);
      if (!item) continue;
      matched += 1;
      await prisma.stocktakeItem.update({
        where: { id: item.id },
        data: { actualQty: r.actualQty, diff: r.actualQty - item.bookQty },
      });
    }
    return matched > 0
      ? { ok: true, id: `${matched}` }
      : { ok: false, error: "未匹配到任何商品（请检查条码）" };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "导入失败" };
  }
}

// P0-4：把盘点差异分摊到规格库存（商品维度盘点 → 规格维度同步），
// 盘盈计入首个规格，盘亏按规格顺序扣减，避免商品总库存与规格库存之和脱节。
async function adjustSkuStockForDiff(tx: Tx, productId: string, delta: number): Promise<void> {
  if (delta === 0) return;
  const skus = await tx.productSku.findMany({
    where: { productId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, stock: true },
  });
  if (skus.length === 0) return;

  if (delta > 0) {
    await tx.productSku.update({
      where: { id: skus[0]!.id },
      data: { stock: { increment: delta } },
    });
    return;
  }

  let need = -delta;
  for (const sku of skus) {
    if (need <= 0) break;
    const take = Math.min(sku.stock, need);
    if (take <= 0) continue;
    await tx.productSku.update({
      where: { id: sku.id },
      data: { stock: { decrement: take } },
    });
    need -= take;
  }
}

// 确认盘点：事务内逐 SKU 计算 diff，条件 update 调整库存，写 ADJUST 日志，回填 confirmedAt
export async function confirmStocktake(args: StocktakeActionInput, _ctx: Ctx): Promise<ConfirmStocktakeResult> {
  const parsed = z.object({ stocktakeId: z.string().min(1) }).safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    return await prisma.$transaction(async (tx) => {
      const st = await tx.stocktake.findUnique({
        where: { id: parsed.data.stocktakeId },
        include: { items: true },
      });
      if (!st) throw new Error("盘点单不存在");
      if (st.status !== "DRAFT") throw new Error("仅草稿状态的盘点单可确认");

      let diffCount = 0;
      let gainQty = 0;
      let lossQty = 0;

      for (const item of st.items) {
        const diff = item.actualQty - item.bookQty;
        // 更新明细 diff（库存可能已变化，diff 以快照 bookQty 为基准，写死口径）
        await tx.stocktakeItem.update({
          where: { id: item.id },
          data: { diff },
        });
        if (diff === 0) continue;
        diffCount += 1;

        // 盘盈（diff>0）直接加回；盘亏（diff<0）条件扣减（库存不够则置 0 并按实际扣减记 diff）
        let applied = diff;
        if (diff > 0) {
          await tx.product.update({
            where: { id: item.productId },
            data: { stock: { increment: diff } },
          });
        } else {
          const need = -diff;
          const r = await tx.product.updateMany({
            where: { id: item.productId, stock: { gte: need } },
            data: { stock: { decrement: need } },
          });
          const product = await tx.product.findUnique({
            where: { id: item.productId },
            select: { stock: true },
          });
          if (r.count === 0) {
            // 现库存不足以扣至 0，按实际扣到 0
            const current = product?.stock ?? 0;
            await tx.product.update({
              where: { id: item.productId },
              data: { stock: 0 },
            });
            await tx.stocktakeItem.update({
              where: { id: item.id },
              data: { diff: -current, actualQty: item.bookQty - current },
            });
            lossQty += current;
            applied = -current;
          } else {
            lossQty += need;
          }
        }
        if (diff > 0) gainQty += diff;

        // P0-4：盘点单为商品维度，多规格商品的差异按规格顺序分摊，保持总库存 = 各规格之和
        await adjustSkuStockForDiff(tx, item.productId, applied);

        const after = await tx.product.findUnique({
          where: { id: item.productId },
          select: { stock: true },
        });
        await tx.stockLog.create({
          data: {
            productId: item.productId,
            type: "ADJUST",
            quantity: diff,
            balanceAfter: after?.stock ?? 0,
            remark: `盘点单 ${st.stocktakeNo}`,
          },
        });
      }

      await tx.stocktake.update({
        where: { id: st.id },
        data: { status: "CONFIRMED", confirmedAt: new Date() },
      });

      return { ok: true as const, diffCount, gainQty, lossQty };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || "确认盘点失败" };
  }
}

// 取消盘点（仅 DRAFT）
export async function cancelStocktake(args: StocktakeActionInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z.object({ stocktakeId: z.string().min(1) }).safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    const r = await prisma.stocktake.updateMany({
      where: { id: parsed.data.stocktakeId, status: "DRAFT" },
      data: { status: "CANCELLED" },
    });
    if (r.count === 0) return { ok: false, error: "盘点单不存在或已处理" };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "取消盘点失败" };
  }
}

export async function listStocktakes(
  args: StocktakeListInput | undefined,
  _ctx: Ctx
): Promise<StocktakeListResult> {
  const [list, total] = await Promise.all([
    prisma.stocktake.findMany({
      orderBy: { createdAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
      include: {
        items: { select: { diff: true } },
      },
    }),
    prisma.stocktake.count(),
  ]);
  const staffIds = [...new Set(list.map((s) => s.staffId).filter(Boolean))] as string[];
  const staffs = staffIds.length
    ? await prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const staffNameById = new Map(staffs.map((u) => [u.id, u.name]));

  const stocktakes = list.map((s) => {
    let gainCount = 0, gainQty = 0, lossCount = 0, lossQty = 0;
    for (const it of s.items) {
      if (it.diff > 0) { gainCount += 1; gainQty += it.diff; }
      else if (it.diff < 0) { lossCount += 1; lossQty += -it.diff; }
    }
    return {
      id: s.id,
      stocktakeNo: s.stocktakeNo,
      status: s.status,
      remark: s.remark,
      staffName: s.staffId ? staffNameById.get(s.staffId) ?? null : null,
      itemCount: s.items.length,
      gainCount,
      gainQty,
      lossCount,
      lossQty,
      createdAt: s.createdAt.toISOString(),
      confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null,
    };
  });
  return { stocktakes, total };
}

export async function getStocktakeDetail(args: { stocktakeId: string }, _ctx: Ctx): Promise<StocktakeDetail> {
  const st = await prisma.stocktake.findUnique({
    where: { id: args?.stocktakeId },
    include: {
      items: { include: { product: { select: { name: true, barcode: true } } } },
    },
  });
  if (!st) throw new Error("盘点单不存在");
  const staffs = st.staffId
    ? await prisma.user.findUnique({ where: { id: st.staffId }, select: { name: true } })
    : null;
  return {
    id: st.id,
    stocktakeNo: st.stocktakeNo,
    status: st.status,
    remark: st.remark,
    staffName: staffs?.name ?? null,
    createdAt: st.createdAt.toISOString(),
    confirmedAt: st.confirmedAt ? st.confirmedAt.toISOString() : null,
    items: st.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.product.name,
      barcode: i.product.barcode,
      bookQty: i.bookQty,
      actualQty: i.actualQty,
      diff: i.diff,
    })),
  };
}