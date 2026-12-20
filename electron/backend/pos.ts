// 收银台业务 handler（迁移自 src/app/(app)/pos/actions.ts 服务端函数体）
// 单店单老板形态：不再按角色限制手动折扣 / 抹零。
// WS3/WS5：挂单与预约签到统一为 PENDING Order，结算统一走 settleOrder（传 orderId）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { settleOrder as runSettle, resolveMemberBenefit, generateNo } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  PosCatalog,
  PosMember,
  PosPackage,
  SettleResult,
  SettleOrderInput,
  SettleLineInput,
  SettleActionResult,
  PendingOrderView,
  PendingOrderLine,
  PendingOrderData,
  PendingCreateInput,
  PendingActionResult,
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
              brandRef: { select: { name: true } },
              spec: true,
              retailPrice: true,
              stock: true,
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
        brand: p.brandRef?.name ?? null,
        spec: p.spec,
        retailPrice: Number(p.retailPrice),
        stock: p.stock,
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

// 由会员记录 + 门店规则构建收银台会员视图（权益状态与折扣由服务端统一判定）
function toPosMember(
  m: {
    id: string;
    name: string;
    phone: string;
    memberLevel: string;
    memberExpiresAt: Date | null;
    balance: unknown;
    giftBalance: unknown;
  },
  settings:
    | { suspendBenefitOnZeroBalance: boolean; requireFullBalancePay: boolean }
    | null
    | undefined,
  orderTotalCents?: number
): PosMember {
  const benefit = resolveMemberBenefit(m, settings, orderTotalCents);
  return {
    id: m.id,
    name: m.name,
    phone: m.phone,
    memberLevel: m.memberLevel,
    // 提示“充值后恢复 X 价”时仍需展示已获得等级
    levelLabel: benefit.level.label,
    memberExpiresAt: m.memberExpiresAt ? m.memberExpiresAt.toISOString() : null,
    benefitStatus: benefit.status,
    benefitReason: benefit.reason,
    balance: Number(m.balance),
    giftBalance: Number(m.giftBalance),
    serviceDiscount: benefit.serviceDiscount,
    productDiscount: benefit.productDiscount,
    boardingDiscount: benefit.boardingDiscount,
  };
}

export async function searchMembers(args: { query?: string }, _ctx: Ctx): Promise<PosMember[]> {
  const q = (args?.query ?? "").trim();
  if (!q) return [];

  const [members, settings] = await Promise.all([
    prisma.member.findMany({
      where: {
        OR: [
          { name: { contains: q } },
          { phone: { contains: q } },
          { wechat: { contains: q } },
        ],
      },
      take: 8,
    }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);

  return members.map((m) => toPosMember(m, settings));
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

// ============ 销售员（员工名册） ============

export async function listPosStaff(_args: unknown, _ctx: Ctx): Promise<PosStaff[]> {
  const staff = await prisma.staff.findMany({
    where: { active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, position: true },
  });
  return staff;
}

// 校验销售员：非法 / 停用时返回 null（可选字段，空值表示不关联员工）
async function resolveStaffId(staffId: string | null | undefined): Promise<string | null | undefined> {
  if (!staffId) return null;
  const staff = await prisma.staff.findUnique({
    where: { id: staffId },
    select: { id: true, active: true },
  });
  if (!staff || !staff.active) return undefined;
  return staff.id;
}

// ============ 结算 ============

const lineSchema = z.object({
  kind: z.enum(["SERVICE", "PRODUCT", "BOARDING_FEE", "PACKAGE_REDEMPTION", "PACKAGE"]),
  refId: z.string(),
  name: z.string(),
  unitPriceCents: z.number().int(),
  quantity: z.number().int().min(1),
  discount: z.number(),
  redeemKind: z.enum(["SERVICE", "PRODUCT"]).optional(),
  // P0-T1：手动折扣率（(0,1]，存在时覆盖会员折扣）
  manualDiscount: z.number().gt(0).max(1).optional(),
  // 直接指定最终单价（分）：存在时覆盖折扣计算
  finalPriceCents: z.number().int().nonnegative().optional(),
  // 服务项销售员（员工名册，可空 = 老板）
  staffId: z.string().nullable().optional(),
  // P0-4：商品规格
  skuId: z.string().optional(),
  skuName: z.string().nullable().optional(),
});

const settleSchema = z.object({
  memberId: z.string().nullable().optional(),
  lines: z.array(lineSchema).min(1, "订单为空"),
  // P0-T1：整单抹零（分），≤ 折后合计 的业务校验在 ledger 内
  waiveCents: z.number().int().nonnegative().optional(),
  // P1-D：优惠券码（可空）
  couponCode: z.string().max(30).optional(),
  // WS5：结算已有 PENDING 订单
  orderId: z.string().optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(["WECHAT", "ALIPAY", "CASH", "BALANCE"]),
        cents: z.number().int().nonnegative(),
      })
    )
    .default([]),
});

