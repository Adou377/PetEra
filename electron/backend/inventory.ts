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
  ListStockLogsInput,
  ListStockLogsResult,
  ListBatchesInput,
  ListBatchesResult,
  StocktakeListInput,
  StocktakeListResult,
  StocktakeDetail,
  StocktakeItemInput,
  StocktakeActionInput,
  StocktakeImportResult,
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
      brandId: p.brandId,
      brandName: p.brandRef?.name ?? null,
      supplierId: p.supplierId,
      supplierName: p.supplier?.name ?? null,
      spec: p.spec,
      barcode: p.barcode,
      costPrice: Number(p.costPrice),
      retailPrice: Number(p.retailPrice),
      stock: p.stock,
      warningThreshold: p.warningThreshold,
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
  brandId: z.string().optional().nullable(),
  supplierId: z.string().optional().nullable(),
  spec: z.string().max(50).optional().nullable(),
  barcode: z.string().max(30).optional().nullable(),
  // 有规格时价格/库存由规格汇总，故允许缺省
  costPrice: z.number().nonnegative("进价不能为负").optional(),
  retailPrice: z.number().positive("零售价必须大于 0").optional(),
  stock: z.number().int().min(0, "库存不能为负").optional(),
  warningThreshold: z.number().int().min(0),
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
          brandId: d.brandId || null,
          supplierId: d.supplierId || null,
          spec: d.spec || null,
          barcode: d.barcode || null,
          costPrice,
          retailPrice,
          stock: totalStock,
          warningThreshold: d.warningThreshold,
          status: "ON_SALE",
        },
      });

      // 初始库存记入库流水，并生成默认批次（P1-B）
      if (totalStock > 0) {
        if (skus.length > 0) {
          // P2-8：多规格商品**按规格建批次** —— 一个批次只属于一个规格。
          //   建一个商品级批次再把规格货记在它头上，会让批次台账从建档起就串味。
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
              const skuBatch = await tx.productBatch.create({
                data: {
                  productId: p.id,
                  skuId: created.id,
                  batchNo: genBatchNo(),
                  quantity: s.stock,
                  productionDate: null,
                  expiryDate: null,
                },
              });
              await tx.stockLog.create({
                data: {
                  productId: p.id,
                  type: "PURCHASE_IN",
                  quantity: s.stock,
                  balanceAfter: running,
                  batchId: skuBatch.id,
                  skuId: created.id,
                  remark: `初始库存 · ${s.name}`,
                },
              });
            }
          }
        } else {
          // 无规格商品：单个商品级批次
          const batch = await tx.productBatch.create({
            data: {
              productId: p.id,
              skuId: null,
              batchNo: genBatchNo(),
              quantity: totalStock,
              productionDate: null,
              expiryDate: null,
            },
          });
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

      // 多规格商品必须指定规格入库：否则商品总库存涨了、规格库存没涨，
      //   破坏「商品总库存 = Σ 规格库存」不变量；下次盘点确认会按 Σ 规格回写商品总库存，
      //   把多出来的量直接抹掉（无声数据丢失）。前端已强制选规格，后端同样要拦。
      const skuList = await tx.productSku.findMany({
        where: { productId },
        select: { id: true },
      });
      if (skuList.length > 0 && !skuId) {
        throw new Error("该商品有多个规格，请选择规格入库");
      }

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
      // P2-8：批次带规格维度 —— 同号批次也必须同规格，
      //   否则小包的货会被并进大包的批次，批次台账从一开始就串了。
      const batchNo = parsed.data.batchNo?.trim() || genBatchNo();
      let batch = await tx.productBatch.findFirst({
        where: { productId, batchNo, skuId: skuId ?? null },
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
            skuId: skuId ?? null,
            batchNo,
            quantity,
            productionDate,
            expiryDate,
          },
        });
      }

      // 商品库存 + 效期（取最新入库批次效期，可空；为空时不覆盖原值）
      // P2-6：原子递增，不能读-改-写（`product.stock + quantity`）。
      //   读-改-写在并发入库下会丢增量（两个事务读到同一个旧值，各写各的）。
      //   同文件另两处（SKU 入库 increment、出库条件 decrement）本来就是原子的，
      //   这里改为对齐，不再是唯一一处非原子写法。
      //   多规格商品的规格库存与商品总库存同步递增，保持「总库存 = Σ 规格库存」。
      await tx.product.update({
        where: { id: productId },
        data: {
          stock: { increment: quantity },
          ...(expiryDate ? { expiryDate } : {}),
        },
      });
      // 回读真实库存作为流水余额（并发下可能大于本次增量之和）
      const updated = await tx.product.findUnique({
        where: { id: productId },
        select: { stock: true },
      });
      const after = updated?.stock ?? 0;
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

