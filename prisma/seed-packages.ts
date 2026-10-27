import { prisma } from "../scripts/db-client";
// 增量 seed：为现有开发库补充套餐类型与已售套餐（不重置数据库）



async function main() {
  const now = new Date();

  const bathService = await prisma.service.findFirst({
    where: { name: "基础洗浴（小型犬）" },
  });
  const dewormService = await prisma.service.findFirst({
    where: { name: "体外驱虫" },
  });
  const freezeDried = await prisma.product.findFirst({
    where: { name: "鸡肉冻干" },
  });
  const memberGold = await prisma.member.findFirst({
    where: { phone: "13912345678" },
  });

  if (!bathService || !dewormService || !freezeDried || !memberGold) {
    throw new Error("前置数据缺失，请先运行完整 seed");
  }

  // 幂等：已存在则跳过
  const existing = await prisma.packageType.count();
  if (existing === 0) {
    const countCard = await prisma.packageType.create({
      data: {
        kind: "COUNT",
        name: "洗澡 10 次卡",
        price: 680,
        validMonths: 6,
        items: {
          create: [{ kind: "SERVICE", serviceId: bathService.id, quantity: 10 }],
        },
      },
    });
    const comboCard = await prisma.packageType.create({
      data: {
        kind: "COMBO",
        name: "新宠到家礼包",
        price: 158,
        validMonths: 12,
        items: {
          create: [
            { kind: "SERVICE", serviceId: bathService.id, quantity: 1 },
            { kind: "SERVICE", serviceId: dewormService.id, quantity: 1 },
            { kind: "PRODUCT", productId: freezeDried.id, quantity: 2 },
          ],
        },
      },
    });

    await prisma.package.create({
      data: {
        packageTypeId: countCard.id,
        memberId: memberGold.id,
        purchasedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
        expiresAt: new Date(now.getTime() + 160 * 24 * 60 * 60 * 1000),
        status: "ACTIVE",
      },
    });
    await prisma.package.create({
      data: {
        packageTypeId: comboCard.id,
        memberId: memberGold.id,
        purchasedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        expiresAt: new Date(now.getTime() + 350 * 24 * 60 * 60 * 1000),
        status: "ACTIVE",
      },
    });
    console.log("✅ 套餐类型 + 已售套餐已补充");
  } else {
    console.log("ℹ️ 套餐数据已存在，跳过");
  }

  await prisma.$disconnect();
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