export async function settleOrder(args: SettleOrderInput, ctx: Ctx): Promise<SettleActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };

  const parsed = settleSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  // 逐行校验销售员（服务项销售员，空 = 老板）
  const lines: SettleLineInput[] = [];
  for (const line of parsed.data.lines) {
    const lineStaffId = await resolveStaffId(line.staffId);
    if (lineStaffId === undefined) {
      return { ok: false, error: "销售员不存在或已停用" };
    }
    lines.push({ ...line, staffId: lineStaffId });
  }
  // 订单级销售员取首个有归属的服务项（用于订单列表/小票展示；均为老板时为空）
  const orderStaffId =
    lines.find((l) => l.kind === "SERVICE" && l.staffId)?.staffId ?? null;

  try {
    const result: SettleResult = await runSettle({
      memberId: parsed.data.memberId ?? null,
      staffId: orderStaffId,
      lines,
      waiveCents: parsed.data.waiveCents ?? 0,
      // P1-D：优惠券码
      ...(parsed.data.couponCode ? { couponCode: parsed.data.couponCode } : {}),
      // WS5：待结算订单复用原单
      ...(parsed.data.orderId ? { orderId: parsed.data.orderId } : {}),
      payments: parsed.data.payments,
    });
    return { ok: true, data: result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "结算失败";
    return { ok: false, error: msg };
  }
}

// ============ 待结算订单（挂单 / 预约签到统一） ============

export async function listPendingOrders(_args: unknown, _ctx: Ctx): Promise<PendingOrderView[]> {
  const orders = await prisma.order.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      member: { select: { name: true, phone: true } },
      items: { select: { quantity: true, unitPrice: true } },
      appointments: { select: { id: true }, take: 1 },
    },
  });
  return orders.map((o) => ({
    id: o.id,
    orderNo: o.orderNo,
    memberName: o.member?.name ?? null,
    memberPhone: o.member?.phone ?? null,
    itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
    totalAmount: o.items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0),
    source: o.appointments.length > 0 ? "APPOINTMENT" : "HOLD",
    createdAt: o.createdAt.toISOString(),
  }));
}

