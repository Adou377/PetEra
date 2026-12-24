// 注意：本文件同时被 Next 服务端（instrumentation）与 CLI 脚本（prisma/seed.ts）引用，
// 不可 import "server-only"。
import type { PrismaClient } from "@/generated/prisma/client";

// 桌面端首次启动的引导数据与演示数据
// - seedCoreData：应用可用的最低条件（系统设置单例），幂等；不再预置任何账号（注册制）
// - seedDemoData：完整演示数据（会员/服务/商品/订单/套餐/寄养/预约），仅空库时灌入
// - ensureBootstrapData：启动时调用，按空库判断自动引导

type DB = PrismaClient;

// 1. 系统设置（单例）。注册制下不再创建默认账号，账号由安装后首次注册产生。
export async function seedCoreData(db: DB) {
  await db.storeSettings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      storeName: "宠纪宠物店",
      phone: "010-88886666",
      boardingDefaultDeposit: 200,
      boardingSmallDailyRate: 58,
      boardingMediumDailyRate: 68,
      boardingLargeDailyRate: 88,
    },
  });
}

// 2. 完整演示数据（开发库 / 演示环境）
export async function seedDemoData(db: DB) {
  console.log("🌱 开始写入示例数据…");

  // 服务分类与服务
  await db.serviceCategory.create({
    data: {
      name: "洗护",
      sortOrder: 1,
      services: {
        create: [
          {
            name: "基础洗浴（小型犬）",
            standardPrice: 80,
            durationMin: 60,
            commissionType: "PERCENT",
            // 提成比例单位为「百分数数值」：30 表示 30%（与服务编辑弹窗「% 按实收比例」一致）
            commissionRate: 30,
          },
          {
            name: "基础洗浴（中型犬）",
            standardPrice: 120,
            durationMin: 75,
            commissionType: "PERCENT",
            commissionRate: 30,
          },
        ],
      },
    },
  });
  await db.serviceCategory.create({
    data: {
      name: "美容",
      sortOrder: 2,
      services: {
        create: [
          {
            name: "造型修剪（小型犬）",
            standardPrice: 150,
            durationMin: 90,
            commissionType: "PERCENT",
            commissionRate: 30,
          },
          {
            name: "指甲修剪",
            standardPrice: 30,
            durationMin: 15,
            commissionType: "FIXED",
            // 固定提成单位为「元 / 件」（每条服务明细一次，按有效数量计）
            commissionFixed: 5,
          },
        ],
      },
    },
  });
  await db.serviceCategory.create({
    data: {
      name: "医疗",
      sortOrder: 3,
      services: {
        create: [
          {
            name: "体外驱虫",
            standardPrice: 60,
            durationMin: 20,
            commissionType: "PERCENT",
            commissionRate: 20,
          },
          {
            name: "健康体检",
            standardPrice: 200,
            durationMin: 30,
            commissionType: "PERCENT",
            commissionRate: 20,
          },
        ],
      },
    },
  });

  // 品牌主数据（商品统一使用 brandId，不再写品牌文本）
  const brandA = await db.brand.create({ data: { name: "萌宠优选" } });
  const brandB = await db.brand.create({ data: { name: "爱宠堂" } });
  const brandC = await db.brand.create({ data: { name: "汪汪队" } });

  // 商品分类与商品
  await db.productCategory.create({
    data: {
      name: "主粮",
      sortOrder: 1,
      products: {
        create: [
          {
            name: "全价猫粮",
            brandId: brandA.id,
            spec: "1.8kg",
            barcode: "6901234567890",
            costPrice: 68,
            retailPrice: 99,
            stock: 42,
            warningThreshold: 10,
          },
          {
            name: "小型犬粮",
            brandId: brandB.id,
            spec: "2kg",
            barcode: "6901234567891",
            costPrice: 55,
            retailPrice: 89,
            stock: 5,
            warningThreshold: 10,
          },
        ],
      },
    },
  });
  await db.productCategory.create({
    data: {
      name: "零食",
      sortOrder: 2,
      products: {
        create: [
          {
            name: "鸡肉冻干",
            brandId: brandA.id,
            spec: "100g",
            barcode: "6901234567892",
            costPrice: 22,
            retailPrice: 39,
            stock: 60,
            warningThreshold: 15,
          },
          {
            name: "磨牙棒",
            brandId: brandC.id,
            spec: "10根装",
            barcode: "6901234567893",
            costPrice: 12,
            retailPrice: 25,
            stock: 30,
            warningThreshold: 8,
          },
        ],
      },
    },
  });

  // 员工名册（非登录账号）：开单选人 / 预约寄养指派 / 提成统计演示
  await db.staff.createMany({
    data: [
      { name: "陈晓", phone: "13800001111", position: "美容师", hireDate: new Date(2025, 2, 1), baseSalary: 4500 },
      { name: "林悦", phone: "13800002222", position: "洗护助理", hireDate: new Date(2026, 5, 15), baseSalary: 3800 },
    ],
  });

  // 会员（含储值余额）
  const now = new Date();
  const expiresAt = new Date(now.getTime());
  expiresAt.setMonth(expiresAt.getMonth() + 12);
  // 会员A：金卡（单笔充值 ¥2000 达标，当前余额 ¥500）
  const memberGold = await db.member.create({
    data: {
      name: "张女士",
      phone: "13912345678",
      wechat: "zhang_pet",
      memberLevel: "GOLD",
      memberExpiresAt: expiresAt,
      lastRechargeAt: new Date(now.getTime() - 340 * 24 * 60 * 60 * 1000),
      accumulatedDiscount: 60,
      balance: 500,
      gender: "FEMALE",
      birthday: new Date(1990, 5, 15),
      pets: {
        create: [
          {
            name: "豆豆",
            breed: "柯基",
            gender: "MALE",
            birthday: new Date(2023, 2, 10),
            weight: 11.5,
            isNeutered: true,
            allergies: "对鸡肉过敏",
            vaccines: {
              create: [
                {
                  name: "狂犬疫苗",
                  vaccineDate: new Date(2026, 0, 15),
                  nextDueDate: new Date(2027, 0, 15),
                  vetName: "陈医生",
                },
                {
                  name: "犬四联",
                  vaccineDate: new Date(2025, 11, 2),
                  nextDueDate: new Date(2026, 11, 2),
                  vetName: "陈医生",
                },
              ],
            },
          },
          {
            name: "咪咪",
            breed: "英短",
            gender: "FEMALE",
            birthday: new Date(2024, 6, 20),
            weight: 4.2,
            isNeutered: true,
          },
        ],
      },
    },
  });

  // 储值余额流水
  await db.balanceLog.createMany({
    data: [
      {
        memberId: memberGold.id,
        type: "RECHARGE",
        amount: 200000,
        giftAmount: 0,
        balanceAfter: 200000,
        remark: "储值 2000 元（金卡）",
        createdAt: new Date(now.getTime() - 340 * 24 * 60 * 60 * 1000),
      },
      {
        memberId: memberGold.id,
        type: "CONSUME",
        amount: -150000,
        giftAmount: 0,
        balanceAfter: 50000,
        remark: "洗护消费 1500 元",
        createdAt: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000),
      },
    ],
  });
  // 会员B：未达标银卡门槛（曾充值 ¥450，余额已用完）
  const memberSilver = await db.member.create({
    data: {
      name: "李先生",
      phone: "13987654321",
      wechat: "li_pet",
      memberLevel: "NORMAL",
      memberExpiresAt: null,
      lastRechargeAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
      balance: 0,
      gender: "MALE",
      pets: {
        create: [
          {
            name: "旺财",
            breed: "泰迪",
            gender: "MALE",
            birthday: new Date(2024, 8, 5),
            weight: 6.8,
            isNeutered: false,
          },
        ],
      },
    },
  });
  await db.balanceLog.createMany({
    data: [
      {
        memberId: memberSilver.id,
        type: "RECHARGE",
        amount: 45000,
        giftAmount: 0,
        balanceAfter: 45000,
        remark: "储值 450 元",
        createdAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
      },
      {
        memberId: memberSilver.id,
        type: "CONSUME",
        amount: -45000,
        giftAmount: 0,
        balanceAfter: 0,
        remark: "洗护 + 商品消费 450 元",
        createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      },
    ],
  });

  // 已支付订单 + 混合支付（注册制下无预置员工，staffId 留空可空兼容）
  const order = await db.order.create({
    data: {
      orderNo: "ORD20260808001",
      memberId: memberGold.id,
      status: "PAID",
      totalAmount: 300,
      discountAmount: 30,
      actualAmount: 270,
      balanceAmount: 100,
      items: {
        create: [
          {
            kind: "SERVICE",
            quantity: 1,
            unitPrice: 120,
            subtotal: 108,
          },
          {
            kind: "SERVICE",
            quantity: 1,
            unitPrice: 150,
            subtotal: 135,
          },
          {
            kind: "PRODUCT",
            quantity: 1,
            unitPrice: 39,
            subtotal: 27,
          },
        ],
      },
      paymentRecords: {
        create: [
          { method: "WECHAT", amount: 170, status: "SUCCESS" },
          { method: "BALANCE", amount: 100, status: "SUCCESS" },
        ],
      },
    },
  });

  // 笼位 + 寄养（挂牌日价与规格预设价一致；在住单保留历史快照 80，用于验证快照不受挂牌价影响）
  const cageA = await db.cage.create({
    data: { code: "A-01", size: "SMALL", status: "OCCUPIED", dailyRate: 58 },
  });
  await db.cage.create({
    data: { code: "A-02", size: "SMALL", status: "FREE", dailyRate: 58 },
  });
  await db.cage.create({
    data: { code: "B-01", size: "MEDIUM", status: "FREE", dailyRate: 68 },
  });
  await db.cage.create({
    data: { code: "B-02", size: "MEDIUM", status: "FREE", dailyRate: 68 },
  });
  await db.cage.create({
    data: { code: "C-01", size: "LARGE", status: "FREE", dailyRate: 88 },
  });

  const goldPet = await db.pet.findFirst({
    where: { memberId: memberGold.id },
  });
  if (goldPet) {
    await db.boarding.create({
      data: {
        boardingNo: "BD20260808001",
        memberId: memberGold.id,
        petId: goldPet.id,
        cageId: cageA.id,
        checkInAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
        expectedCheckOutAt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
        dailyRate: 80,
        deposit: 200,
        status: "CHECKED_IN",
        feedingNotes: "每日两餐，早晚各一次，需加水",
        emergencyContact: "张先生 13912345678",
      },
    });
  }

  // 预约
  await db.appointment.create({
    data: {
      memberId: memberGold.id,
      startAt: new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000),
      endAt: new Date(
        now.getTime() + 1 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000
      ),
      kind: "SERVICE",
      status: "PENDING",
      note: "预约洗浴",
    },
  });

  // 套餐类型（次卡 / 组合）与已售套餐
  const bathService = await db.service.findFirst({
    where: { name: "基础洗浴（小型犬）" },
  });
  const dewormService = await db.service.findFirst({
    where: { name: "体外驱虫" },
  });
  const freezeDried = await db.product.findFirst({
    where: { name: "鸡肉冻干" },
  });

  if (bathService && dewormService && freezeDried) {
    // 次卡：洗澡 10 次卡
    await db.packageType.create({
      data: {
        kind: "COUNT",
        name: "洗澡 10 次卡",
        price: 680,
        validMonths: 6,
        items: {
          create: [
            {
              kind: "SERVICE",
              serviceId: bathService.id,
              quantity: 10,
            },
          ],
        },
      },
    });
    // 组合套餐：新宠到家礼包
    const comboCard = await db.packageType.create({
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
    const countCard = await db.packageType.findFirst({
      where: { name: "洗澡 10 次卡" },
    });

    // 张女士已购两份套餐（用于收银台核销演示）
    if (countCard) {
      await db.package.create({
        data: {
          packageTypeId: countCard.id,
          memberId: memberGold.id,
          purchasedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
          expiresAt: new Date(now.getTime() + 160 * 24 * 60 * 60 * 1000),
          status: "ACTIVE",
        },
      });
    }
    await db.package.create({
      data: {
        packageTypeId: comboCard.id,
        memberId: memberGold.id,
        purchasedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        expiresAt: new Date(now.getTime() + 350 * 24 * 60 * 60 * 1000),
        status: "ACTIVE",
      },
    });
  }

  console.log("✅ 示例数据写入完成");
  console.log("   🐾 会员：张女士（金卡 2300）、李先生（450）");
  console.log(`   🧾 订单：${order.orderNo}（混合支付）`);
  console.log("   📦 套餐：洗澡 10 次卡 + 新宠到家礼包（张女士已购）");
}

// 启动引导：仅在系统设置缺失（空库）时执行
export async function ensureBootstrapData(
  db: DB,
  options: { demo?: boolean } = {}
): Promise<{ bootstrapped: boolean; demo: boolean }> {
  const settings = await db.storeSettings.findUnique({ where: { id: 1 } });
  if (settings) {
    return { bootstrapped: false, demo: false };
  }

  await seedCoreData(db);
  let demo = false;
  if (options.demo) {
    await seedDemoData(db);
    demo = true;
  }
  return { bootstrapped: true, demo };
}
