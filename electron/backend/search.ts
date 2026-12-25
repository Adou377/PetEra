// 全局搜索业务 handler（迁移自 src/app/(app)/search/actions.ts 服务端函数体）
// 鉴权统一交给 dispatcher。
import { prisma } from "@/lib/prisma";
import type { Ctx } from "../src/ipc";
import type { SearchResults } from "@/lib/contract/search";

// 会员检索已统一收敛至 electron/backend/member-lookup.ts；本 handler 仅保留订单/商品检索。
const EMPTY: SearchResults = { orders: [], products: [] };
const LIMIT = 5;

export async function globalSearch(args: { query: string }, _ctx: Ctx): Promise<SearchResults> {
  const q = (args?.query ?? "").trim();
  if (!q) return EMPTY;

  const contains = { contains: q };

  const [orders, products] = await Promise.all([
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
    prisma.product.findMany({
      where: {
        OR: [
          { name: contains },
          { brandRef: { name: contains } },
          { barcode: contains },
          { spec: contains },
        ],
      },
      take: LIMIT,
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        brandRef: { select: { name: true } },
        spec: true,
        barcode: true,
      },
    }),
  ]);

  return {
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
        [p.brandRef?.name, p.spec].filter(Boolean).join(" · ") +
        (p.barcode ? ` · 条码 ${p.barcode}` : ""),
      href: "/inventory",
    })),
  };
}