// 载入 PENDING 订单进购物车：映射明细 + 会员折扣 + 实时库存
export async function getPendingOrder(args: { orderId: string }, _ctx: Ctx): Promise<PendingOrderData> {
  const order = await prisma.order.findUnique({
    where: { id: args?.orderId },
    include: {
      member: true,
      appointments: { select: { id: true }, take: 1 },
      items: {
        include: {
          service: { select: { id: true, name: true } },
          product: { select: { id: true, name: true } },
          sku: { select: { id: true, name: true, stock: true } },
          package: { select: { id: true, packageType: { select: { name: true } } } },
        },
      },
    },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status !== "PENDING") throw new Error("订单已结算或已关闭");

  const m = order.member;
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } });
  const member: PosMember | null = m ? toPosMember(m, settings) : null;

  // 套餐购买行（packageTypeId）需单独查套餐类型名称
  const packageTypeIds = order.items
    .filter((i) => i.kind === "PACKAGE" && i.packageTypeId)
    .map((i) => i.packageTypeId as string);
  const packageTypes = packageTypeIds.length
    ? await prisma.packageType.findMany({
        where: { id: { in: packageTypeIds } },
        select: { id: true, name: true },
      })
    : [];
  const packageTypeNameById = new Map(packageTypes.map((p) => [p.id, p.name]));

  // 商品 / 规格库存
  const productIds = order.items
    .filter((i) => i.kind === "PRODUCT" && i.productId)
    .map((i) => i.productId as string);
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, stock: true },
      })
    : [];
  const stockByProduct = new Map(products.map((p) => [p.id, p.stock]));

  // 套餐核销行中商品项的实物库存
  const redemptionPackageIds = order.items
    .filter((i) => i.kind === "PACKAGE_REDEMPTION" && i.packageId)
    .map((i) => i.packageId as string);
  const redemptionPackages = redemptionPackageIds.length
    ? await prisma.package.findMany({
        where: { id: { in: redemptionPackageIds } },
        include: { packageType: { include: { items: true } } },
      })
    : [];
  const redemptionProductByPackage = new Map<string, string>();
  for (const pkg of redemptionPackages) {
    const item = pkg.packageType.items.find((i) => i.kind === "PRODUCT" && i.productId);
    if (item?.productId) redemptionProductByPackage.set(pkg.id, item.productId);
  }
  const redemptionProductIds = [...new Set(redemptionProductByPackage.values())];
  const redemptionProducts = redemptionProductIds.length
    ? await prisma.product.findMany({
        where: { id: { in: redemptionProductIds } },
        select: { id: true, stock: true },
      })
    : [];
  const stockByRedemptionProduct = new Map(redemptionProducts.map((p) => [p.id, p.stock]));

  const outOfStockLines: number[] = [];
  const items: PendingOrderLine[] = order.items.map((i, idx) => {
    const kind =
      i.kind === "SERVICE" ||
      i.kind === "PRODUCT" ||
      i.kind === "BOARDING_FEE" ||
      i.kind === "PACKAGE" ||
      i.kind === "PACKAGE_REDEMPTION"
        ? i.kind
        : "SERVICE";
    const name =
      i.name ??
      i.service?.name ??
      i.product?.name ??
      i.package?.packageType.name ??
      (i.packageTypeId ? packageTypeNameById.get(i.packageTypeId) ?? null : null) ??
      (i.kind === "BOARDING_FEE" ? "寄养费用" : i.kind);

    let refId = i.serviceId ?? i.productId ?? i.packageTypeId ?? i.packageId ?? i.id;
    if (kind === "PACKAGE") refId = i.packageTypeId ?? refId;
    if (kind === "PACKAGE_REDEMPTION") refId = i.packageId ?? refId;

    let stock: number | undefined;
    if (kind === "PRODUCT") {
      const s = i.skuId ? i.sku?.stock : stockByProduct.get(i.productId ?? "");
      if (s != null) {
        stock = s;
        if (s < i.quantity) outOfStockLines.push(idx);
      }
    } else if (kind === "PACKAGE_REDEMPTION" && i.redeemKind === "PRODUCT" && i.packageId) {
      const pid = redemptionProductByPackage.get(i.packageId);
      const s = pid ? stockByRedemptionProduct.get(pid) : undefined;
      if (s != null) {
        stock = s;
        if (s < i.quantity) outOfStockLines.push(idx);
      }
    }

    return {
      kind,
      refId,
      name,
      unitPriceCents: Math.round(Number(i.unitPrice) * 100),
      quantity: i.quantity,
      ...(i.redeemKind ? { redeemKind: i.redeemKind as "SERVICE" | "PRODUCT" } : {}),
      ...(i.staffId ? { staffId: i.staffId } : {}),
      ...(stock != null ? { stock } : {}),
      ...(i.skuId ? { skuId: i.skuId } : {}),
      ...(i.skuName ? { skuName: i.skuName } : {}),
    };
  });

  return {
    orderId: order.id,
    orderNo: order.orderNo,
    source: order.appointments.length > 0 ? "APPOINTMENT" : "HOLD",
    member,
    items,
    outOfStockLines,
  };
}

