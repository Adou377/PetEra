// 服务业务 handler（迁移自 src/app/(app)/services/actions.ts 服务端函数体）
// requireRole("BOSS") 由 dispatcher 的 role 选项替代（registerChannel(..., { role: "BOSS" })）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { Ctx } from "../src/ipc";
import type {
  ServiceView,
  ServiceCategoryView,
  CreateCategoryInput,
  CreateServiceInput,
  UpdateServiceInput,
  ServiceCreateResult,
  ServiceActionResult,
} from "@/lib/contract/services";

export async function listServices(_args: unknown, _ctx: Ctx): Promise<ServiceView[]> {
  const services = await prisma.service.findMany({
    orderBy: [{ category: { sortOrder: "asc" } }, { name: "asc" }],
    include: { category: true },
  });

  return services.map((s) => ({
    id: s.id,
    categoryId: s.categoryId,
    categoryName: s.category.name,
    name: s.name,
    standardPrice: Number(s.standardPrice),
    durationMin: s.durationMin,
    commissionType: s.commissionType,
    commissionRate: s.commissionRate === null ? null : Number(s.commissionRate),
    commissionFixed:
      s.commissionFixed === null ? null : Number(s.commissionFixed),
    status: s.status,
  }));
}

export async function listServiceCategories(
  _args: unknown,
  _ctx: Ctx
): Promise<ServiceCategoryView[]> {
  const cats = await prisma.serviceCategory.findMany({
    orderBy: { sortOrder: "asc" },
  });
  return cats.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder }));
}

const createCategorySchema = z.object({
  name: z.string().min(1, "分类名称必填").max(20),
});

export async function createServiceCategory(
  args: CreateCategoryInput,
  _ctx: Ctx
): Promise<ServiceCreateResult> {
  const parsed = createCategorySchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  try {
    const cat = await prisma.serviceCategory.create({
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

const createServiceSchema = z.object({
  categoryId: z.string().min(1, "请选择分类"),
  name: z.string().min(1, "服务名称必填").max(40),
  standardPrice: z.number().positive("标准价格必须大于 0"),
  durationMin: z.number().int().min(0).max(600).nullable().optional(),
  commissionType: z.enum(["FIXED", "PERCENT"]),
  commissionRate: z.number().min(0).max(100).nullable().optional(),
  commissionFixed: z.number().nonnegative().nullable().optional(),
});

export async function createService(
  args: CreateServiceInput,
  _ctx: Ctx
): Promise<ServiceCreateResult> {
  const parsed = createServiceSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const d = parsed.data;
  if (
    (d.commissionType === "FIXED" && (d.commissionFixed ?? 0) <= 0) ||
    (d.commissionType === "PERCENT" && (d.commissionRate ?? 0) <= 0)
  ) {
    return { ok: false, error: "请填写对应方式的提成数值" };
  }

  try {
    const svc = await prisma.service.create({
      data: {
        categoryId: d.categoryId,
        name: d.name,
        standardPrice: d.standardPrice,
        durationMin: d.durationMin ?? null,
        commissionType: d.commissionType,
        commissionRate: d.commissionType === "PERCENT" ? d.commissionRate : null,
        commissionFixed:
          d.commissionType === "FIXED" ? d.commissionFixed : null,
        status: "ON_SALE",
      },
    });
    return { ok: true, id: svc.id };
  } catch {
    return { ok: false, error: "创建服务失败" };
  }
}

const updateServiceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1, "服务名称必填").max(40),
  standardPrice: z.number().positive("标准价格必须大于 0"),
  durationMin: z.number().int().min(0).max(600).nullable().optional(),
  commissionType: z.enum(["FIXED", "PERCENT"]),
  commissionRate: z.number().min(0).max(100).nullable().optional(),
  commissionFixed: z.number().nonnegative().nullable().optional(),
});

export async function updateService(
  args: UpdateServiceInput,
  _ctx: Ctx
): Promise<ServiceActionResult> {
  const parsed = updateServiceSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const d = parsed.data;
  if (
    (d.commissionType === "FIXED" && (d.commissionFixed ?? 0) <= 0) ||
    (d.commissionType === "PERCENT" && (d.commissionRate ?? 0) <= 0)
  ) {
    return { ok: false, error: "请填写对应方式的提成数值" };
  }

  try {
    await prisma.service.update({
      where: { id: d.id },
      data: {
        name: d.name,
        standardPrice: d.standardPrice,
        durationMin: d.durationMin ?? null,
        commissionType: d.commissionType,
        commissionRate: d.commissionType === "PERCENT" ? d.commissionRate : null,
        commissionFixed:
          d.commissionType === "FIXED" ? d.commissionFixed : null,
      },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新服务失败" };
  }
}

// 服务上下架：状态必须落在枚举内（同 updateProductStatus —— 非法值落库会被
// where: { status: "ON_SALE" } 的查询静默漏掉，服务从收银台 / 预约表单消失）
const serviceStatusSchema = z.object({
  serviceId: z.string().min(1, "请选择服务"),
  status: z.enum(["ON_SALE", "OFF_SALE"]),
});

export async function updateServiceStatus(
  args: { serviceId: string; status: "ON_SALE" | "OFF_SALE" },
  _ctx: Ctx
): Promise<ServiceActionResult> {
  const parsed = serviceStatusSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    await prisma.service.update({
      where: { id: parsed.data.serviceId },
      data: { status: parsed.data.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}