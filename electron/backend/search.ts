// 全局搜索业务 handler（迁移自 src/app/(app)/search/actions.ts 服务端函数体）
// 鉴权统一交给 dispatcher；角色判断改用 ctx.role（商品仅老板可见，与库存页权限一致）。
import { prisma } from "@/lib/prisma";
import type { Ctx } from "../src/ipc";
import type { SearchResults } from "@/lib/contract/search";

const EMPTY: SearchResults = { members: [], orders: [], products: [] };
const LIMIT = 5;

export async function globalSearch(args: { query: string }, ctx: Ctx): Promise<SearchResults> {
  const q = (args?.query ?? "").trim();
  if (!q) return EMPTY;

  const contains = { contains: q };

  const [members, orders, products] = await Promise.all([
    prisma.member.findMany({
      where: { OR: [{ name: contains }, { phone: contains }, { wechat: contains }] },
      take: LIMIT,
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, phone: true, wechat: true },
    }),
    prisma.order.findMany({
      where: {
        OR: [
          { orderNo: contains },
          { member: { OR: [{ name: contains }, { phone: contains }] } },
        ],
      },
      take: LIMIT,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        orderNo: true,
        actualAmount: true,
        status: true,
        member: { select: { name: true, phone: true } },
      },
    }),
    ctx.role === "BOSS"
      ? prisma.product.findMany({
          where: {
            OR: [
              { name: contains },
              { brand: contains },
              { barcode: contains },
              { spec: contains },
            ],
          },
          take: LIMIT,
          orderBy: { name: "asc" },
          select: { id: true, name: true, brand: true, spec: true, barcode: true },
        })
      : Promise.resolve([]),
  ]);

  return {
    members: members.map((m) => ({
      id: m.id,
      label: m.name,
      sublabel: m.phone + (m.wechat ? ` · 微信 ${m.wechat}` : ""),
      href: `/members?member=${m.id}`,
    })),
    orders: orders.map((o) => ({
      id: o.id,
      label: o.orderNo,
      sublabel:
        (o.member?.name ?? "散客") +
        (o.member?.phone ? ` · ${o.member.phone}` : "") +
        ` · ¥${Number(o.actualAmount).toFixed(2)}`,
      href: `/orders?order=${o.id}`,
    })),
    products: products.map((p) => ({
      id: p.id,
      label: p.name,
      sublabel:
        [p.brand, p.spec].filter(Boolean).join(" · ") +
        (p.barcode ? ` · 条码 ${p.barcode}` : ""),
      href: "/inventory",
    })),
  };
}