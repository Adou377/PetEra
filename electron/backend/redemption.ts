// 积分兑换业务 handler（迁移自 src/app/(app)/redemption/actions.ts 服务端函数体）
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  listRedeemableProducts as runListRedeemable,
  listRedemptions as runListRedemptions,
  redeemProduct as runRedeemProduct,
} from "@/lib/redemption";
import type { Ctx } from "../src/ipc";
import type {
  RedemptionCatalog,
  RedeemMember,
  RedeemProductInput,
  RedeemProductResult,
} from "@/lib/contract/redemption";

export async function getRedemptionCatalog(_args: unknown, _ctx: Ctx): Promise<RedemptionCatalog> {
  const [products, redemptions] = await Promise.all([
    runListRedeemable(),
    runListRedemptions(),
  ]);
  return { products, redemptions };
}

// 会员搜索（兑换选择会员，复用收银台口径）
export async function searchRedeemMembers(args: { query: string }, _ctx: Ctx): Promise<RedeemMember[]> {
  const q = (args?.query ?? "").trim();
  if (!q) return [];
  const members = await prisma.member.findMany({
    where: {
      OR: [{ name: { contains: q } }, { phone: { contains: q } }],
    },
    take: 8,
    include: {
      pointsBatches: {
        where: { remainingPoints: { gt: 0 }, expiresAt: { gt: new Date() } },
        select: { remainingPoints: true },
      },
    },
  });
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    phone: m.phone,
    availablePoints: m.pointsBatches.reduce((s, b) => s + b.remainingPoints, 0),
  }));
}

const redeemSchema = z.object({
  memberId: z.string().min(1, "请选择会员"),
  productId: z.string().min(1),
  quantity: z.number().int().min(1),
});

export async function redeemProduct(args: RedeemProductInput, ctx: Ctx): Promise<RedeemProductResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = redeemSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    const r = await runRedeemProduct({
      memberId: parsed.data.memberId,
      productId: parsed.data.productId,
      quantity: parsed.data.quantity,
      staffId: ctx.userId,
    });
    return { ok: true, data: { redemptionNo: r.redemptionNo } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "兑换失败" };
  }
}