// 商品上下架：状态必须落在枚举内。历史上直接把 args.status 落库，
// 任意字符串都能写进 enum 字段；非法值落库后会被所有 where: { status: "ON_SALE" }
// 的查询静默漏掉 —— 商品从收银台消失，且全程无报错。
const productStatusSchema = z.object({
  productId: z.string().min(1, "请选择商品"),
  status: z.enum(["ON_SALE", "OFF_SALE"]),
});

export async function updateProductStatus(args: StockStatusInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = productStatusSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    await prisma.product.update({
      where: { id: parsed.data.productId },
      data: { status: parsed.data.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}

export async function listStockLogs(
  args: ListStockLogsInput,
  _ctx: Ctx
): Promise<ListStockLogsResult> {
  // P2-12：分页 —— 原实现固定 take: 50，商品流水多了就看不到历史。
  const where = { productId: args?.productId };
  const [logs, total] = await Promise.all([
    prisma.stockLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
      include: {
        batch: { select: { batchNo: true } },
        sku: { select: { name: true } },
      },
    }),
    prisma.stockLog.count({ where }),
  ]);

  const orderIds = [...new Set(logs.map((l) => l.orderId).filter(Boolean))] as string[];
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, orderNo: true },
      })
    : [];
  const orderNoById = new Map(orders.map((o) => [o.id, o.orderNo]));

  return {
    logs: logs.map((l) => ({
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
    })),
    total,
  };
}

// ============ P1-B：批次列表 ============

export async function listBatches(
  args: ListBatchesInput,
  _ctx: Ctx
): Promise<ListBatchesResult> {
  // P2-12：分页 —— 原实现固定 take: 200，批次多了同样看不到历史。
  const where = {
    ...(args?.productId ? { productId: args.productId } : {}),
    quantity: { gt: 0 },
  };
  const [batches, total] = await Promise.all([
    prisma.productBatch.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
      include: { sku: { select: { name: true } } },
    }),
    prisma.productBatch.count({ where }),
  ]);
  const now = new Date();
  return {
    batches: batches.map((b) => ({
      id: b.id,
      batchNo: b.batchNo,
      quantity: b.quantity,
      productionDate: b.productionDate ? b.productionDate.toISOString() : null,
      expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
      createdAt: b.createdAt.toISOString(),
      expiryStatus: expiryStatusOf(b.expiryDate, now),
      // P2-8：规格名 —— 同商品多规格时批次列表必须能区分
      skuName: b.sku?.name ?? null,
    })),
    total,
  };
}

// ============ P1-B：盘点 ============

// 创建盘点单：快照全部启售商品账面数（bookQty = 当前 stock，actualQty 默认 = bookQty）
//
// P1-8：多规格商品按**规格**建明细（每个规格一行），无规格商品建商品维度行。
//   规格维度是扫规格条码能精确落地的前提 —— 只把规格实盘汇总到商品维度再「按顺序分摊」
//   到规格是不对的（盘盈全进第一个规格、盘亏按顺序扣，与实际盘到的分布不符）。
export async function createStocktake(args: { remark?: string }, _ctx: Ctx): Promise<ActionResult> {
  const remark = (args?.remark ?? "").trim() || undefined;
  try {
    const products = await prisma.product.findMany({
      where: { status: "ON_SALE" },
      select: {
        id: true,
        stock: true,
        skus: {
          select: { id: true, stock: true },
          orderBy: { sortOrder: "asc" },
        },
      },
      orderBy: { name: "asc" },
    });
    type StocktakeLineInput = {
      productId: string;
      skuId: string | null;
      bookQty: number;
      actualQty: number;
      diff: number;
    };
    const items: StocktakeLineInput[] = products.flatMap(
      (p): StocktakeLineInput[] =>
        p.skus.length > 0
          ? p.skus.map((s) => ({
              productId: p.id,
              skuId: s.id,
              bookQty: s.stock,
              actualQty: s.stock,
              diff: 0,
            }))
          : [
              {
                productId: p.id,
                skuId: null,
                bookQty: p.stock,
                actualQty: p.stock,
                diff: 0,
              },
            ]
    );
    // 建单重试：单号有唯一索引，并发建单可能撞号（P2002）。
    //   撞号时重新取下一个号再试，最多 5 次 —— 单机单老板场景几乎不会触发，
    //   但「扫一次枪建一张盘点单」的手势重复足以命中，重试比直接失败友好。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const stocktakeNo = await nextStocktakeNo();
      try {
        const st = await prisma.stocktake.create({
          data: {
            stocktakeNo,
            status: "DRAFT",
            remark,
            // 刻意不记经办人：单机单老板形态，盘点由唯一操作者完成。
            // 员工名册（Staff，不参与登录）与登录账号（User）是两个独立域，无法自动映射。
            staffId: undefined,
            items: { create: items },
          },
        });
        return { ok: true, id: st.id };
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code !== "P2002") throw e;
      }
    }
    return { ok: false, error: "创建盘点单失败：单号冲突，请重试" };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "创建盘点单失败" };
  }
}

