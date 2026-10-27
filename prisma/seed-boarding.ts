import { prisma } from "../scripts/db-client";
// 增量 seed：为现有开发库补充寄养演示数据（幂等，不重置数据库）
// - 补充笼位（大/中/小分组更完整）
// - 补一条在住寄养记录
// - 补一条已签到寄养预约（供入住登记"关联预约"一键带出）



async function main() {
  const memberGold = await prisma.member.findFirst({
    where: { phone: "13912345678" },
    include: { pets: true },
  });
  const boss = await prisma.user.findFirst({ where: { role: "BOSS" } });
  if (!memberGold || !boss || memberGold.pets.length < 2) {
    throw new Error("前置数据缺失（需要张女士 + 至少两只宠物）");
  }

  // 1. 补充笼位（幂等 upsert by code）
  const extraCages = [
    { code: "A-03", size: "SMALL" as const },
    { code: "B-03", size: "MEDIUM" as const },
    { code: "C-02", size: "LARGE" as const },
  ];
  for (const c of extraCages) {
    const exists = await prisma.cage.findUnique({ where: { code: c.code } });
    if (!exists) {
      await prisma.cage.create({ data: c });
      console.log(`✅ 笼位 ${c.code}（${c.size}）已创建`);
    } else {
      console.log(`ℹ️ 笼位 ${c.code} 已存在`);
    }
  }

  // 2. 补一条在住记录（当前只有 A-01 一条时）
  const checkedIn = await prisma.boarding.count({ where: { status: "CHECKED_IN" } });
  if (checkedIn < 2) {
    const freeCage = await prisma.cage.findFirst({
      where: { status: "FREE", size: { in: ["SMALL", "MEDIUM"] } },
      orderBy: { code: "asc" },
    });
    if (freeCage) {
      const cat = memberGold.pets.find((p) => p.breed?.includes("英短")) ?? memberGold.pets[1];
      const now = new Date();
      const checkIn = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
      checkIn.setHours(10, 0, 0, 0);
      const expectedOut = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);
      expectedOut.setHours(18, 0, 0, 0);
      const exists = await prisma.boarding.findFirst({
        where: { status: "CHECKED_IN", petId: cat.id, cageId: freeCage.id },
      });
      if (!exists) {
        await prisma.boarding.create({
          data: {
            boardingNo: `BD${Date.now()}`,
            memberId: memberGold.id,
            petId: cat.id,
            cageId: freeCage.id,
            staffId: boss.id,
            checkInAt: checkIn,
            expectedCheckOutAt: expectedOut,
            dailyRate: 60,
            deposit: 200,
            status: "CHECKED_IN",
            feedingNotes: "每日两餐猫粮，及时清理猫砂",
            emergencyContact: "张女士 13912345678",
          },
        });
        await prisma.cage.update({ where: { id: freeCage.id }, data: { status: "OCCUPIED" } });
        console.log(`✅ 在住记录已补充：${cat.name} → ${freeCage.code}`);
      } else {
        console.log("ℹ️ 在住记录已存在");
      }
    }
  } else {
    console.log("ℹ️ 在住记录数量足够，跳过");
  }

  // 3. 补一条已签到寄养预约（供入住登记"关联预约"演示）
  const checkedInAppts = await prisma.appointment.count({
    where: { kind: "BOARDING", status: "CHECKED_IN" },
  });
  if (checkedInAppts === 0) {
    const freeCage = await prisma.cage.findFirst({ where: { status: "FREE" }, orderBy: { code: "asc" } });
    if (freeCage) {
      const dog = memberGold.pets[0];
      const now = new Date();
      const start = new Date(now);
      start.setHours(15, 0, 0, 0);
      await prisma.appointment.create({
        data: {
          memberId: memberGold.id,
          petId: dog.id,
          staffId: boss.id,
          kind: "BOARDING",
          cageId: freeCage.id,
          startAt: start,
          endAt: new Date(start.getTime() + 24 * 60 * 60 * 1000),
          status: "CHECKED_IN",
          note: "外出 2 天寄养",
        },
      });
      console.log(`✅ 已签到寄养预约已补充（${freeCage.code}）`);
    }
  } else {
    console.log("ℹ️ 已签到寄养预约已存在，跳过");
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
