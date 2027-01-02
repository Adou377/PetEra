// 收银台业务 handler（迁移自 src/app/(app)/pos/actions.ts 服务端函数体）
// 单店单老板形态：不再按角色限制手动折扣 / 抹零。
// WS3/WS5：挂单与预约签到统一为 PENDING Order，结算统一走 settleOrder（传 orderId）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { settleOrder as runSettle, generateNo, quoteOrder } from "@/lib/ledger";
import {
  settleWithBoardings as runSettleWithBoardings,
  attachBoardingDraftsToPendingOrder,
} from "@/lib/boarding";
import {
  anchorSettleLines,
  assertCanOverridePrices,
  auditPriceOverrides,
} from "./price-anchor";
// 寄养计费天数：与渲染层、服务端共用同一实现（当天入住当天离店 = 1 天）
import { boardingDays } from "@/lib/boarding-days";
import { orderItemName } from "@/lib/order-item-name";
import { queryMemberDirectory, toPosMember } from "./member-lookup";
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
  MemberCheckedInBoarding,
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

// ============ 会员搜索与折扣（统一委托 member-lookup 单一实现） ============

export async function searchMembers(args: { query?: string }, _ctx: Ctx): Promise<PosMember[]> {
  const [rows, settings] = await Promise.all([
    queryMemberDirectory(args?.query ?? ""),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);
  return rows.map((m) => toPosMember(m, settings));
}

// 按 id 获取收银台会员视图（寄养页「跳转收银台结账」带入草稿时设置会员用）
export { getMemberDirectoryById as getPosMemberById } from "./member-lookup";

// 会员名下在住寄养（收银台「在住寄养」卡片；仅 CHECKED_IN）
export async function listMemberCheckedInBoardings(
  args: { memberId?: string },
  _ctx: Ctx
): Promise<MemberCheckedInBoarding[]> {
  const memberId = args?.memberId;
  if (!memberId) return [];
  const rows = await prisma.boarding.findMany({
    where: { memberId, status: "CHECKED_IN" },
    orderBy: { checkInAt: "desc" },
    include: {
      pet: { select: { name: true } },
      cage: { select: { code: true } },
    },
  });
  return rows.map((b) => ({
    boardingId: b.id,
    boardingNo: b.boardingNo,
    petName: b.pet.name,
    cageCode: b.cage.code,
    checkInAt: b.checkInAt.toISOString(),
    expectedCheckOutAt: b.expectedCheckOutAt.toISOString(),
    dailyRateCents: Math.round(Number(b.dailyRate) * 100),
    depositCents: Math.round(Number(b.deposit) * 100),
  }));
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
        // P2-4：优先用核销记录自带的 `redeemKind`，回退查 orderItem。
        //   orderItem 被删（重新结算会 deleteMany 明细）时，原实现会漏算已用次数
        //   → 剩余次数虚高 → 会员能超额核销。
        const used = pkg.redemptions
          .filter((r) => (r.redeemKind ?? r.orderItem?.redeemKind) === item.kind)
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
  // 寄养草稿（可多只同单）：结算时服务端校验仍在住并计费
  boardingDrafts: z
    .array(
      z.object({
        boardingId: z.string().min(1),
        actualCheckOutAt: z.string().min(1),
        discountCents: z.number().int().nonnegative().default(0),
        extraFeeCents: z.number().int().nonnegative().default(0),
      })
    )
    .optional(),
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
    // WP4 改价信任边界：标准价/名称按主数据锚定（客户端价仅展示快照），
    // 显式改价走 finalPriceCents；云端模式非 OWNER 拒绝改价，OWNER 改价写审计。
    const { lines: anchoredLines, overrides } = await anchorSettleLines(lines, {
      ...(parsed.data.orderId ? { pendingOrderId: parsed.data.orderId } : {}),
    });
    await assertCanOverridePrices(ctx);

    const draftInput = parsed.data.boardingDrafts ?? [];
    const drafts = draftInput.map((d) => {
      const t = new Date(d.actualCheckOutAt);
      if (Number.isNaN(t.getTime())) throw new Error("离店时间格式不正确");
      return {
        boardingId: d.boardingId,
        actualCheckOutAt: t,
        discountCents: d.discountCents,
        extraFeeCents: d.extraFeeCents,
      };
    });
    // 寄养上下文：有草稿，或已载入的待结算单本身关联寄养（预登记 BOARDING 单）
    let orderHasBoardings = false;
    if (parsed.data.orderId) {
      const ord = await prisma.order.findUnique({
        where: { id: parsed.data.orderId },
        select: { boardings: { select: { id: true }, take: 1 } },
      });
      orderHasBoardings = (ord?.boardings.length ?? 0) > 0;
    }
    if (drafts.length > 0 || orderHasBoardings) {
      const result = await runSettleWithBoardings({
        orderId: parsed.data.orderId ?? null,
        memberId: parsed.data.memberId ?? null,
        staffId: orderStaffId,
        lines: anchoredLines,
        payments: parsed.data.payments,
        waiveCents: parsed.data.waiveCents ?? 0,
        ...(parsed.data.couponCode ? { couponCode: parsed.data.couponCode } : {}),
        boardingDrafts: drafts,
      });
      await auditPriceOverrides(ctx, result.orderId, overrides);
      return { ok: true, data: result };
    }
    const result: SettleResult = await runSettle({
      memberId: parsed.data.memberId ?? null,
      staffId: orderStaffId,
      lines: anchoredLines,
      waiveCents: parsed.data.waiveCents ?? 0,
      // P1-D：优惠券码
      ...(parsed.data.couponCode ? { couponCode: parsed.data.couponCode } : {}),
      // WS5：待结算订单复用原单
      ...(parsed.data.orderId ? { orderId: parsed.data.orderId } : {}),
      payments: parsed.data.payments,
    });
    await auditPriceOverrides(ctx, result.orderId, overrides);
    return { ok: true, data: result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "结算失败";
    return { ok: false, error: msg };
  }
}

// ============ 待结算订单（挂单 / 预约签到统一） ============

// 寄养计费天数：与渲染层、服务端共用同一实现（当天入住当天离店 = 1 天）

export async function listPendingOrders(_args: unknown, _ctx: Ctx): Promise<PendingOrderView[]> {
  const orders = await prisma.order.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      member: { select: { name: true, phone: true } },
      items: { select: { quantity: true, unitPrice: true } },
      appointments: { select: { id: true }, take: 1 },
      boardings: {
        take: 1,
        include: {
          pet: { select: { name: true } },
          cage: { select: { code: true } },
        },
      },
    },
  });
  return orders.map((o) => {
    const boarding = o.boardings[0];
    // 来源优先级：寄养 > 预约 > 挂单
    const source = boarding ? "BOARDING" : o.appointments.length > 0 ? "APPOINTMENT" : "HOLD";
    const view: PendingOrderView = {
      id: o.id,
      orderNo: o.orderNo,
      memberName: o.member?.name ?? null,
      memberPhone: o.member?.phone ?? null,
      itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
      totalAmount: o.items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0),
      source,
      createdAt: o.createdAt.toISOString(),
    };
    if (boarding) {
      const checkOutAt = boarding.actualCheckOutAt ?? boarding.expectedCheckOutAt;
      view.boardingInfo = {
        boardingId: boarding.id,
        boardingNo: boarding.boardingNo,
        petName: boarding.pet.name,
        cageCode: boarding.cage.code,
        checkInAt: boarding.checkInAt.toISOString(),
        checkOutAt: checkOutAt.toISOString(),
        days: boardingDays(boarding.checkInAt, checkOutAt),
        depositCents: Math.round(Number(boarding.deposit) * 100),
      };
    }
    return view;
  });
}