// 盘点单号：PD + yyyyMMdd + 当日 3 位序号
//
// 单号有唯一索引（Stocktake_stocktakeNo_key），所以重复不会脏数据，
// 但 count + 1 在并发下会算到同一个号 → 撞唯一约束 → 建单直接失败。
// 改为「取当日已存在的最大序号 + 1」：
//   · 用 max 而非 count —— 中间作废/删除过的单号不会被重复利用
//   · 撞号时由 createStocktake 捕获 P2002 后重试下一个号
async function nextStocktakeNo(): Promise<string> {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const prefix = `PD${date}-`;
  const existing = await prisma.stocktake.findMany({
    where: { stocktakeNo: { startsWith: prefix } },
    select: { stocktakeNo: true },
  });
  let max = 0;
  for (const row of existing) {
    const seq = Number.parseInt(row.stocktakeNo.slice(prefix.length), 10);
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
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
//
// 历史实现的三处静默丢数据（全部已修）：
//   1. 未匹配到商品的条码被 `continue` 跳过，只要有一行匹配成功就整体返回「成功」——
//      用户不知道哪些数据根本没导进去；
//   2. 同一条码在文件里出现多次时，后一行覆盖前一行，只有最后一个数生效；
//   3. 同一条码对应多个商品时（历史数据 / 商品码与规格码撞车），
//      Map 构造时后者覆盖前者，无法判定该写到哪个商品。
// 现在：重复条码与歧义条码**直接拒绝并说明原因**；部分匹配时逐条报告未导入的条码与原因。
export async function importStocktakeItems(
  args: { stocktakeId: string; rows: { barcode: string; actualQty: number }[] },
  _ctx: Ctx
): Promise<StocktakeImportResult> {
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

    // 1. 同一条码在文件里出现多次 → 只有最后一个数生效，先拒绝让用户合并
    const countByBarcode = new Map<string, number>();
    for (const r of rows) {
      countByBarcode.set(r.barcode, (countByBarcode.get(r.barcode) ?? 0) + 1);
    }
    const duplicated = [...countByBarcode.entries()]
      .filter(([, c]) => c > 1)
      .map(([bc]) => bc);
    if (duplicated.length > 0) {
      return {
        ok: false,
        error: `导入数据中有重复条码（${duplicated.slice(0, 5).join("、")}${duplicated.length > 5 ? " 等" : ""}），同一商品只能有一行实盘数，请先合并`,
      };
    }

    // 2. 条码 → 商品 / 规格：同一条码既命中商品又命中规格（或多个商品）时无法判定归属，拒绝导入
    const products = await prisma.product.findMany({
      where: { barcode: { in: [...countByBarcode.keys()] } },
      select: { id: true, barcode: true },
    });
    const skus = await prisma.productSku.findMany({
      where: { barcode: { in: [...countByBarcode.keys()] } },
      select: { id: true, barcode: true, productId: true },
    });
    const productIdsByBarcode = new Map<string, string[]>();
    for (const p of products) {
      const key = p.barcode!;
      const list = productIdsByBarcode.get(key) ?? [];
      list.push(p.id);
      productIdsByBarcode.set(key, list);
    }
    const skuIdsByBarcode = new Map<string, string[]>();
    for (const s of skus) {
      const key = s.barcode!;
      const list = skuIdsByBarcode.get(key) ?? [];
      list.push(s.id);
      skuIdsByBarcode.set(key, list);
    }
    const ambiguous = [
      ...[...productIdsByBarcode.entries()].filter(([, ids]) => ids.length > 1),
      ...[...skuIdsByBarcode.entries()].filter(([, ids]) => ids.length > 1),
      // 同一条码既是商品码又是规格码
      ...[...productIdsByBarcode.keys()].filter((bc) => skuIdsByBarcode.has(bc)),
    ];
    if (ambiguous.length > 0) {
      return {
        ok: false,
        error: `条码对应多个商品或规格，无法导入（${ambiguous.join("、")}），请先修正条码`,
      };
    }
    const productIdByBarcode = new Map(
      [...productIdsByBarcode.entries()].map(([bc, ids]) => [bc, ids[0]!])
    );
    const skuIdByBarcode = new Map(
      [...skuIdsByBarcode.entries()].map(([bc, ids]) => [bc, ids[0]!])
    );

    // 3. 商品 / 规格 → 盘点明细
    const items = await prisma.stocktakeItem.findMany({
      where: { stocktakeId },
      select: { id: true, productId: true, skuId: true, bookQty: true },
    });
    // 商品维度明细（skuId = null）
    const itemByProductId = new Map(
      items.filter((i) => !i.skuId).map((i) => [i.productId, i])
    );
    // 规格维度明细
    const itemBySkuId = new Map(
      items.filter((i) => i.skuId).map((i) => [i.skuId!, i])
    );

    let matched = 0;
    const skipped: { barcode: string; reason: string }[] = [];
    for (const r of rows) {
      // 规格条码优先：多规格商品的实盘必须落到规格明细上
      const skuId = skuIdByBarcode.get(r.barcode);
      if (skuId) {
        const item = itemBySkuId.get(skuId);
        if (!item) {
          skipped.push({ barcode: r.barcode, reason: "该规格不在本盘点单内" });
          continue;
        }
        matched += 1;
        await prisma.stocktakeItem.update({
          where: { id: item.id },
          data: { actualQty: r.actualQty, diff: r.actualQty - item.bookQty },
        });
        continue;
      }

      const productId = productIdByBarcode.get(r.barcode);
      if (!productId) {
        skipped.push({ barcode: r.barcode, reason: "系统中没有该条码的商品或规格" });
        continue;
      }
      const item = itemByProductId.get(productId);
      if (!item) {
        skipped.push({
          barcode: r.barcode,
          reason: "该商品有规格，请扫规格条码（商品总条码不适用于多规格商品）",
        });
        continue;
      }
      matched += 1;
      await prisma.stocktakeItem.update({
        where: { id: item.id },
        data: { actualQty: r.actualQty, diff: r.actualQty - item.bookQty },
      });
    }
    if (matched === 0) {
      const detail = skipped
        .slice(0, 5)
        .map((s) => `${s.barcode}（${s.reason}）`)
        .join("、");
      return {
        ok: false,
        error: `未匹配到任何商品${detail ? `：${detail}${skipped.length > 5 ? " 等" : ""}` : "（请检查条码）"}`,
      };
    }
    return { ok: true, matched, skipped };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "导入失败" };
  }
}

