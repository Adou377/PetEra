// 订单业务 handler（迁移自 src/app/(app)/orders/actions.ts 服务端函数体）
// requireAuth()/requireRole() 由 dispatcher 鉴权替代：refundOrder 的 BOSS 角色在 registerChannel role 选项。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { refundOrder as ledgerRefund, buildReceiptSnapshot } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  OrderFilter,
  OrderListResult,
  OrderDetailView,
  OrderReceipt,
  OrderActionResult,
  ConvertOrderToMemberInput,
  ConvertOrderToMemberResult,
  RefundOrderInput,
  RefundOrderResult,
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
      refundedAmount: Number(o.refundedAmount),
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
      refundRecords: {
        orderBy: { createdAt: "asc" },
        include: {
          staff: { select: { name: true } },
          items: true,
        },
      },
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
    refundedAmount: Number(order.refundedAmount),
    itemCount: order.items.reduce((s, i) => s + i.quantity, 0),
    paymentMethods: [...new Set(order.paymentRecords.map((p) => p.method))],
    createdAt: order.createdAt.toISOString(),
    remark: order.remark,
    items: order.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      redeemKind: i.redeemKind,
      name:
        (i.name ??
          i.service?.name ??
          i.product?.name ??
          i.package?.packageType.name ??
          i.kind) + (i.skuName ? `（${i.skuName}）` : ""),
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      subtotal: Number(i.subtotal),
      paidAmount: Number(i.paidAmount),
      refundedAmount: Number(i.refundedAmount),
      refundedQuantity: i.refundedQuantity,
    })),
    payments: order.paymentRecords.map((p) => ({
      id: p.id,
      method: p.method,
      amount: Number(p.amount),
      status: p.status,
    })),
    refunds: order.refundRecords.map((r) => ({
      id: r.id,
      amount: Number(r.amount),
      balanceRefundAmount: Number(r.balanceRefundAmount),
      externalRefundAmount: Number(r.externalRefundAmount),
      reason: r.reason,
      staffName: r.staff?.name ?? null,
      createdAt: r.createdAt.toISOString(),
      items: r.items.map((ri) => ({
        id: ri.id,
        name: ri.name,
        quantity: ri.quantity,
        amount: Number(ri.amount),
      })),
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

const refundSchema = z.object({
  orderId: z.string().min(1, "缺少订单 ID"),
  items: z
    .array(
      z.object({
        orderItemId: z.string().min(1),
        quantity: z.number().int().min(0, "退款数量无效"),
        refundCents: z.number().int().min(0, "退款金额无效"),
      })
    )
    .min(1, "请选择要退款的明细"),
  reason: z.string().trim().max(200, "退款原因最多 200 字").optional(),
});

// 行级退款：按明细行退数量 / 金额（支持多次部分退款）
export async function refundOrder(
  args: RefundOrderInput,
  _ctx: Ctx
): Promise<RefundOrderResult> {
  const parsed = refundSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    const data = await ledgerRefund({
      orderId: parsed.data.orderId,
      items: parsed.data.items,
      ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
      // 老板本人退款不关联员工档案
      staffId: null,
    });
    return { ok: true, data };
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

// ============ 散客订单转会员 ============
// 仅已结算的散客订单（status=PAID 且无 memberId）可转：
// - 手机号已是会员：直接关联现有会员档案（不覆盖档案资料）
// - 手机号未建档：新建会员档案后关联
// 只做档案关联，不追溯会员折扣 / 等级，订单金额与支付记录保持不变；同步刷新小票快照。

const convertOrderSchema = z.object({
  orderId: z.string().min(1, "缺少订单 ID"),
  name: z.string().trim().max(30, "姓名最多 30 个字").optional().default(""),
  phone: z
    .string()
    .trim()
    .min(5, "手机号格式不正确")
    .max(20, "手机号格式不正确")
    .regex(/^[0-9+\-\s]+$/, "手机号格式不正确"),
  wechat: z.string().trim().max(50, "微信最多 50 个字").optional().nullable(),
  birthday: z.string().optional().nullable(),
  gender: z.enum(["MALE", "FEMALE"]).optional().nullable(),
  remark: z.string().trim().max(200, "备注最多 200 个字").optional().nullable(),
});

export async function convertOrderToMember(
  args: ConvertOrderToMemberInput,
  ctx: Ctx
): Promise<ConvertOrderToMemberResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };

  const parsed = convertOrderSchema.safeParse(args);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      if (!key) continue;
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "参数错误",
      fieldErrors,
    };
  }
  const d = parsed.data;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: d.orderId },
        select: { id: true, orderNo: true, status: true, memberId: true },
      });
      if (!order) throw new Error("订单不存在");
      if (order.memberId) throw new Error("该订单已关联会员");
      if (order.status !== "PAID") throw new Error("仅已结算的散客订单可转会员");

      let birthday: Date | null = null;
      if (d.birthday) {
        birthday = new Date(d.birthday);
        if (Number.isNaN(birthday.getTime())) throw new Error("生日格式不正确");
      }

      let member = await tx.member.findUnique({ where: { phone: d.phone } });
      const linkedExisting = !!member;
      if (!member) {
        if (!d.name) throw new Error("姓名必填");
        member = await tx.member.create({
          data: {
            name: d.name,
            phone: d.phone,
            wechat: d.wechat || null,
            birthday,
            gender: d.gender ?? null,
            remark: d.remark || null,
          },
        });
      }

      await tx.order.update({
        where: { id: order.id },
        data: { memberId: member.id },
      });

      // 重建并落库小票快照（会员姓名 / 手机号 / 余额随之更新）
      const receipt = await buildReceiptSnapshot(tx, order.id);

      return {
        orderId: order.id,
        orderNo: order.orderNo,
        memberId: member.id,
        memberName: member.name,
        memberPhone: member.phone,
        linkedExisting,
        receipt,
      };
    });

    return { ok: true, data: result };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") {
      return { ok: false, error: "该手机号已被其他会员使用，请刷新后重试" };
    }
    return { ok: false, error: (e as Error).message || "转会员失败" };
  }
}