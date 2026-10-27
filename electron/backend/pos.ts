// 收银台业务 handler（迁移自 src/app/(app)/pos/actions.ts 服务端函数体）
// requireAuth() 由 dispatcher 鉴权替代：auth.user.id → ctx.userId；角色校验在 registerChannel 的 role 选项中。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deriveLevel } from "@/lib/member-level";
import {
  settleOrder as runSettle,
  settlePendingOrder as runSettlePending,
  discountRates,
} from "@/lib/ledger";
import { getOpenShift } from "@/lib/shift";
import type { Tx } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  PosCatalog,
  PosMember,
  PosPackage,
  SettleResult,
  SettleOrderInput,
  SettlePendingInput,
  SettleActionResult,
  PendingOrderView,
  PendingOrderLine,
  PendingOrderData,
  HoldItemSnapshot,
  HoldOrderView,
  HoldOrderData,
  HoldCreateInput,
  HoldActionResult,
  PosConfig,
  PosStaff,
} from "@/lib/contract/pos";

// ============ 收银台目录数据 ============

export async function getPosCatalog(_args: unknown, _ctx: Ctx): Promise<PosCatalog> {
  const [serviceCategories, productCategories, packageTypes] =
    await Promise.all([
      prisma.serviceCategory.findMany({
        orderBy: { sortOrder: "asc" },
        include: {
          services: {
            where: { status: "ON_SALE" },
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              name: true,
              standardPrice: true,
              durationMin: true,
            },
          },
        },
      }),
      prisma.productCategory.findMany({
        orderBy: { sortOrder: "asc" },
        include: {
          products: {
            where: { status: "ON_SALE" },
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              name: true,
              brand: true,
              spec: true,
              retailPrice: true,
              stock: true,
              allowPointsRedeem: true,
              // P0-4：在售规格
              skus: {
                where: { status: "ON_SALE" },
                orderBy: { sortOrder: "asc" },
                select: { id: true, name: true, retailPrice: true, stock: true },
              },
            },
          },
        },
      }),
      prisma.packageType.findMany({
        where: { status: "ON_SALE" },
        orderBy: { createdAt: "asc" },
        include: {
          items: {
            include: {
              service: { select: { name: true } },
              product: { select: { name: true } },
            },
          },
        },
      }),
    ]);

  return {
    serviceCategories: serviceCategories.map((c) => ({
      id: c.id,
      name: c.name,
      services: c.services.map((s) => ({
        id: s.id,
        name: s.name,
        standardPrice: Number(s.standardPrice),
        durationMin: s.durationMin,
      })),
    })),
    productCategories: productCategories.map((c) => ({
      id: c.id,
      name: c.name,
      products: c.products.map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        spec: p.spec,
        retailPrice: Number(p.retailPrice),
        stock: p.stock,
        allowPointsRedeem: p.allowPointsRedeem,
        skus: p.skus.map((s) => ({
          id: s.id,
          name: s.name,
          retailPrice: Number(s.retailPrice),
          stock: s.stock,
        })),
      })),
    })),
    packageTypes: packageTypes.map((pt) => ({
      id: pt.id,
      kind: pt.kind,
      name: pt.name,
      price: Number(pt.price),
      validMonths: pt.validMonths,
      items: pt.items.map((i) => ({
        id: i.id,
        kind: i.kind,
        name: i.service?.name ?? i.product?.name ?? "",
        quantity: i.quantity,
      })),
    })),
  };
}

// ============ 会员搜索与折扣 ============

export async function searchMembers(args: { query?: string }, _ctx: Ctx): Promise<PosMember[]> {
  const q = (args?.query ?? "").trim();
  if (!q) return [];

  const members = await prisma.member.findMany({
    where: {
      OR: [
        { name: { contains: q } },
        { phone: { contains: q } },
        { wechat: { contains: q } },
      ],
    },
    take: 8,
    include: {
      pointsBatches: {
        where: { remainingPoints: { gt: 0 }, expiresAt: { gt: new Date() } },
        select: { remainingPoints: true },
      },
    },
  });

  return members.map((m) => {
    const rates = discountRates(m.growthValue);
    return {
      id: m.id,
      name: m.name,
      phone: m.phone,
      growthValue: m.growthValue,
      balance: Number(m.balance),
      serviceDiscount: rates.service,
      productDiscount: rates.product,
      levelLabel: deriveLevel(m.growthValue).label,
      availablePoints: m.pointsBatches.reduce((s, b) => s + b.remainingPoints, 0),
    };
  });
}

