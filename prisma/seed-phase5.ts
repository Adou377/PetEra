import { prisma } from "../scripts/db-client";
// 第五阶段增量 seed：为经营看板补充历史数据（幂等，不重置数据库）
// - 近 30 天分布的历史 PAID 订单（服务/商品/寄养）
// - 覆盖各等级的新会员
// - 积分兑换记录
// - 寄养离店结算记录（含订单）



const PREFIX = "SEED5";

async function main() {
  const boss = await prisma.user.findFirst({ where: { role: "BOSS" } });
  if (!boss) throw new Error("缺少老板账号，请先运行主 seed");

  const services = await prisma.service.findMany({ select: { id: true, name: true } });
  const products = await prisma.product.findMany({ select: { id: true, name: true, stock: true } });
  const memberGold = await prisma.member.findFirst({ where: { phone: "13912345678" } });
  if (!memberGold) throw new Error("缺少张女士，请先运行主 seed");

  // 1. 覆盖各等级的新会员（幂等 by phone）
  const newMembers = [
    { name: "陈女士", phone: "13700000001", growthValue: 5200, balance: 300, prefix: "SEED5DM" },
    { name: "刘先生", phone: "13700000002", growthValue: 2300, balance: 100, prefix: "SEED5GD" },
    { name: "赵小姐", phone: "13700000003", growthValue: 600, balance: 0, prefix: "SEED5SV" },
    { name: "王阿姨", phone: "13700000004", growthValue: 80, balance: 0, prefix: "SEED5NM" },
  ];
  const memberIds: string[] = [];
  for (const m of newMembers) {
    const existing = await prisma.member.findUnique({ where: { phone: m.phone } });
    if (existing) {
      memberIds.push(existing.id);
      continue;
    }
    const created = await prisma.member.create({
      data: {
        name: m.name,
        phone: m.phone,
        growthValue: m.growthValue,
        balance: m.balance,
        pets: {
          create: [{ name: `${m.name.slice(0, 1)}宝`, breed: "家猫", gender: "UNKNOWN" }],
        },
      },
    });
    // 补成长值日志（储值路径），让储值 Top 榜有数据
    await prisma.growthLog.create({
      data: {
        memberId: created.id,
        type: "EARN",
        amount: m.growthValue,
        balanceAfter: m.growthValue,
        source: "STORAGE",
        sourceId: `${m.prefix}ST001`,
        remark: "储值成长",
      },
    });
    memberIds.push(created.id);
    console.log(`✅ 会员 ${m.name}（${m.growthValue}）已创建`);
  }

  // 2. 近 30 天历史订单（幂等：SEED5 前缀单号）
  const dayOffset = (d: number, h: number) => {
    const x = new Date();
    x.setDate(x.getDate() - d);
    x.setHours(h, 0, 0, 0);
    return x;
  };
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;

  // 今天一笔，供"今日营收"有值
  const todayOrders = [
    { member: memberGold, days: 0, lines: [0, 3] },
  ];
  // 历史分布：服务为主，穿插商品与寄养
  const historyPlan: { memberId: string; daysAgo: number; hour: number; kinds: ("SERVICE" | "PRODUCT" | "BOARDING_FEE")[] }[] = [];
  for (let d = 1; d <= 28; d++) {
    // 每天 0-2 单
    const count = (d % 3 === 0) ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const kinds: ("SERVICE" | "PRODUCT" | "BOARDING_FEE")[] = [];
      if (d % 4 === 0) kinds.push("BOARDING_FEE");
      else if (d % 3 === 0) kinds.push("PRODUCT");
      else kinds.push("SERVICE");
      if (d % 5 === 0) kinds.push("PRODUCT");
      historyPlan.push({
        memberId: memberIds[(d + k) % memberIds.length] ?? memberGold.id,
        daysAgo: d,
        hour: 10 + (k * 4) % 8,
        kinds,
      });
    }
  }

  let createdOrders = 0;
  const ensureOrder = async (orderNo: string) => {
    return await prisma.order.findUnique({ where: { orderNo } });
  };

  for (let i = 0; i < todayOrders.length; i++) {
    const t = todayOrders[i];
    const orderNo = `${PREFIX}${ymd}${i}`;
    if (await ensureOrder(orderNo)) continue;
    const svc = services[i % services.length];
    if (!svc) continue;
    await prisma.order.create({
      data: {
        orderNo,
        memberId: t.member.id,
        staffId: boss.id,
        status: "PAID",
        totalAmount: 80,
        discountAmount: 0,
        actualAmount: 80,
        balanceAmount: 0,
        createdAt: dayOffset(t.days, 10 + i),
        items: {
          create: [
            { kind: "SERVICE", serviceId: svc.id, quantity: 1, unitPrice: 80, subtotal: 80 },
          ],
        },
        paymentRecords: {
          create: [{ method: "WECHAT", amount: 80, status: "SUCCESS" }],
        },
      },
    });
    createdOrders++;
  }

  for (let i = 0; i < historyPlan.length; i++) {
    const plan = historyPlan[i];
    const orderNo = `${PREFIX}${ymd}${String(i).padStart(3, "0")}`;
    if (await ensureOrder(orderNo)) continue;

    const items = [];
    const kinds = plan.kinds;
    let total = 0;
    for (let j = 0; j < kinds.length; j++) {
      const kind = kinds[j];
      if (kind === "SERVICE") {
        const s = services[(i + j) % services.length];
        if (!s) continue;
        items.push({ kind, serviceId: s.id, name: s.name, unit: 80 });
        total += 80;
      } else if (kind === "PRODUCT") {
        const p = products[(i + j) % products.length];
        if (!p) continue;
        const unit = 39;
        items.push({ kind, productId: p.id, name: p.name, unit });
        total += unit;
      } else {
        // BOARDING_FEE
        items.push({ kind, name: "寄养费用", unit: 300 });
        total += 300;
      }
    }
    if (items.length === 0) continue;

    // 商品出库同步（保持库存流水一致）
    for (const it of items) {
      if (it.kind !== "PRODUCT" || !it.productId) continue;
      const p = products.find((x) => x.id === it.productId);
      if (p && p.stock > 0) {
        await prisma.product.update({ where: { id: p.id }, data: { stock: p.stock - 1 } });
      }
    }

    await prisma.order.create({
      data: {
        orderNo,
        memberId: plan.memberId,
        staffId: boss.id,
        status: "PAID",
        totalAmount: total,
        discountAmount: 0,
        actualAmount: total,
        balanceAmount: 0,
        createdAt: dayOffset(plan.daysAgo, plan.hour),
        items: {
          create: items.map((it) => ({
            kind: it.kind,
            serviceId: it.kind === "SERVICE" ? it.serviceId : undefined,
            productId: it.kind === "PRODUCT" ? it.productId : undefined,
            quantity: 1,
            unitPrice: it.unit,
            subtotal: it.unit,
          })),
        },
        paymentRecords: {
          create: [{ method: "WECHAT", amount: total, status: "SUCCESS" }],
        },
      },
    });
    createdOrders++;
  }
  console.log(`✅ 历史订单创建 ${createdOrders} 笔（近 30 天）`);

  // 3. 积分兑换记录（幂等 by redemptionNo）
  const redeemable = await prisma.product.findFirst({
    where: { allowPointsRedeem: true, pointsCost: { not: null } },
  });
  if (redeemable && memberGold) {
    const rn = `${PREFIX}PR001`;
    const exists = await prisma.pointsRedemption.findUnique({ where: { redemptionNo: rn } });
    if (!exists) {
      const stockBefore = redeemable.stock;
      await prisma.pointsRedemption.create({
        data: {
          redemptionNo: rn,
          memberId: memberGold.id,
          productId: redeemable.id,
          quantity: 1,
          pointsCost: redeemable.pointsCost ?? 0,
          totalPoints: redeemable.pointsCost ?? 0,
          status: "COMPLETED",
          createdAt: dayOffset(2, 14),
        },
      });
      await prisma.product.update({
        where: { id: redeemable.id },
        data: { stock: Math.max(0, stockBefore - 1) },
      });
      await prisma.stockLog.create({
        data: {
          productId: redeemable.id,
          type: "REDEMPTION_OUT",
          quantity: -1,
          balanceAfter: Math.max(0, stockBefore - 1),
          remark: "积分兑换出库（seed）",
        },
      });
      console.log(`✅ 积分兑换记录已创建`);
    }
  }

  // 4. 寄养离店结算（幂等 by boardingNo）
  const bn = `${PREFIX}BD001`;
  const existing = await prisma.boarding.findUnique({ where: { boardingNo: bn } });
  if (!existing && memberGold) {
    const pet = await prisma.pet.findFirst({ where: { memberId: memberGold.id } });
    const cage = await prisma.cage.findFirst({ where: { status: "FREE" } });
    if (pet && cage) {
      // 先离店结算一笔：入住 5 天前、离店 1 天前，费用 5 天 × 80 = 400，押金 200 抵充 + 微信补 200
      const order = await prisma.order.create({
        data: {
          orderNo: `${PREFIX}BDORD001`,
          memberId: memberGold.id,
          staffId: boss.id,
          status: "PAID",
          totalAmount: 400,
          discountAmount: 0,
          actualAmount: 400,
          balanceAmount: 0,
          createdAt: dayOffset(1, 17),
          items: {
            create: [{ kind: "BOARDING_FEE", quantity: 1, unitPrice: 400, subtotal: 400 }],
          },
          paymentRecords: {
            create: [
              { method: "DEPOSIT", amount: 200, status: "SUCCESS" },
              { method: "WECHAT", amount: 200, status: "SUCCESS" },
            ],
          },
        },
      });
      await prisma.boarding.create({
        data: {
          boardingNo: bn,
          memberId: memberGold.id,
          petId: pet.id,
          cageId: cage.id,
          staffId: boss.id,
          checkInAt: dayOffset(6, 9),
          expectedCheckOutAt: dayOffset(1, 18),
          actualCheckOutAt: dayOffset(1, 17),
          dailyRate: 80,
          deposit: 200,
          totalFee: 400,
          discountAmount: 0,
          extraFee: 0,
          status: "CHECKED_OUT",
          orderId: order.id,
          createdAt: dayOffset(6, 9),
        },
      });
      console.log(`✅ 寄养离店结算记录已创建`);
    }
  }

  console.log("🎉 第五阶段 seed 完成");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
