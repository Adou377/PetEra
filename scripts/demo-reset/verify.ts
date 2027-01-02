// 模拟数据一致性校验
import { prisma } from "../db-client";

const num = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
let issues = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) console.log(`  ✅ ${name}${detail ? ` — ${detail}` : ""}`);
  else {
    issues++;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  console.log("== 登录账号 ==");
  const users = await prisma.user.count();
  const sessions = await prisma.session.count();
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } });
  check("登录账号保留", users === 1, `users=${users} sessions=${sessions}`);
  check("门店设置保留", !!settings, settings?.storeName ?? "");

  console.log("== 数据量 ==");
  const counts: Record<string, number> = {};
  for (const m of ["member", "pet", "order", "orderItem", "paymentRecord", "balanceLog", "boarding", "cage", "appointment", "product", "service", "package", "packageType", "coupon", "couponTemplate", "stockLog", "stocktake", "expense", "commissionPeriod", "refundRecord", "cardRefundLog", "petVaccine", "dewormRecord", "productBatch"] as const) {
    // 各模型 delegate 的泛型签名不同，联合类型无法直接调用 count，这里按统一签名取用
    counts[m] = await (prisma[m] as unknown as { count: () => Promise<number> }).count();
  }
  console.log(JSON.stringify(counts, null, 1));
  check("会员 200+", counts.member >= 200, `${counts.member}`);
  check("订单覆盖广", counts.order > 2000, `${counts.order}`);

  console.log("== 订单金额勾稽 ==");
  const orders = await prisma.order.findMany();
  let badMoney = 0;
  let badPaidSum = 0;
  for (const o of orders) {
    // 待结算寄养单与 registerBoardingCheckOut 一致：actualAmount=0、total=标准价，交结算引擎重算
    const isPendingBoarding = o.status === "PENDING";
    if (!isPendingBoarding) {
      const diff = num(o.totalAmount) - num(o.discountAmount) - num(o.waiveAmount) - num(o.actualAmount);
      if (Math.abs(diff) > 0.011) badMoney++;
    }
    if (o.status === "PAID") {
      const pays = await prisma.paymentRecord.findMany({ where: { orderId: o.id } });
      const sum = pays.reduce((s, p) => s + num(p.amount), 0);
      if (Math.abs(sum - num(o.actualAmount)) > 0.011) badPaidSum++;
    }
  }
  check("total-discount-waive=actual", badMoney === 0, `${badMoney} 笔异常`);
  check("支付记录合计=实付", badPaidSum === 0, `${badPaidSum} 笔异常`);

  console.log("== 会员余额勾稽 ==");
  const members = await prisma.member.findMany();
  const logs = await prisma.balanceLog.findMany({ orderBy: { createdAt: "asc" } });
  const deltaByMember = new Map<string, number>();
  for (const l of logs) {
    deltaByMember.set(l.memberId, (deltaByMember.get(l.memberId) ?? 0) + num(l.amount) + num(l.giftAmount));
  }
  let badBalance = 0;
  const levels = { NORMAL: 0, SILVER: 0, GOLD: 0, PLATINUM: 0, BLACK_GOLD: 0 };
  let expired = 0;
  for (const m of members) {
    const delta = deltaByMember.get(m.id) ?? 0;
    if (Math.abs(delta / 100 - num(m.balance)) > 0.011) badBalance++;
    if (m.memberLevel in levels) levels[m.memberLevel as keyof typeof levels]++;
    if (m.memberExpiresAt && m.memberExpiresAt < new Date()) expired++;
  }
  check("余额=流水合计", badBalance === 0, `${badBalance} 名异常`);
  check("等级分布", true, JSON.stringify(levels));
  check("含已到期会员", expired > 0, `${expired} 名`);
  const zeroBalanceWithExpiry = members.filter((m) => num(m.balance) === 0 && m.memberExpiresAt).length;
  check("含余额为0的到期会员(暂停权益)", zeroBalanceWithExpiry > 0, `${zeroBalanceWithExpiry} 名`);

  console.log("== 库存勾稽 ==");
  const products = await prisma.product.findMany({ include: { skus: true } });
  let badStock = 0;
  for (const p of products) {
    // 多规格商品的库存以 SKU 合计为准（finalize 已同步），此处仅校验无规格商品
    if (p.skus.length > 0) continue;
    const lg = await prisma.stockLog.findMany({ where: { productId: p.id, skuId: null } });
    if (lg.length === 0) continue;
    // 按 createdAt + 生成序号（id 数字后缀）排序，避免同日流水顺序错位
    lg.sort((a, b) => {
      const t = a.createdAt.getTime() - b.createdAt.getTime();
      if (t !== 0) return t;
      return (Number(a.id.split("_")[1]) || 0) - (Number(b.id.split("_")[1]) || 0);
    });
    const last = lg[lg.length - 1]!;
    if (last.balanceAfter !== p.stock) {
      badStock++;
      console.log(`    ⚠️ ${p.name}: stock=${p.stock} 末次流水=${last.balanceAfter}（${last.type} @ ${last.createdAt?.toISOString?.()}）`);
    }
  }
  check("商品库存=末次流水", badStock === 0, `${badStock} 个异常`);  const batches = await prisma.productBatch.findMany();
  let badBatch = 0;
  const byProduct = new Map<string, number>();
  for (const b of batches) byProduct.set(b.productId, (byProduct.get(b.productId) ?? 0) + b.quantity);
  for (const p of products) {
    if (!byProduct.has(p.id)) continue;
    if ((byProduct.get(p.id) ?? 0) !== p.stock) badBatch++;
  }
  check("批次剩余合计=库存", badBatch === 0, `${badBatch} 个异常`);
  const lowStock = products.filter((p) => p.stock < p.warningThreshold);
  check("含低库存预警商品", lowStock.length > 0, `${lowStock.length} 个`);
  const skuProducts = await prisma.productSku.findMany();
  check("含多规格商品", skuProducts.length > 0, `${skuProducts.length} 个 SKU`);

  console.log("== 各状态覆盖 ==");
  const orderStatus = await prisma.order.groupBy({ by: ["status"], _count: true });
  console.log("  订单状态:", JSON.stringify(orderStatus.map((g) => ({ s: g.status, n: g._count }))));
  check("含退款/挂单/取消单", orderStatus.length >= 3);
  const pkgStatus = await prisma.package.groupBy({ by: ["status"], _count: true });
  console.log("  套餐状态:", JSON.stringify(pkgStatus.map((g) => ({ s: g.status, n: g._count }))));
  check("套餐含 USED_UP/EXPIRED", pkgStatus.some((g) => g.status === "USED_UP") && pkgStatus.some((g) => g.status === "EXPIRED"));
  const cageStatus = await prisma.cage.groupBy({ by: ["status"], _count: true });
  console.log("  笼位状态:", JSON.stringify(cageStatus.map((g) => ({ s: g.status, n: g._count }))));
  const boardingIn = await prisma.boarding.count({ where: { status: "CHECKED_IN" } });
  check("在住寄养", boardingIn > 0, `${boardingIn} 只在住`);
  const unsettled = await prisma.order.count({ where: { status: "PENDING", items: { some: { kind: "BOARDING_FEE" } } } });
  check("待结算寄养单", unsettled > 0, `${unsettled} 单`);
  const couponStatus = await prisma.coupon.groupBy({ by: ["status"], _count: true });
  console.log("  券状态:", JSON.stringify(couponStatus.map((g) => ({ s: g.status, n: g._count }))));
  const stk = await prisma.stocktake.groupBy({ by: ["status"], _count: true });
  console.log("  盘点单:", JSON.stringify(stk.map((g) => ({ s: g.status, n: g._count }))));
  const cp = await prisma.commissionPeriod.groupBy({ by: ["status"], _count: true });
  console.log("  提成单:", JSON.stringify(cp.map((g) => ({ s: g.status, n: g._count }))));
  check("提成单含 PAID/CONFIRMED", cp.some((g) => g.status === "PAID") && cp.some((g) => g.status === "CONFIRMED"));
  const expCats = await prisma.expense.groupBy({ by: ["category"], _count: true, _sum: { amount: true } });
  console.log("  费用:", JSON.stringify(expCats.map((g) => ({ c: g.category, n: g._count, sum: r2(num(g._sum.amount)) }))));
  const redeemed = await prisma.packageRedemption.count();
  check("套餐核销记录", redeemed > 0, `${redeemed} 次`);
  const mixedPay = await prisma.paymentRecord.groupBy({ by: ["method"], _count: true });
  console.log("  支付方式:", JSON.stringify(mixedPay.map((g) => ({ m: g.method, n: g._count }))));
  check("支付方式≥4种", mixedPay.length >= 4);
  const withCoupon = await prisma.order.count({ where: { couponId: { not: null } } });
  check("有用券订单", withCoupon > 0, `${withCoupon} 单`);
  const waived = await prisma.order.count({ where: { waiveAmount: { gt: 0 } } });
  check("有抹零订单", waived > 0, `${waived} 单`);
  const staffOrders = await prisma.order.count({ where: { staffId: { not: null } } });
  check("订单关联员工", staffOrders > 0, `${staffOrders} 单`);
  const itemKinds = await prisma.orderItem.groupBy({ by: ["kind"], _count: true });
  console.log("  订单行类型:", JSON.stringify(itemKinds.map((g) => ({ k: g.kind, n: g._count }))));
  check("含套餐购买/核销/寄养费行", itemKinds.length >= 4);

  console.log(issues === 0 ? "\n🎉 全部校验通过" : `\n⚠️ ${issues} 项校验未通过`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