// 会员已购套餐（供收银台核销选择）
export async function getMemberPackages(args: { memberId: string }, _ctx: Ctx): Promise<PosPackage[]> {
  const memberId = args?.memberId;
  if (!memberId) return [];
  const now = new Date();
  const packages = await prisma.package.findMany({
    where: { memberId, status: "ACTIVE", expiresAt: { gt: now } },
    orderBy: { purchasedAt: "desc" },
    include: {
      packageType: {
        include: {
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

  return packages.map((pkg) => {
    return {
      id: pkg.id,
      packageTypeId: pkg.packageTypeId,
      name: pkg.packageType.name,
      kind: pkg.packageType.kind,
      expiresAt: pkg.expiresAt.toISOString(),
      items: pkg.packageType.items.map((item) => {
        const used = pkg.redemptions
          .filter((r) => r.orderItem?.redeemKind === item.kind)
          .reduce((s, r) => s + r.quantity, 0);
        return {
          kind: item.kind as "SERVICE" | "PRODUCT",
          name: item.service?.name ?? item.product?.name ?? "",
          quantity: item.quantity,
          remaining: item.quantity - used,
        };
      }),
    };
  });
}

// ============ 结算 ============

const settleSchema = z.object({
  memberId: z.string().nullable().optional(),
  lines: z
    .array(
      z.object({
        kind: z.enum(["SERVICE", "PRODUCT", "BOARDING_FEE", "PACKAGE_REDEMPTION", "PACKAGE"]),
        refId: z.string(),
        name: z.string(),
        unitPriceCents: z.number().int(),
        quantity: z.number().int().min(1),
        discount: z.number(),
        redeemKind: z.enum(["SERVICE", "PRODUCT"]).optional(),
        // P0-T1：手动折扣率（(0,1]，存在时覆盖会员折扣）
        manualDiscount: z.number().gt(0).max(1).optional(),
        // P0-4：商品规格
        skuId: z.string().optional(),
      })
    )
    .min(1, "订单为空"),
  // P0-3：销售员
  staffId: z.string().nullable().optional(),
  // P0-T1：整单抹零（分），≤ 折后合计 的业务校验在 ledger 内
  waiveCents: z.number().int().nonnegative().optional(),
  // P1-D：优惠券码（可空）
  couponCode: z.string().max(30).optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(["WECHAT", "ALIPAY", "CASH", "BALANCE"]),
        cents: z.number().int().nonnegative(),
      })
    )
    .default([]),
});

// 收银台门店偏好（所有登录员工可读，与 BOSS 专属 settings:get 区分）
export async function getPosConfig(_args: unknown, _ctx: Ctx): Promise<PosConfig> {
  const s = await prisma.storeSettings.findUnique({ where: { id: 1 } });
  return { allowManualDiscount: s?.allowManualDiscount ?? false };
}

// 收银台可选销售员（P0-3）：所有在职员工
export async function listPosStaff(_args: unknown, _ctx: Ctx): Promise<PosStaff[]> {
  const users = await prisma.user.findMany({
    where: { active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, role: true },
  });
  return users.map((u) => ({ id: u.id, name: u.name, role: u.role }));
}

// 校验并解析销售员：非法/停用时回退当前登录人（结算归属提成）
async function resolveStaffId(
  staffId: string | null | undefined,
  ctx: Ctx
): Promise<string | null> {
  if (!staffId) return ctx.userId;
  const user = await prisma.user.findUnique({
    where: { id: staffId },
    select: { id: true, active: true },
  });
  if (!user || !user.active) return null;
  return user.id;
}

export async function settleOrder(args: SettleOrderInput, ctx: Ctx): Promise<SettleActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };

  const parsed = settleSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  // P0-T1 权限：BOSS 恒可手动折扣/抹零；STAFF 仅在 allowManualDiscount 开启时可用，
  // 否则忽略入参（UI 层同时隐藏入口，此处为服务端兜底）。
  let lines = parsed.data.lines;
  let waiveCents = parsed.data.waiveCents ?? 0;
  if (ctx.role !== "BOSS") {
    const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } });
    if (settings?.allowManualDiscount !== true) {
      lines = lines.map(({ manualDiscount: _manualDiscount, ...rest }) => rest);
      waiveCents = 0;
    }
  }

  // P0-3：销售员（用于提成归属），非法时回退当前登录人
  const staffId = await resolveStaffId(parsed.data.staffId, ctx);
  if (!staffId) return { ok: false, error: "销售员不存在或已停用" };

  try {
    // P0-T3：自动归属当班员工的 OPEN 班次；未开班则不归属（不阻断结算）
    const openShift = await getOpenShift(ctx.userId);
    const result: SettleResult = await runSettle({
      memberId: parsed.data.memberId ?? null,
      staffId,
      lines,
      waiveCents,
      // P1-D：优惠券码
      ...(parsed.data.couponCode ? { couponCode: parsed.data.couponCode } : {}),
      ...(openShift ? { shiftId: openShift.id } : {}),
      payments: parsed.data.payments,
    });
    return { ok: true, data: result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "结算失败";
    return { ok: false, error: msg };
  }
}