// P0-4：把盘点差异分摊到规格库存（商品维度盘点 → 规格维度同步），
// 盘盈计入首个规格，盘亏按规格顺序扣减，避免商品总库存与规格库存之和脱节。
//
// P2-8：返回**每个规格实际分摊到的量**，让批次同步能用同一份分摊明细落位 ——
//   否则规格库存按顺序分摊、批次却按另一个口径调整，两边对不上。
async function adjustSkuStockForDiff(
  tx: Tx,
  productId: string,
  delta: number
): Promise<Map<string, number>> {
  const spread = new Map<string, number>();
  if (delta === 0) return spread;

  const skus = await tx.productSku.findMany({
    where: { productId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, stock: true },
  });
  if (skus.length === 0) return spread;

  if (delta > 0) {
    const first = skus[0]!;
    await tx.productSku.update({
      where: { id: first.id },
      data: { stock: { increment: delta } },
    });
    spread.set(first.id, delta);
    return spread;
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
    spread.set(sku.id, take);
    need -= take;
  }
  return spread;
}

// 盘点差异同步批次：保持「Σ 批次数量 == 商品库存」这一不变量。
//   · 盘盈：加到该商品**最早到期**的批次（不论当前余量 —— 余量为 0 的批次仍带着效期信息，
//     计入其中才能让后续 FEFO 出库按效期先出它）。
//   · 盘亏：按 FEFO 从有余量的批次扣。批次余量不足时剩余部分不再扣批次
//     （商品库存已按条件扣减；批次是台账，不允许扣成负数）。
//   · 该商品**没有任何批次**时（老数据 / 无批次库存）：差异全部落在「无批次库存」上，
//     不凭空造批次 —— 造出来的批次没有效期来源，反而会让批次台账看起来比实际更可信。
//   历史缺陷：盘点只改商品 / 规格库存，不动批次，导致批次总量与商品库存脱节 ——
//   后续出库会因「批次余量不足」退化到直接从商品库存扣的兜底路径，
//   批次台账与效期预警双双失真。
// P2-8：批次带规格维度，盘点差异必须落到**同规格**的批次上 ——
//   否则小包盘盈会加到大包的批次，两边的批次台账同时失真。
async function adjustBatchStockForDiff(
  tx: Tx,
  productId: string,
  delta: number,
  skuId?: string | null
): Promise<void> {
  if (delta === 0) return;

  // 规格维度：只看该规格自己的批次；无规格商品看商品级批次。
  const skuFilter = skuId ? { skuId } : { skuId: null };

  if (delta > 0) {
    const all = await tx.productBatch.findMany({
      where: { productId, ...skuFilter },
      select: { id: true, quantity: true, expiryDate: true, createdAt: true },
    });
    if (all.length === 0) return; // 无批次库存：不造批次
    all.sort((a, b) => {
      const ea = a.expiryDate ? a.expiryDate.getTime() : Infinity;
      const eb = b.expiryDate ? b.expiryDate.getTime() : Infinity;
      if (ea !== eb) return ea - eb;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });
    await tx.productBatch.update({
      where: { id: all[0]!.id },
      data: { quantity: { increment: delta } },
    });
    return;
  }

  // 盘亏：只扣有余量的批次，按 FEFO 顺序
  let remaining = -delta;
  const batches = await tx.productBatch.findMany({
    where: { productId, ...skuFilter, quantity: { gt: 0 } },
    select: { id: true, quantity: true, expiryDate: true, createdAt: true },
  });
  batches.sort((a, b) => {
    const ea = a.expiryDate ? a.expiryDate.getTime() : Infinity;
    const eb = b.expiryDate ? b.expiryDate.getTime() : Infinity;
    if (ea !== eb) return ea - eb;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantity, remaining);
    if (take <= 0) continue;
    await tx.productBatch.update({
      where: { id: batch.id },
      data: { quantity: { decrement: take } },
    });
    remaining -= take;
  }
  // remaining > 0：批次台账总量本就小于商品库存（历史数据不一致），
  //   批次不得扣成负数，超出部分不再调整。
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

      // 按商品分组：一个商品要么是**规格维度**（多条 skuId 行，P1-8 起的新盘点单），
      // 要么是**商品维度**（一条 skuId=null 行：无规格商品与历史盘点单）。
      const byProduct = new Map<string, (typeof st.items)[number][]>();
      for (const item of st.items) {
        const list = byProduct.get(item.productId) ?? [];
        list.push(item);
        byProduct.set(item.productId, list);
      }

      for (const [productId, items] of byProduct) {
        const skuItems = items.filter((i) => i.skuId);

        // ============ 规格维度：逐规格精确调整 ============
        if (skuItems.length > 0) {
          // 实际库存变动量（盘亏超过现库存时与账面差异不等）
          const appliedByItemId = new Map<string, number>();
          for (const item of items) {
            const diff = item.actualQty - item.bookQty;
            await tx.stocktakeItem.update({
              where: { id: item.id },
              data: { diff },
            });
            if (diff === 0 || !item.skuId) continue;
            diffCount += 1;

            let applied = diff;
            if (diff > 0) {
              await tx.productSku.update({
                where: { id: item.skuId },
                data: { stock: { increment: diff } },
              });
            } else {
              const need = -diff;
              const r = await tx.productSku.updateMany({
                where: { id: item.skuId, stock: { gte: need } },
                data: { stock: { decrement: need } },
              });
              if (r.count === 0) {
                // 现库存不足以扣至 0，按实际扣到 0
                const sku = await tx.productSku.findUnique({
                  where: { id: item.skuId },
                  select: { stock: true },
                });
                const current = sku?.stock ?? 0;
                await tx.productSku.update({
                  where: { id: item.skuId },
                  data: { stock: 0 },
                });
                await tx.stocktakeItem.update({
                  where: { id: item.id },
                  data: { diff: -current, actualQty: item.bookQty - current },
                });
                applied = -current;
              }
            }
            appliedByItemId.set(item.id, applied);
            if (applied > 0) gainQty += applied;
            else lossQty += -applied;
          }

          // 商品总库存 = Σ 各规格库存
          const skuSum = await tx.productSku.aggregate({
            where: { productId },
            _sum: { stock: true },
          });
          const newStock = skuSum._sum.stock ?? 0;
          const before = await tx.product.findUnique({
            where: { id: productId },
            select: { stock: true },
          });
          const productDelta = newStock - (before?.stock ?? 0);
          await tx.product.update({
            where: { id: productId },
            data: { stock: newStock },
          });
          // P2-8：批次同步必须**按规格逐个**做 —— 批次属于规格，不属于商品。
          //   把所有规格的差异合并成一个商品级 delta 再落到某个批次上，
          //   会让 A 规格的盘盈记到 B 规格的批次里。
          for (const item of skuItems) {
            const applied = appliedByItemId.get(item.id);
            if (applied === undefined || applied === 0) continue;
            await adjustBatchStockForDiff(tx, productId, applied, item.skuId);
          }
          // 规格差异合计与商品总差不一致时（历史数据规格不齐），把差额落到商品级批次
          const skuDeltaSum = [...appliedByItemId.values()].reduce((s, v) => s + v, 0);
          const residual = productDelta - skuDeltaSum;
          if (residual !== 0) {
            await adjustBatchStockForDiff(tx, productId, residual, null);
          }

          // 日志：每个规格一条（balanceAfter 记商品总库存，与 deductStockFEFO 口径一致）
          const after = await tx.product.findUnique({
            where: { id: productId },
            select: { stock: true },
          });
          for (const item of skuItems) {
            const applied = appliedByItemId.get(item.id);
            if (applied === undefined || applied === 0) continue;
            await tx.stockLog.create({
              data: {
                productId,
                type: "ADJUST",
                quantity: applied,
                balanceAfter: after?.stock ?? 0,
                skuId: item.skuId!,
                remark: `盘点单 ${st.stocktakeNo}`,
              },
            });
          }
          continue;
        }

        // ============ 商品维度（无规格商品 / 历史盘点单）============
        const item = items[0]!;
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
            where: { id: productId },
            data: { stock: { increment: diff } },
          });
        } else {
          const need = -diff;
          const r = await tx.product.updateMany({
            where: { id: productId, stock: { gte: need } },
            data: { stock: { decrement: need } },
          });
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { stock: true },
          });
          if (r.count === 0) {
            // 现库存不足以扣至 0，按实际扣到 0
            const current = product?.stock ?? 0;
            await tx.product.update({
              where: { id: productId },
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

        // 历史盘点的多规格商品只有商品维度一行：差异按规格顺序分摊，保持总库存 = 各规格之和
        const skuSpread = await adjustSkuStockForDiff(tx, productId, applied);

        // P2-8：批次同步用**同一份规格分摊明细** —— 批次属于规格，不属于商品。
        //   规格库存分摊到哪，批次就得调整到哪，两边口径必须一致。
        if (skuSpread.size > 0) {
          for (const [skuId, spread] of skuSpread) {
            await adjustBatchStockForDiff(tx, productId, spread, skuId);
          }
        } else {
          // 无规格商品：差异落到商品级批次
          await adjustBatchStockForDiff(tx, productId, applied, null);
        }

        const after = await tx.product.findUnique({
          where: { id: productId },
          select: { stock: true },
        });
        await tx.stockLog.create({
          data: {
            productId,
            type: "ADJUST",
            // 记实际库存变动量（applied），不是账面差异 diff ——
            // 盘亏超过现库存时两者不等（diff=-5、实扣 -3），记 diff 会与余额对不上
            quantity: applied,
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
    ? await prisma.staff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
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
      items: {
        include: {
          product: { select: { name: true, barcode: true } },
          sku: { select: { name: true, barcode: true } },
        },
      },
    },
  });
  if (!st) throw new Error("盘点单不存在");
  const staffs = st.staffId
    ? await prisma.staff.findUnique({ where: { id: st.staffId }, select: { name: true } })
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
      skuName: i.sku?.name ?? null,
      skuBarcode: i.sku?.barcode ?? null,
      barcode: i.product.barcode,
      bookQty: i.bookQty,
      actualQty: i.actualQty,
      diff: i.diff,
    })),
  };
}