// 营销业务 handler（P1-D）：优惠券模板 / 发券 / 领券 / 券列表
// 模板与发券仅老板；会员领券 claimCoupon 为登录员工可操作（收银台代领/会员端）。
import { randomInt } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { toCents, toYuan } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type {
  CouponTemplateView,
  CreateCouponTemplateInput,
  ActionResult,
  IssueCouponInput,
  IssueCouponResult,
  ClaimCouponInput,
  CouponView,
  ListCouponsInput,
  ListCouponsResult,
  PreviewCouponInput,
  PreviewCouponResult,
} from "@/lib/contract/marketing";

// ============ 券模板 ============

export async function listCouponTemplates(_args: unknown, _ctx: Ctx): Promise<CouponTemplateView[]> {
  const list = await prisma.couponTemplate.findMany({
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { coupons: true } } },
  });
  return list.map((t) => ({
    id: t.id,
    name: t.name,
    type: t.type,
    threshold: Number(t.threshold),
    value: Number(t.value),
    totalCount: t.totalCount,
    issuedCount: t._count.coupons,
    perMemberLimit: t.perMemberLimit,
    startAt: t.startAt.toISOString(),
    endAt: t.endAt.toISOString(),
    status: t.status,
    createdAt: t.createdAt.toISOString(),
  }));
}

const createTemplateSchema = z.object({
  name: z.string().min(1, "模板名称必填").max(30),
  type: z.enum(["FIXED_AMOUNT", "DISCOUNT"]),
  threshold: z.number().nonnegative("门槛不能为负"),
  value: z.number().positive("优惠值必须大于 0"),
  totalCount: z.number().int().min(-1, "发行量不能小于 -1"),
  perMemberLimit: z.number().int().min(1, "每人限领至少 1"),
  startAt: z.string().min(1, "开始时间必填"),
  endAt: z.string().min(1, "结束时间必填"),
});

export async function createCouponTemplate(args: CreateCouponTemplateInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = createTemplateSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  const d = parsed.data;
  // 折扣券 value 限定 1-99
  if (d.type === "DISCOUNT" && !(d.value >= 1 && d.value <= 99)) {
    return { ok: false, error: "折扣券的折扣百分比需在 1-99 之间" };
  }
  const startAt = new Date(d.startAt);
  const endAt = new Date(d.endAt);
  if (endAt <= startAt) return { ok: false, error: "结束时间需晚于开始时间" };

  try {
    const t = await prisma.couponTemplate.create({
      data: {
        name: d.name,
        type: d.type,
        threshold: toYuan(toCents(d.threshold)),
        // value 语义按类型区分：满减是金额（元），折扣是减免百分比（1–99）。
        // 百分比不能走「元→分→元」的金额换算路径（数值虽恰好不变，语义却是错的，
        // 后续任何人改这段都会踩坑）。口径见 src/lib/coupon-display.ts。
        value: d.type === "FIXED_AMOUNT" ? toYuan(toCents(d.value)) : d.value,
        totalCount: d.totalCount,
        perMemberLimit: d.perMemberLimit,
        startAt,
        endAt,
        status: "ON_SALE",
      },
    });
    return { ok: true, id: t.id };
  } catch {
    return { ok: false, error: "创建模板失败" };
  }
}

const toggleTemplateSchema = z.object({
  templateId: z.string().min(1),
  status: z.enum(["ON_SALE", "OFF_SALE"]),
});

export async function toggleCouponTemplate(
  args: { templateId: string; status: "ON_SALE" | "OFF_SALE" },
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = toggleTemplateSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    await prisma.couponTemplate.update({
      where: { id: parsed.data.templateId },
      data: { status: parsed.data.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新模板状态失败" };
  }
}

// ============ 发券 ============
// 生成券码：固定前缀 CP + 8 位不可预测字符（密码学随机，避免按发行时间推算券码）
function genCouponCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++) {
    s += chars[randomInt(chars.length)];
  }
  return `CP${s}`;
}

