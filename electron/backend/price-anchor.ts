// WP4 改价信任边界：结算/挂单行的标准价与名称一律服务端按主数据锚定，
// 前端传价仅作展示快照；显式改价走 finalPriceCents（D-1：允许上浮，下限 0），
// manualDiscount 为显式折扣（≤1，不允许加价）。
// 云端模式（D-2/D-3）：非 OWNER 提交改价行直接拒绝；OWNER 改价写 AuditLog。
import { prisma } from "@/lib/prisma";
import { boardingDays } from "@/lib/boarding-days";
import { toCents } from "@/lib/ledger";
import type { Ctx } from "../src/ipc";
import type { SettleLineInput } from "@/lib/contract/pos";

export type PriceOverride = {
  name: string;
  standardCents: number;
  overrideCents: number;
};

async function anchorBoardingFee(
  line: SettleLineInput,
  pendingOrderId?: string
): Promise<{ standardCents: number; name: string }> {
  const b = await prisma.boarding.findUnique({ where: { id: line.refId } });
  if (!b) throw new Error(`寄养记录不存在：${line.name}`);
  if (b.totalFee != null) {
    // 已登记离店（离店登记 / 随挂单关单）：以寄养记录上的服务端标准费为准
    return { standardCents: toCents(Number(b.totalFee)), name: line.name };
  }
  // 未关单（理论只出现在异常载入）：按自然日口径现算
  const checkOutAt = b.actualCheckOutAt ?? b.expectedCheckOutAt;
  const standardCents = Math.max(
    0,
    boardingDays(b.checkInAt, checkOutAt) * toCents(Number(b.dailyRate))
  );
  void pendingOrderId;
  return { standardCents, name: line.name };
}

/**
 * 锚定结算/挂单行：unitPriceCents/name 改为服务端主数据值，discount 字段
 * 本就不参与服务端计价（quoteOrder 用会员权益与 manualDiscount）。
 * 返回锚定后的行与显式改价清单（finalPriceCents != null 的行）。
 */
export async function anchorSettleLines(
  lines: SettleLineInput[],
  opts: { pendingOrderId?: string } = {}
): Promise<{ lines: SettleLineInput[]; overrides: PriceOverride[] }> {
  const anchored = await Promise.all(
    lines.map(async (l): Promise<SettleLineInput> => {
      switch (l.kind) {
        case "SERVICE": {
          const svc = await prisma.service.findUnique({ where: { id: l.refId } });
          if (!svc) throw new Error(`服务不存在或已删除：${l.name}`);
          return {
            ...l,
            name: svc.name,
            unitPriceCents: toCents(Number(svc.standardPrice)),
          };
        }
        case "PRODUCT": {
          const productId = l.skuId
            ? (await prisma.productSku.findUnique({ where: { id: l.skuId } }))
                ?.productId ?? l.refId
            : l.refId;
          const product = await prisma.product.findUnique({
            where: { id: productId },
          });
          if (!product) throw new Error(`商品不存在或已删除：${l.name}`);
          let skuName: string | null = null;
          let standard = Number(product.retailPrice);
          if (l.skuId) {
            const sku = await prisma.productSku.findUnique({
              where: { id: l.skuId },
            });
            if (!sku) throw new Error(`商品规格不存在：${l.name}`);
            skuName = sku.name;
            standard = Number(sku.retailPrice);
          }
          return {
            ...l,
            name: skuName ? `${product.name}（${skuName}）` : product.name,
            unitPriceCents: toCents(standard),
          };
        }
        case "PACKAGE": {
          const pt = await prisma.packageType.findUnique({
            where: { id: l.refId },
          });
          if (!pt) throw new Error(`套餐不存在或已删除：${l.name}`);
          return { ...l, name: pt.name, unitPriceCents: toCents(Number(pt.price)) };
        }
        case "PACKAGE_REDEMPTION": {
          // 套餐核销行金额恒为 0（口径：核销不产生收入）
          return { ...l, unitPriceCents: 0 };
        }
        case "BOARDING_FEE": {
          const { standardCents, name } = await anchorBoardingFee(l, opts.pendingOrderId);
          return { ...l, name, unitPriceCents: standardCents };
        }
      }
    })
  );
  const overrides: PriceOverride[] = anchored
    .filter((l) => l.finalPriceCents != null)
    .map((l) => ({
      name: l.name,
      standardCents: l.unitPriceCents,
      overrideCents: l.finalPriceCents!,
    }));
  return { lines: anchored, overrides };
}

/**
 * D-2：云端模式改价权限——非 OWNER 拒绝。本机模式（LOCAL）信任边界内不限制。
 */
export async function assertCanOverridePrices(ctx: Ctx): Promise<void> {
  if (ctx.mode !== "CLOUD" || !ctx.storeId || !ctx.userId) return;
  const sm = await prisma.storeMember.findFirst({
    where: { storeId: ctx.storeId, userId: ctx.userId, status: "ACTIVE" },
    select: { role: true },
  });
  if (sm?.role !== "OWNER") {
    throw new Error("仅老板可以在云端模式改价");
  }
}

/**
 * D-3：云端模式改价写审计（本机不写）。失败不阻断业务（审计非资损路径）。
 */
export async function auditPriceOverrides(
  ctx: Ctx,
  target: string,
  overrides: PriceOverride[]
): Promise<void> {
  if (ctx.mode !== "CLOUD" || !ctx.storeId || !ctx.userId || overrides.length === 0) {
    return;
  }
  await prisma.auditLog
    .create({
      data: {
        storeId: ctx.storeId,
        actorUserId: ctx.userId,
        action: "PRICE_OVERRIDE",
        target,
        detail: { lines: overrides },
      },
    })
    .catch(() => {});
}