// ============ 待结算订单（预约签到生成） ============

export async function listPendingOrders(_args: unknown, _ctx: Ctx): Promise<PendingOrderView[]> {
  const orders = await prisma.order.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { member: { select: { name: true, phone: true } } },
  });
  return orders.map((o) => ({
    id: o.id,
    orderNo: o.orderNo,
    memberName: o.member?.name ?? null,
    memberPhone: o.member?.phone ?? null,
    actualAmount: Number(o.actualAmount),
    createdAt: o.createdAt.toISOString(),
  }));
}

// 载入 PENDING 订单进购物车（items 映射 + 会员折扣）
export async function getPendingOrder(args: { orderId: string }, _ctx: Ctx): Promise<PendingOrderData> {
  const order = await prisma.order.findUnique({
    where: { id: args?.orderId },
    include: {
      member: { include: { pointsBatches: { where: { remainingPoints: { gt: 0 }, expiresAt: { gt: new Date() } } } } },
      items: {
        include: {
          service: { select: { id: true, name: true } },
          product: { select: { id: true, name: true, stock: true } },
          package: { select: { id: true, packageType: { select: { name: true } } } },
        },
      },
    },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status !== "PENDING") throw new Error("订单已结算或已关闭");

  const m = order.member;
  const rates = m ? discountRates(m.growthValue) : null;
  const member: PosMember | null = m
    ? {
        id: m.id,
        name: m.name,
        phone: m.phone,
        growthValue: m.growthValue,
        balance: Number(m.balance),
        serviceDiscount: rates!.service,
        productDiscount: rates!.product,
        levelLabel: deriveLevel(m.growthValue).label,
        availablePoints: m.pointsBatches.reduce((s, b) => s + b.remainingPoints, 0),
      }
    : null;

  const items: PendingOrderLine[] = order.items.map((i) => {
    const name =
      i.service?.name ?? i.product?.name ?? i.package?.packageType.name ?? i.kind;
    return {
      kind: i.kind === "SERVICE" ? "SERVICE" : i.kind === "PRODUCT" ? "PRODUCT" : "PACKAGE_REDEMPTION",
      refId: i.serviceId ?? i.productId ?? i.packageId ?? i.id,
      name,
      unitPriceCents: Math.round(Number(i.unitPrice) * 100),
      quantity: i.quantity,
      ...(i.redeemKind ? { redeemKind: i.redeemKind as "SERVICE" | "PRODUCT" } : {}),
      ...(i.product?.stock != null ? { stock: i.product.stock } : {}),
      // P0-4：规格（待结算订单中的商品行）
      ...(i.skuId ? { skuId: i.skuId } : {}),
      ...(i.skuName ? { skuName: i.skuName } : {}),
    };
  });

  return { orderNo: order.orderNo, member, items };
}

const settlePendingSchema = z.object({
  orderId: z.string().min(1),
  // P0-3：销售员
  staffId: z.string().nullable().optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(["WECHAT", "ALIPAY", "CASH", "BALANCE"]),
        cents: z.number().int().nonnegative(),
      })
    )
    .default([]),
});

export async function settlePendingOrder(
  args: SettlePendingInput,
  ctx: Ctx
): Promise<SettleActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = settlePendingSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const staffId = await resolveStaffId(parsed.data.staffId, ctx);
  if (!staffId) return { ok: false, error: "销售员不存在或已停用" };

  try {
    // P0-T3：预约签到订单在收银台结清时，同样归属当班班次
    const openShift = await getOpenShift(ctx.userId);
    const result: SettleResult = await runSettlePending({
      orderId: parsed.data.orderId,
      staffId,
      ...(openShift ? { shiftId: openShift.id } : {}),
      payments: parsed.data.payments,
    });
    return { ok: true, data: result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "结算失败";
    return { ok: false, error: msg };
  }
}

// ============ 挂单 / 取单（P0-T2） ============

// 折后金额（手动折扣优先于会员折扣）
function holdLineCents(item: HoldItemSnapshot): number {
  const rate = item.manualDiscount ?? item.discount;
  return Math.round(item.unitPriceCents * rate) * item.quantity;
}

