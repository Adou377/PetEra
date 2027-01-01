// 套餐业务 handler（迁移自 src/app/(app)/packages/actions.ts 服务端函数体）
// requireAuth() 由 dispatcher 鉴权替代。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  computePackageRedemptionRate,
  computePackageUsages,
  packageQuotas,
  redemptionKindOf,
} from "@/lib/dashboard-core";
import type { Ctx } from "../src/ipc";
import type {
  PackageTypeView,
  CreatePackageTypeInput,
  PackageCreateResult,
  PackageActionResult,
  SoldPackageView,
  RedemptionListInput,
  RedemptionListResult,
  PackageFormData,
} from "@/lib/contract/packages";

// ============ 套餐类型管理 ============

// 过期套餐自动置为 EXPIRED（启动 / 列表时调用，幂等）
export async function syncExpiredPackages(): Promise<number> {
  const result = await prisma.package.updateMany({
    where: { status: "ACTIVE", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return result.count;
}

export async function listPackageTypes(_args: unknown, _ctx: Ctx): Promise<PackageTypeView[]> {
  await syncExpiredPackages();
  const types = await prisma.packageType.findMany({
    orderBy: { createdAt: "asc" },
    include: {
      items: {
        include: { service: { select: { name: true } }, product: { select: { name: true } } },
      },
      packages: {
        include: {
          redemptions: {
            include: { orderItem: { select: { redeemKind: true } } },
          },
        },
      },
    },
  });

  return types.map((t) => {
    // 次数口径按项目类型分列（与结算时的核销限制一致）
    const quotas = packageQuotas(t.items);
    const usages = computePackageUsages(
      t.packages.map((p) => ({
        packageId: p.id,
        status: p.status,
        price: Number(t.price),
        quotas,
        usages: p.redemptions.map((r) => ({
          kind: redemptionKindOf(r.redeemKind ?? r.orderItem?.redeemKind ?? null),
          quantity: r.quantity,
        })),
      }))
    );
    // 核销率分母是总可核销次数，不是套餐张数 ——
    // 历史口径用张数当分母，次卡（1 张含 10 次）核销满会算出 1000%。
    const rate = computePackageRedemptionRate(usages);
    return {
      id: t.id,
      kind: t.kind,
      name: t.name,
      price: Number(t.price),
      validMonths: t.validMonths,
      status: t.status,
      items: t.items.map((i) => ({
        id: i.id,
        kind: i.kind as "SERVICE" | "PRODUCT",
        name: i.service?.name ?? i.product?.name ?? "",
        quantity: i.quantity,
      })),
      soldCount: t.packages.length,
      redeemedCount: rate.redeemedTimes,
      totalTimes: rate.totalTimes,
      redemptionRate: rate.rate,
      createdAt: t.createdAt.toISOString(),
    };
  });
}

// 新建套餐：需选择服务/商品构成
const createPackageTypeSchema = z.object({
  kind: z.enum(["COUNT", "COMBO"]),
  name: z.string().min(1, "套餐名称必填").max(40),
  price: z.number().positive("价格必须大于 0"),
  validMonths: z.number().int().min(1, "有效期至少 1 个月"),
  items: z
    .array(
      z.object({
        kind: z.enum(["SERVICE", "PRODUCT"]),
        refId: z.string().min(1),
        quantity: z.number().int().min(1),
      })
    )
    .min(1, "至少包含一个项目"),
});

export async function createPackageType(
  args: CreatePackageTypeInput,
  _ctx: Ctx
): Promise<PackageCreateResult> {
  const parsed = createPackageTypeSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  // 次卡只允许单一服务
  if (parsed.data.kind === "COUNT") {
    if (parsed.data.items.length > 1) {
      return { ok: false, error: "次卡仅支持单一服务固定次数" };
    }
    if (parsed.data.items[0].kind !== "SERVICE") {
      return { ok: false, error: "次卡仅支持服务项目" };
    }
  }

  const data = parsed.data;

  try {
    const pkg = await prisma.packageType.create({
      data: {
        kind: data.kind,
        name: data.name,
        price: data.price,
        validMonths: data.validMonths,
        items: {
          create: data.items.map((i) => ({
            kind: i.kind,
            serviceId: i.kind === "SERVICE" ? i.refId : undefined,
            productId: i.kind === "PRODUCT" ? i.refId : undefined,
            quantity: i.quantity,
          })),
        },
      },
    });
    return { ok: true, id: pkg.id };
  } catch {
    return { ok: false, error: "创建套餐失败，请重试" };
  }
}

export async function togglePackageStatus(
  args: { packageTypeId: string; status: "ON_SALE" | "OFF_SALE" },
  _ctx: Ctx
): Promise<PackageActionResult> {
  try {
    await prisma.packageType.update({
      where: { id: args.packageTypeId },
      data: { status: args.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}

// ============ 已售套餐 ============

export async function listSoldPackages(_args: unknown, _ctx: Ctx): Promise<SoldPackageView[]> {
  await syncExpiredPackages();
  const packages = await prisma.package.findMany({
    orderBy: { purchasedAt: "desc" },
    include: {
      member: { select: { name: true, phone: true } },
      packageType: {
        select: {
          name: true,
          kind: true,
          items: {
            include: {
              service: { select: { name: true } },
              product: { select: { name: true } },
            },
          },
        },
      },
      redemptions: {
        include: { orderItem: { select: { redeemKind: true } } },
      },
    },
  });

  return packages.map((p) => {
    // 已用 / 剩余次数按**项目类型分列**（与结算时的核销限制一致）：
    // 汇总口径（总次数 − 总核销）在 COMBO 套餐上会失真 ——
    // 服务 3 次用满、洗护 2 次没用，汇总说「剩 2 次」，实际服务已 0 次，
    // 收银台核销服务会报「套餐次数不足」，而页面看着还有次数。
    const quotas = packageQuotas(p.packageType.items);
    const usage = computePackageUsages([
      {
        packageId: p.id,
        status: p.status,
        price: 0,
        quotas,
        usages: p.redemptions.map((r) => ({
          kind: redemptionKindOf(r.redeemKind ?? r.orderItem?.redeemKind ?? null),
          quantity: r.quantity,
        })),
      },
    ])[0]!;

    const nameOf = (kind: string) =>
      p.packageType.items.find((i) => i.kind === kind)?.service?.name ??
      p.packageType.items.find((i) => i.kind === kind)?.product?.name ??
      (kind === "SERVICE" ? "服务" : "商品");

    return {
      id: p.id,
      packageTypeName: p.packageType.name,
      kind: p.packageType.kind,
      memberName: p.member.name,
      memberPhone: p.member.phone,
      purchasedAt: p.purchasedAt.toISOString(),
      expiresAt: p.expiresAt.toISOString(),
      status: p.status,
      totalQuantity: usage.totalQuantity,
      usedQuantity: usage.usedQuantity,
      remainingQuantity: usage.remainingQuantity,
      items: usage.byKind.map((k) => ({
        kind: k.kind,
        name: nameOf(k.kind),
        totalQuantity: k.totalQuantity,
        usedQuantity: k.usedQuantity,
        remainingQuantity: k.remainingQuantity,
      })),
    };
  });
}

// ============ 核销记录 ============

export async function listRedemptions(
  args: RedemptionListInput | undefined,
  _ctx: Ctx
): Promise<RedemptionListResult> {
  const [redemptions, total] = await Promise.all([
    prisma.packageRedemption.findMany({
      orderBy: { createdAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 20,
      include: {
        package: {
          select: {
            packageType: { select: { name: true } },
            member: { select: { name: true } },
          },
        },
        orderItem: { select: { redeemKind: true, order: { select: { orderNo: true } } } },
      },
    }),
    prisma.packageRedemption.count(),
  ]);

  const views = redemptions.map((r) => {
    const redeemKind = r.redeemKind ?? r.orderItem?.redeemKind ?? null;
    return {
      id: r.id,
      packageName: r.package.packageType.name,
      memberName: r.package.member.name,
      itemKind:
        redeemKind === "SERVICE" || redeemKind === "PRODUCT" ? redeemKind : null,
      quantity: r.quantity,
      orderNo: r.orderItem?.order.orderNo ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  });
  return { redemptions: views, total };
}

// ============ 套餐构成选项（新建表单用） ============

export async function getPackageFormData(_args: unknown, _ctx: Ctx): Promise<PackageFormData> {
  const [services, products] = await Promise.all([
    prisma.service.findMany({
      where: { status: "ON_SALE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, standardPrice: true },
    }),
    prisma.product.findMany({
      where: { status: "ON_SALE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, retailPrice: true },
    }),
  ]);
  return {
    services: services.map((s) => ({ ...s, standardPrice: Number(s.standardPrice) })),
    products: products.map((p) => ({ ...p, retailPrice: Number(p.retailPrice) })),
  };
}