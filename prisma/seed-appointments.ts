import { prisma } from "../scripts/db-client";
// 增量 seed：为现有开发库补充预约演示数据（关联服务/笼位，不重置数据库，幂等）



async function main() {
  const memberGold = await prisma.member.findFirst({
    where: { phone: "13912345678" },
    include: { pets: { take: 1 } },
  });
  const boss = await prisma.user.findFirst({ where: { role: "BOSS" } });
  const bath = await prisma.service.findFirst({
    where: { name: "基础洗浴（小型犬）" },
  });
  const cage = await prisma.cage.findFirst({
    where: { status: "FREE", size: "SMALL" },
  });

  if (!memberGold || !boss || !bath || !cage) {
    throw new Error("前置数据缺失");
  }

  // 1. 已有的服务预约（主 seed 创建、无服务关联）补上服务 + 员工 + 宠物，并重排到今天上午，保证看板当日可见
  const orphan = await prisma.appointment.findFirst({
    where: { kind: "SERVICE", serviceId: null },
  });
  if (orphan) {
    const today = new Date();
    today.setHours(10, 0, 0, 0);
    await prisma.appointment.update({
      where: { id: orphan.id },
      data: {
        serviceId: bath.id,
        staffId: boss.id,
        petId: memberGold.pets[0]?.id,
        startAt: today,
        endAt: new Date(today.getTime() + 60 * 60 * 1000),
        note: orphan.note ?? "柯基豆豆定期洗浴",
      },
    });
    console.log(`✅ 服务预约已关联服务并重排到今天：${orphan.id}`);
  }

  // 2. 幂等补一条寄养预约（如无）——设在今天稍晚，保证看板当日可见
  const boardExists = await prisma.appointment.count({ where: { kind: "BOARDING" } });
  if (boardExists === 0) {
    const today = new Date();
    today.setHours(14, 0, 0, 0);
    await prisma.appointment.create({
      data: {
        memberId: memberGold.id,
        petId: memberGold.pets[0]?.id,
        staffId: boss.id,
        kind: "BOARDING",
        cageId: cage.id,
        startAt: today,
        endAt: new Date(today.getTime() + 24 * 60 * 60 * 1000),
        status: "CONFIRMED",
        note: "外出 3 天寄养",
      },
    });
    console.log("✅ 寄养预约已补充（今日）");
  } else {
    console.log("ℹ️ 寄养预约已存在，跳过");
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