export async function issueCoupon(args: IssueCouponInput, _ctx: Ctx): Promise<IssueCouponResult> {
  const parsed = z
    .object({
      templateId: z.string().min(1),
      count: z.number().int().min(1, "发券数量至少 1").max(100, "单次最多 100 张"),
      memberId: z.string().min(1, "请选择归属会员"),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };

  try {
    return await prisma.$transaction(async (tx) => {
      const template = await tx.couponTemplate.findUnique({
        where: { id: parsed.data.templateId },
      });
      if (!template) throw new Error("模板不存在");
      if (template.status !== "ON_SALE") throw new Error("模板已停用");

      // 发行量校验（-1 不限量）
      const issued = await tx.coupon.count({ where: { templateId: template.id } });
      if (template.totalCount !== -1 && issued + parsed.data.count > template.totalCount) {
        throw new Error(`超出发行量（已发 ${issued} / 限 ${template.totalCount}）`);
      }

      // 每人限领校验
      const held = await tx.coupon.count({
        where: { templateId: template.id, memberId: parsed.data.memberId },
      });
      if (held + parsed.data.count > template.perMemberLimit) {
        throw new Error(`该会员限领 ${template.perMemberLimit} 张（已领 ${held}）`);
      }

      const codes: string[] = [];
      const now = new Date();
      for (let i = 0; i < parsed.data.count; i++) {
        // 券码唯一冲突时重试
        let code = genCouponCode();
        let exists = await tx.coupon.findFirst({ where: { code } });
        let tries = 0;
        while (exists && tries < 5) {
          code = genCouponCode();
          exists = await tx.coupon.findFirst({ where: { code } });
          tries += 1;
        }
        if (exists) throw new Error("券码生成冲突，请重试");
        const c = await tx.coupon.create({
          data: {
            templateId: template.id,
            code,
            memberId: parsed.data.memberId,
            status: "AVAILABLE",
            issuedAt: now,
            expiresAt: template.endAt,
          },
        });
        codes.push(c.code);
      }
      return { ok: true as const, codes, issuedCount: codes.length };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || "发券失败" };
  }
}

// ============ 会员领券 ============
// 输入券码绑定到会员（券须 AVAILABLE 且未绑定）；校验模板时效、发行量、每人限领
export async function claimCoupon(args: ClaimCouponInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z
    .object({ memberId: z.string().min(1), code: z.string().min(1).max(30) })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };

  try {
    return await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({ where: { id: parsed.data.memberId } });
      if (!member) throw new Error("会员不存在");
      const coupon = await tx.coupon.findUnique({
        where: { code: parsed.data.code.trim().toUpperCase() },
        include: { template: true },
      });
      if (!coupon) throw new Error("券码不存在");
      if (coupon.memberId && coupon.memberId !== member.id) {
        throw new Error("该券已绑定其他会员");
      }
      if (coupon.memberId === member.id) {
        throw new Error("该券已在您名下，无需重复领取");
      }
      if (coupon.status !== "AVAILABLE") throw new Error("该券不可领取（已使用/已过期）");
      if (coupon.expiresAt < new Date()) throw new Error("该券已过期");
      if (coupon.template.status !== "ON_SALE") throw new Error("该券模板已停用");

      const now = new Date();
      if (now < coupon.template.startAt) throw new Error("活动尚未开始");
      if (now > coupon.template.endAt) throw new Error("活动已结束");

      // 每人限领校验（当前会员已领取数；尚未绑定该券，不包含本张）
      const held = await tx.coupon.count({
        where: { templateId: coupon.templateId, memberId: member.id },
      });
      if (held >= coupon.template.perMemberLimit) {
        throw new Error(`每人限领 ${coupon.template.perMemberLimit} 张，已达到上限`);
      }

      await tx.coupon.update({
        where: { id: coupon.id },
        data: { memberId: member.id },
      });
      return { ok: true as const, id: coupon.id };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || "领券失败" };
  }
}