// 载入 PENDING 订单进购物车：映射明细 + 会员折扣 + 实时库存
export async function getPendingOrder(args: { orderId: string }, _ctx: Ctx): Promise<PendingOrderData> {
  const order = await prisma.order.findUnique({
    where: { id: args?.orderId },
    include: {
      member: {
        include: { pets: { select: { name: true }, orderBy: { createdAt: "asc" } } },
      },
      appointments: { select: { id: true }, take: 1 },
      boardings: {
        take: 1,
        include: {
          pet: { select: { name: true } },
          cage: { select: { code: true } },
        },
      },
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
    // 展示名统一走全站唯一实现（快照名优先，其次关联名称与类型标签）
    const name = orderItemName({
      kind,
      name:
        i.name ??
        i.service?.name ??
        i.product?.name ??
        i.package?.packageType.name ??
        (i.packageTypeId ? packageTypeNameById.get(i.packageTypeId) ?? null : null) ??
        (i.kind === "BOARDING_FEE" ? "寄养费用" : null),
    });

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

  const boarding = order.boardings[0];
  const source = boarding
    ? "BOARDING"
    : order.appointments.length > 0
      ? "APPOINTMENT"
      : "HOLD";
  const result: PendingOrderData = {
    orderId: order.id,
    orderNo: order.orderNo,
    source,
    member,
    items,
    outOfStockLines,
  };
  if (boarding) {
    const checkOutAt = boarding.actualCheckOutAt ?? boarding.expectedCheckOutAt;
    result.boardingInfo = {
      boardingId: boarding.id,
      boardingNo: boarding.boardingNo,
      petName: boarding.pet.name,
      cageCode: boarding.cage.code,
      checkInAt: boarding.checkInAt.toISOString(),
      checkOutAt: checkOutAt.toISOString(),
      days: boardingDays(boarding.checkInAt, checkOutAt),
      depositCents: Math.round(Number(boarding.deposit) * 100),
    };
  }
  return result;
}

const pendingCreateSchema = z.object({
  items: z.array(lineSchema).min(1, "购物车为空，无法挂单"),
  memberId: z.string().nullable().optional(),
  // 寄养草稿（WP3）：挂单时同步登记离店（关单+放笼位+服务端计费），
  // 与离店登记同语义；Boarding.orderId 挂到该挂单，结算走寄养编排。
  boardingDrafts: z
    .array(
      z.object({
        boardingId: z.string().min(1),
        actualCheckOutAt: z.string().min(1),
        discountCents: z.number().int().nonnegative().default(0),
        extraFeeCents: z.number().int().nonnegative().default(0),
      })
    )
    .optional(),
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

    // 寄养草稿：挂单时同步登记离店（关单+放笼位+服务端计费），Boarding.orderId 挂到该挂单。
    // 与客户端 BOARDING_FEE 行按 refId 配对；匹配上的行由服务端重新生成，不信任前端价。
    const draftInputs = parsed.data.boardingDrafts ?? [];
    const drafts: {
      boardingId: string;
      actualCheckOutAt: Date;
      discountCents: number;
      extraFeeCents: number;
    }[] = [];
    for (const d of draftInputs) {
      const t = new Date(d.actualCheckOutAt);
      if (Number.isNaN(t.getTime())) {
        return { ok: false, error: "寄养离店时间格式不正确" };
      }
      drafts.push({
        boardingId: d.boardingId,
        actualCheckOutAt: t,
        discountCents: d.discountCents,
        extraFeeCents: d.extraFeeCents,
      });
    }
    const draftIdSet = new Set(drafts.map((d) => d.boardingId));
    const carriedLines = items.filter(
      (l) => !(l.kind === "BOARDING_FEE" && draftIdSet.has(l.refId))
    );
    // WP4 改价信任边界：标准价/名称按主数据锚定（客户端价仅展示快照）
    const { lines: anchoredLines, overrides } = await anchorSettleLines(carriedLines);
    await assertCanOverridePrices(ctx);

    // 挂单金额由服务端按统一计价内核计算（最终价 > 手动折扣 > 会员折扣），
    // 不信任前端传入的 discount 字段，避免挂单显示价与结算价口径漂移。
    const [memberRow, settings] = await Promise.all([
      parsed.data.memberId
        ? prisma.member.findUnique({
            where: { id: parsed.data.memberId },
            select: {
              memberLevel: true,
              memberExpiresAt: true,
              balance: true,
            },
          })
        : Promise.resolve(null),
      prisma.storeSettings.findUnique({ where: { id: 1 } }),
    ]);
    if (parsed.data.memberId && !memberRow) {
      return { ok: false, error: "会员不存在" };
    }
    const toQuoteLine = (i: SettleLineInput) => ({
      kind: i.kind,
      refId: i.refId,
      name: i.name,
      unitPriceCents: i.unitPriceCents,
      quantity: i.quantity,
      discount: i.discount,
      ...(i.manualDiscount != null ? { manualDiscount: i.manualDiscount } : {}),
      ...(i.finalPriceCents != null ? { finalPriceCents: i.finalPriceCents } : {}),
      ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
      ...(i.skuId ? { skuId: i.skuId } : {}),
    });

    const order = await prisma.$transaction(async (tx) => {
      // 纯寄养草稿挂单时 carriedLines 可能为空（寄养费行由 attach 后的服务端价生成）
      const carriedQuote =
        anchoredLines.length > 0
          ? quoteOrder({
              lines: anchoredLines.map(toQuoteLine),
              member: memberRow,
              settings,
              coupon: null,
              waiveCents: 0,
            })
          : null;
      const created = await tx.order.create({
        data: {
          orderNo: generateNo("ORD"),
          memberId: parsed.data.memberId ?? null,
          status: "PENDING",
          // 挂单金额按当前折扣口径展示（最终价 > 手动折扣 > 会员折扣），
          // 与结算页一致，避免只看标准价造成误导。
          totalAmount: toYuan(carriedQuote?.totalCents ?? 0),
          actualAmount: 0,
          items: {
            create: anchoredLines.map((line) => toPendingItemData(line)),
          },
        },
        select: { id: true, orderNo: true },
      });
      if (drafts.length === 0) return created;
      const attached = await attachBoardingDraftsToPendingOrder(tx, {
        orderId: created.id,
        memberId: parsed.data.memberId ?? null,
        drafts,
      });
      // 寄养费行由服务端生成（标准价入账，会员折扣/券交结算引擎），与离店登记口径一致
      const feeLines = attached.boardings.map(
        (b): SettleLineInput => ({
          kind: "BOARDING_FEE",
          refId: b.boardingId,
          name: `寄养结算 · ${b.boardingNo}（${b.petName}）`,
          unitPriceCents: b.standardCents,
          quantity: 1,
          discount: 1,
        })
      );
      const fullQuote = quoteOrder({
        lines: [...anchoredLines.map(toQuoteLine), ...feeLines],
        member: memberRow,
        settings,
        coupon: null,
        waiveCents: 0,
      });
      await tx.orderItem.createMany({
        data: feeLines.map((f) => ({
          orderId: created.id,
          kind: f.kind,
          name: f.name,
          quantity: f.quantity,
          unitPrice: toYuan(f.unitPriceCents),
          subtotal: toYuan(f.unitPriceCents * f.quantity),
        })),
      });
      // 散客挂单带寄养草稿时，挂单归属寄养所在会员
      await tx.order.update({
        where: { id: created.id },
        data: {
          totalAmount: toYuan(fullQuote.totalCents),
          ...(attached.memberId && attached.memberId !== (parsed.data.memberId ?? null)
            ? { memberId: attached.memberId }
            : {}),
        },
      });
      return created;
    });
    await auditPriceOverrides(ctx, order.id, overrides);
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
