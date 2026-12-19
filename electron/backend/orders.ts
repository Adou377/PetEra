// 订单业务 handler（迁移自 src/app/(app)/orders/actions.ts 服务端函数体）
// requireAuth()/requireRole() 由 dispatcher 鉴权替代：refundOrder 的 BOSS 角色在 registerChannel role 选项。
import { prisma } from "@/lib/prisma";
import { refundOrder as ledgerRefund, buildReceiptSnapshot } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  OrderFilter,
  OrderListResult,
  OrderDetailView,
  OrderReceipt,
  OrderActionResult,
} from "@/lib/contract/orders";

export async function listOrders(
  args: { filter?: OrderFilter } | undefined,
  _ctx: Ctx
): Promise<OrderListResult> {
  const filter = args?.filter ?? {};
  const status =
    filter.status && filter.status !== "ALL" ? filter.status : undefined;
  const keyword = filter.keyword?.trim();

  const where = {
    ...(status ? { status } : {}),
    ...(keyword
      ? {
          OR: [
            { orderNo: { contains: keyword } },
            {
              member: {
                OR: [
                  { name: { contains: keyword } },
                  { phone: { contains: keyword } },
                ],
              },
            },
          ],
        }
      : {}),
  };

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: filter.skip ?? 0,
      take: filter.take ?? 20,
      include: {
        member: { select: { name: true, phone: true } },
        staff: { select: { name: true } },
        items: { select: { quantity: true } },
        paymentRecords: { select: { method: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return {
    orders: orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      memberName: o.member?.name ?? null,
      memberPhone: o.member?.phone ?? null,
      staffName: o.staff?.name ?? null,
      status: o.status,
      totalAmount: Number(o.totalAmount),
      discountAmount: Number(o.discountAmount),
      actualAmount: Number(o.actualAmount),
      balanceAmount: Number(o.balanceAmount),
      itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
      paymentMethods: [...new Set(o.paymentRecords.map((p) => p.method))],
      createdAt: o.createdAt.toISOString(),
    })),
    total,
  };
}

export async function getOrderDetail(
  args: { orderId: string },
  _ctx: Ctx
): Promise<OrderDetailView> {
  const order = await prisma.order.findUnique({
    where: { id: args?.orderId },
    include: {
      member: { select: { name: true, phone: true } },
      staff: { select: { name: true } },
      items: {
        include: {
          service: { select: { name: true } },
          product: { select: { name: true } },
          package: { select: { packageType: { select: { name: true } } } },
        },
      },
      paymentRecords: true,
    },
  });
  // P0-4：规格名随订单条目快照展示（skuName 已在条目上）

  if (!order) throw new Error("订单不存在");

  return {
    id: order.id,
    orderNo: order.orderNo,
    memberName: order.member?.name ?? null,
    memberPhone: order.member?.phone ?? null,
    staffName: order.staff?.name ?? null,
    status: order.status,
    totalAmount: Number(order.totalAmount),
    discountAmount: Number(order.discountAmount),
    actualAmount: Number(order.actualAmount),
    balanceAmount: Number(order.balanceAmount),
    itemCount: order.items.reduce((s, i) => s + i.quantity, 0),
    paymentMethods: [...new Set(order.paymentRecords.map((p) => p.method))],
    createdAt: order.createdAt.toISOString(),
    remark: order.remark,
    items: order.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      redeemKind: i.redeemKind,
      name:
        (i.service?.name ??
          i.product?.name ??
          i.package?.packageType.name ??
          i.kind) + (i.skuName ? `（${i.skuName}）` : ""),
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      subtotal: Number(i.subtotal),
    })),
    payments: order.paymentRecords.map((p) => ({
      id: p.id,
      method: p.method,
      amount: Number(p.amount),
      status: p.status,
    })),
  };
}

// P0-1：电子小票。优先读取结算时落库的快照；历史订单无快照时按当前数据补建。
export async function getOrderReceipt(
  args: { orderId: string },
  _ctx: Ctx
): Promise<OrderReceipt> {
  const order = await prisma.order.findUnique({
    where: { id: args?.orderId },
    select: { id: true, receiptSnapshot: true },
  });
  if (!order) throw new Error("订单不存在");
  if (order.receiptSnapshot) {
    return order.receiptSnapshot as unknown as OrderReceipt;
  }
  return await prisma.$transaction((tx) => buildReceiptSnapshot(tx, order.id));
}

export async function refundOrder(
  args: { orderId: string; refundCents: number; staffId?: string },
  _ctx: Ctx
): Promise<OrderActionResult> {
  try {
    await ledgerRefund({
      orderId: args.orderId,
      refundCents: args.refundCents,
      // 老板本人退款不关联员工档案
      staffId: args.staffId || null,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "退款失败" };
  }
}

// 待结算订单取消：PENDING → CANCELLED（订单中心与收银台共用）
export async function cancelPendingOrder(
  args: { orderId: string },
  _ctx: Ctx
): Promise<OrderActionResult> {
  const result = await prisma.order.updateMany({
    where: { id: args.orderId, status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  if (result.count === 0) return { ok: false, error: "订单不存在或已结算" };
  return { ok: true };
}