// 收银台券预校验（不落库）：与 ledger settleOrderTx 的券口径保持一致（门槛/优惠基于折前原价）
export async function previewCoupon(
  args: PreviewCouponInput,
  _ctx: Ctx
): Promise<PreviewCouponResult> {
  const parsed = z
    .object({
      code: z.string().min(1).max(30),
      memberId: z.string().nullable().optional(),
      orderAmountCents: z.number().int().min(0),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };

  await syncExpiredCoupons();
  const coupon = await prisma.coupon.findUnique({
    where: { code: parsed.data.code.trim().toUpperCase() },
    include: { template: true },
  });
  if (!coupon) return { ok: false, error: "优惠券不存在" };

  const now = new Date();
  if (coupon.status !== "AVAILABLE") return { ok: false, error: "优惠券不可用（已使用或作废）" };
  if (coupon.expiresAt < now) return { ok: false, error: "优惠券已过期" };
  // D3：模板停用后存量券仍可核销
  if (now < coupon.template.startAt) return { ok: false, error: "券活动尚未开始" };
  // 与结算侧 resolveCouponForQuote 的文案与判定保持一致
  if (coupon.memberId && !parsed.data.memberId) {
    return { ok: false, error: "该优惠券已绑定会员，需选择对应会员下单" };
  }
  if (coupon.memberId && coupon.memberId !== parsed.data.memberId) {
    return { ok: false, error: "该优惠券不适用于当前会员" };
  }

  const orderCents = parsed.data.orderAmountCents;
  const thresholdCents = toCents(Number(coupon.template.threshold));
  if (thresholdCents > 0 && orderCents < thresholdCents) {
    return { ok: false, error: `订单需满 ${toYuan(thresholdCents).toFixed(2)} 元可用该券` };
  }

  const value = Number(coupon.template.value);
  const benefit =
    coupon.template.type === "FIXED_AMOUNT"
      ? Math.min(toCents(value), orderCents)
      : Math.round(orderCents * (value / 100));

  return {
    ok: true,
    code: coupon.code,
    name: coupon.template.name,
    type: coupon.template.type,
    benefitCents: benefit,
    couponOnlyCents: orderCents - benefit,
    thresholdCents,
    expiresAt: coupon.expiresAt.toISOString(),
  };
}

// ============ 券状态同步 / 作废 ============

// 过期券自动从 AVAILABLE 置为 EXPIRED（启动、列表、预校验、结算前均可调用，幂等）
export async function syncExpiredCoupons(): Promise<number> {
  const result = await prisma.coupon.updateMany({
    where: { status: "AVAILABLE", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return result.count;
}

// 手动作废：仅 AVAILABLE 可作废，作废后不可核销
export async function cancelCoupon(
  args: { couponId: string },
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = z.object({ couponId: z.string().min(1) }).safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  const result = await prisma.coupon.updateMany({
    where: { id: parsed.data.couponId, status: "AVAILABLE" },
    data: { status: "CANCELLED" },
  });
  if (result.count === 0) return { ok: false, error: "券不存在或已不可作废" };
  return { ok: true };
}

// 会员持券（收银台选会员后展示可用券）
export async function memberCoupons(
  args: { memberId: string; includeUnavailable?: boolean },
  _ctx: Ctx
): Promise<CouponView[]> {
  const memberId = args?.memberId;
  if (!memberId) return [];
  await syncExpiredCoupons();
  const coupons = await prisma.coupon.findMany({
    where: {
      memberId,
      ...(args.includeUnavailable ? {} : { status: "AVAILABLE" }),
    },
    orderBy: { expiresAt: "asc" },
    take: 50,
    include: {
      template: { select: { name: true, type: true, threshold: true, value: true } },
      member: { select: { name: true } },
    },
  });
  const orderIds = [...new Set(coupons.map((c) => c.orderId).filter(Boolean))] as string[];
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, orderNo: true },
      })
    : [];
  const orderNoById = new Map(orders.map((o) => [o.id, o.orderNo]));
  return coupons.map((c) => ({
    id: c.id,
    code: c.code,
    templateName: c.template.name,
    type: c.template.type,
    threshold: Number(c.template.threshold),
    value: Number(c.template.value),
    memberId: c.memberId,
    memberName: c.member?.name ?? null,
    status: c.status,
    orderId: c.orderId,
    orderNo: c.orderId ? orderNoById.get(c.orderId) ?? null : null,
    issuedAt: c.issuedAt.toISOString(),
    usedAt: c.usedAt ? c.usedAt.toISOString() : null,
    expiresAt: c.expiresAt.toISOString(),
  }));
}

// ============ 券列表（筛选：模板/状态/会员/关键词） ============

export async function listCoupons(args: ListCouponsInput, _ctx: Ctx): Promise<ListCouponsResult> {
  await syncExpiredCoupons();
  const status = args?.status && args.status !== "ALL" ? args.status : undefined;
  const keyword = args?.keyword?.trim();
  const where: Prisma.CouponWhereInput = {
    ...(args?.templateId ? { templateId: args.templateId } : {}),
    ...(status ? { status: status as Prisma.CouponWhereInput["status"] } : {}),
    ...(args?.memberId ? { memberId: args.memberId } : {}),
    ...(keyword
      ? {
          OR: [
            { code: { contains: keyword } },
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

  const [coupons, total] = await Promise.all([
    prisma.coupon.findMany({
      where,
      orderBy: { issuedAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 50,
      include: {
        template: { select: { name: true, type: true, threshold: true, value: true } },
        member: { select: { name: true } },
      },
    }),
    prisma.coupon.count({ where }),
  ]);

  const orderIds = [...new Set(coupons.map((c) => c.orderId).filter(Boolean))] as string[];
  const orders = orderIds.length
    ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNo: true } })
    : [];
  const orderNoById = new Map(orders.map((o) => [o.id, o.orderNo]));

  const view: CouponView[] = coupons.map((c) => ({
    id: c.id,
    code: c.code,
    templateName: c.template.name,
    type: c.template.type,
    threshold: Number(c.template.threshold),
    value: Number(c.template.value),
    memberId: c.memberId,
    memberName: c.member?.name ?? null,
    status: c.status,
    orderId: c.orderId,
    orderNo: c.orderId ? orderNoById.get(c.orderId) ?? null : null,
    issuedAt: c.issuedAt.toISOString(),
    usedAt: c.usedAt ? c.usedAt.toISOString() : null,
    expiresAt: c.expiresAt.toISOString(),
  }));
  return { coupons: view, total };
}