// 挂单号：HO + yyyyMMdd + - + 当日 3 位序号
async function nextHoldNo(tx: Tx): Promise<string> {
  const d = new Date();
  const date =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  const prefix = `HO${date}-`;
  const todays = await tx.holdOrder.count({
    where: { holdNo: { startsWith: prefix } },
  });
  return `${prefix}${String(todays + 1).padStart(3, "0")}`;
}

const holdItemSchema = z.object({
  kind: z.enum(["SERVICE", "PRODUCT", "BOARDING_FEE", "PACKAGE_REDEMPTION", "PACKAGE"]),
  refId: z.string(),
  name: z.string(),
  unitPriceCents: z.number().int().nonnegative(),
  quantity: z.number().int().min(1),
  discount: z.number().min(0).max(1),
  redeemKind: z.enum(["SERVICE", "PRODUCT"]).optional(),
  manualDiscount: z.number().min(0.01).max(1).optional(),
  // P0-4：商品规格
  skuId: z.string().optional(),
  skuName: z.string().nullable().optional(),
});

const holdCreateSchema = z.object({
  items: z.array(holdItemSchema).min(1, "购物车为空，无法挂单"),
  waiveCents: z.number().int().nonnegative().optional(),
  memberId: z.string().nullable().optional(),
});

export async function createHoldOrder(
  args: HoldCreateInput,
  ctx: Ctx
): Promise<HoldActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = holdCreateSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    // 抹零不得超过折后合计
    const totalCents = parsed.data.items.reduce((s, i) => s + holdLineCents(i), 0);
    const waiveCents = parsed.data.waiveCents ?? 0;
    if (waiveCents > totalCents) return { ok: false, error: "抹零金额超过订单金额" };

    let memberName: string | null = null;
    let memberPhone: string | null = null;
    if (parsed.data.memberId) {
      const m = await prisma.member.findUnique({
        where: { id: parsed.data.memberId },
        select: { name: true, phone: true },
      });
      if (!m) return { ok: false, error: "会员不存在" };
      memberName = m.name;
      memberPhone = m.phone;
    }

    // 快照不存展示用 stock（取单时实时查询）
    const snapshot = parsed.data.items.map((i) => {
      const item: HoldItemSnapshot = {
        kind: i.kind,
        refId: i.refId,
        name: i.name,
        unitPriceCents: i.unitPriceCents,
        quantity: i.quantity,
        discount: i.discount,
      };
      if (i.redeemKind) item.redeemKind = i.redeemKind;
      if (i.manualDiscount != null) item.manualDiscount = i.manualDiscount;
      if (i.skuId) item.skuId = i.skuId;
      if (i.skuName) item.skuName = i.skuName;
      return item;
    });

    const hold = await prisma.$transaction(async (tx) => {
      const holdNo = await nextHoldNo(tx);
      return await tx.holdOrder.create({
        data: {
          holdNo,
          memberId: parsed.data.memberId ?? null,
          memberName,
          memberPhone,
          items: snapshot as unknown as never,
          waiveCents,
          staffId: ctx.userId!,
          status: "OPEN",
        },
      });
    });

    return { ok: true, data: { id: hold.id, holdNo: hold.holdNo } };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "挂单失败",
    };
  }
}

export async function listHoldOrders(
  _args: unknown,
  _ctx: Ctx
): Promise<HoldOrderView[]> {
  const holds = await prisma.holdOrder.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return holds.map((h) => {
    const items = (h.items as HoldItemSnapshot[]) ?? [];
    const totalCents = items.reduce((s, i) => s + holdLineCents(i), 0);
    return {
      id: h.id,
      holdNo: h.holdNo,
      memberName: h.memberName,
      memberPhone: h.memberPhone,
      itemCount: items.reduce((s, i) => s + i.quantity, 0),
      totalCents,
      waiveCents: h.waiveCents,
      createdAt: h.createdAt.toISOString(),
    };
  });
}