const pendingCreateSchema = z.object({
  items: z.array(lineSchema).min(1, "购物车为空，无法挂单"),
  memberId: z.string().nullable().optional(),
});

// 挂单 = 创建 PENDING 订单：只落明细，不扣库存、不收款、不产生支付记录
export async function createPendingOrder(
  args: PendingCreateInput,
  ctx: Ctx
): Promise<PendingActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = pendingCreateSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    if (parsed.data.memberId) {
      const member = await prisma.member.findUnique({
        where: { id: parsed.data.memberId },
        select: { id: true },
      });
      if (!member) return { ok: false, error: "会员不存在" };
    }

    const items: SettleLineInput[] = [];
    for (const line of parsed.data.items) {
      const lineStaffId = await resolveStaffId(line.staffId);
      if (lineStaffId === undefined) {
        return { ok: false, error: "销售员不存在或已停用" };
      }
      items.push({ ...line, staffId: lineStaffId });
    }

    const order = await prisma.order.create({
      data: {
        orderNo: generateNo("ORD"),
        memberId: parsed.data.memberId ?? null,
        status: "PENDING",
        // 挂单金额按当前折扣口径展示（最终价 > 手动折扣 > 会员折扣），
        // 与结算页一致，避免只看标准价造成误导。
        totalAmount: toYuan(
          items.reduce(
            (s, i) =>
              s +
              (i.finalPriceCents ??
                Math.round(i.unitPriceCents * (i.manualDiscount ?? i.discount))) *
                i.quantity,
            0
          )
        ),
        actualAmount: 0,
        items: {
          create: items.map((line) => toPendingItemData(line)),
        },
      },
    });
    return { ok: true, data: { id: order.id, orderNo: order.orderNo } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "挂单失败" };
  }
}

// 待结算明细：SERVICE/PRODUCT 记外键；PACKAGE 记套餐类型；PACKAGE_REDEMPTION 记已售套餐
function toPendingItemData(line: SettleLineInput) {
  const base = {
    kind: line.kind,
    name: line.name,
    quantity: line.quantity,
    unitPrice: toYuan(line.unitPriceCents),
    subtotal: toYuan(line.unitPriceCents * line.quantity),
    ...(line.kind === "SERVICE" && line.staffId ? { staffId: line.staffId } : {}),
  };
  switch (line.kind) {
    case "SERVICE":
      return { ...base, serviceId: line.refId };
    case "PRODUCT":
      return {
        ...base,
        productId: line.refId,
        ...(line.skuId ? { skuId: line.skuId } : {}),
        ...(line.skuName ? { skuName: line.skuName } : {}),
      };
    case "PACKAGE":
      return { ...base, packageTypeId: line.refId };
    case "PACKAGE_REDEMPTION":
      return {
        ...base,
        packageId: line.refId,
        ...(line.redeemKind ? { redeemKind: line.redeemKind } : {}),
      };
    default:
      return base;
  }
}

const pendingIdSchema = z.object({ orderId: z.string().min(1) });

// 取消待结算单：PENDING → CANCELLED（无库存 / 资金副作用）
export async function cancelPendingOrder(
  args: { orderId: string },
  _ctx: Ctx
): Promise<PendingActionResult> {
  const parsed = pendingIdSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  const result = await prisma.order.updateMany({
    where: { id: parsed.data.orderId, status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  if (result.count === 0) return { ok: false, error: "订单不存在或已结算" };
  const order = await prisma.order.findUnique({
    where: { id: parsed.data.orderId },
    select: { id: true, orderNo: true },
  });
  return { ok: true, data: { id: order!.id, orderNo: order!.orderNo } };
}

function toYuan(cents: number): number {
  return cents / 100;
}