// 取单：实时回填库存、按当前会员等级重算折扣由渲染层 store 完成；同时标记 TAKEN。
export async function getHoldOrder(
  args: { id: string },
  _ctx: Ctx
): Promise<HoldOrderData> {
  const hold = await prisma.holdOrder.findUnique({ where: { id: args?.id } });
  if (!hold) throw new Error("挂单不存在");
  if (hold.status !== "OPEN") throw new Error("该挂单已处理");

  const items = (hold.items as HoldItemSnapshot[]) ?? [];

  // 会员信息（当前等级折扣/积分/余额）
  let member: PosMember | null = null;
  if (hold.memberId) {
    const m = await prisma.member.findUnique({
      where: { id: hold.memberId },
      include: {
        pointsBatches: {
          where: { remainingPoints: { gt: 0 }, expiresAt: { gt: new Date() } },
          select: { remainingPoints: true },
        },
      },
    });
    if (m) {
      const rates = discountRates(m.growthValue);
      member = {
        id: m.id,
        name: m.name,
        phone: m.phone,
        growthValue: m.growthValue,
        balance: Number(m.balance),
        serviceDiscount: rates.service,
        productDiscount: rates.product,
        levelLabel: deriveLevel(m.growthValue).label,
        availablePoints: m.pointsBatches.reduce((s, b) => s + b.remainingPoints, 0),
      };
    }
  }

  // 实时库存：直接商品行
  const productIds = [
    ...new Set(
      items.filter((i) => i.kind === "PRODUCT").map((i) => i.refId)
    ),
  ];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, stock: true },
  });
  const stockMap = new Map(products.map((p) => [p.id, p.stock]));

  // P0-4：规格库存（有规格的挂单行按 SKU 校验）
  const skuIds = [
    ...new Set(
      items
        .filter((i) => i.kind === "PRODUCT" && i.skuId)
        .map((i) => i.skuId as string)
    ),
  ];
  const skus = skuIds.length
    ? await prisma.productSku.findMany({
        where: { id: { in: skuIds } },
        select: { id: true, stock: true },
      })
    : [];
  const skuStockMap = new Map(skus.map((s) => [s.id, s.stock]));

  // 套餐内商品核销行的实物库存（预取全部相关套餐，map 内同步查表，避免逐行异步查询）
  const pkgItemsCache = new Map<
    string,
    { kind: string; productId: string | null }[]
  >();
  const pkgProductStock = new Map<string, number>();
  const redemptionLines = items.filter((i) => i.kind === "PACKAGE_REDEMPTION");
  if (redemptionLines.length > 0) {
    const pkgs = await prisma.package.findMany({
      where: {
        id: { in: [...new Set(redemptionLines.map((i) => i.refId))] },
      },
      include: { packageType: { include: { items: true } } },
    });
    for (const pkg of pkgs) {
      pkgItemsCache.set(
        pkg.id,
        pkg.packageType.items.map((i) => ({
          kind: i.kind,
          productId: i.productId,
        }))
      );
    }
    const pkgProductIds = [
      ...new Set(
        pkgs
          .flatMap((p) => p.packageType.items)
          .filter((i) => i.kind === "PRODUCT" && i.productId)
          .map((i) => i.productId!)
      ),
    ];
    const pkgProducts = await prisma.product.findMany({
      where: { id: { in: pkgProductIds } },
      select: { id: true, stock: true },
    });
    for (const p of pkgProducts) pkgProductStock.set(p.id, p.stock);
  }

  const outOfStockLines: number[] = [];
  const filled: HoldItemSnapshot[] = items.map((item, idx) => {
    if (item.kind === "PRODUCT") {
      const stock = item.skuId
        ? skuStockMap.get(item.skuId)
        : stockMap.get(item.refId);
      if (stock == null) {
        outOfStockLines.push(idx);
        return { ...item, stock: 0 };
      }
      if (stock < item.quantity) outOfStockLines.push(idx);
      return { ...item, stock };
    }
    if (item.kind === "PACKAGE_REDEMPTION" && item.redeemKind === "PRODUCT") {
      const pkgItem = pkgItemsCache
        .get(item.refId)
        ?.find((i) => i.kind === "PRODUCT" && i.productId);
      const stock = pkgItem?.productId
        ? pkgProductStock.get(pkgItem.productId)
        : undefined;
      if (stock != null) {
        if (stock < item.quantity) outOfStockLines.push(idx);
        return { ...item, stock };
      }
    }
    return item;
  });

  await prisma.holdOrder.update({
    where: { id: hold.id },
    data: { status: "TAKEN", takenAt: new Date() },
  });

  return {
    id: hold.id,
    holdNo: hold.holdNo,
    items: filled,
    waiveCents: hold.waiveCents,
    member,
    outOfStockLines,
  };
}

const holdIdSchema = z.object({ id: z.string().min(1) });

export async function cancelHoldOrder(
  args: { id: string },
  _ctx: Ctx
): Promise<HoldActionResult> {
  const parsed = holdIdSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    const result = await prisma.holdOrder.updateMany({
      where: { id: parsed.data.id, status: "OPEN" },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    if (result.count === 0) return { ok: false, error: "挂单不存在或已处理" };
    const hold = await prisma.holdOrder.findUnique({
      where: { id: parsed.data.id },
      select: { holdNo: true },
    });
    return { ok: true, data: { id: parsed.data.id, holdNo: hold!.holdNo } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "取消挂单失败" };
  }
}