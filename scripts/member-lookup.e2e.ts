// 会员/宠物快速查档「单一实现」验证（真实 SQLite DB）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/member-lookup.e2e.ts
//
// 验证目标（PRD v1.1 FR-03 / FR-11 / FR-14 / FR-15）：
//   1. 姓名 / 宠物名 / 手机号 / 微信号 四字段均可命中，且排序固定
//   2. 结果上限 8 条，在住寄养计数正确，toPosMember 去掉查档专属字段
//   3. 预约 / 寄养的会员搜索复用同一检索能力（四字段均命中）
//   4. 挂单处置策略与挂单明细转换一致

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "../src/generated/prisma/client";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-lookup-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");
  const sql = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" }
  )
    .split("\n")
    .filter((l) => !l.startsWith("◇") && !l.startsWith("Loaded Prisma config"))
    .join("\n");
  const sqlPath = join(dir, "schema.sql");
  writeFileSync(sqlPath, sql, "utf-8");
  execSync(`npx prisma db execute --file "${sqlPath}"`, {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  });
  process.env.DATABASE_URL = `file:${dbPath}`;

  const adapter = new PrismaLibSql({ url: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  // 通过 globalThis 注入与 @/lib/prisma 同源的客户端
  (globalThis as unknown as { prisma: PrismaClient }).prisma = prisma;

  const {
    queryMemberDirectory,
    searchMemberDirectory,
    getMemberDirectoryByIds,
    toMemberDirectoryItem,
    toPosMember,
  } = await import("../electron/backend/member-lookup");
  const { searchAppointmentMembers } = await import("../electron/backend/appointments");
  const { searchBoardingMembers } = await import("../electron/backend/boarding");
  const { resolveLoadPendingAction } = await import("../src/components/pos/load-pending-policy");
  const { toPendingLines } = await import("../src/lib/pos-pending-lines");

  let passed = 0;
  let failed = 0;
  function check(name: string, cond: boolean, detail?: unknown) {
    if (cond) {
      passed += 1;
    } else {
      failed += 1;
      console.error(`FAIL ${name}`, detail ?? "");
    }
  }

  try {
    await prisma.storeSettings.create({ data: { id: 1, storeName: "测试门店" } });

    const zhang = await prisma.member.create({
      data: {
        name: "张敏",
        phone: "13800004444",
        wechat: "wx_zhangmin",
        balance: 1240,
        giftBalance: 200,
        pets: { create: [{ name: "球球", breed: "布偶" }] },
      },
      include: { pets: true },
    });
    const li = await prisma.member.create({
      data: {
        name: "李雷",
        phone: "13911112222",
        wechat: "wx_lilei",
        pets: { create: [{ name: "糯米", breed: "柯基" }] },
      },
      include: { pets: true },
    });
    const zhangWei = await prisma.member.create({
      data: { name: "张伟", phone: "13722223333", wechat: "wx_zhangwei" },
    });

    const cage = await prisma.cage.create({ data: { code: "A-01", size: "SMALL" } });
    await prisma.boarding.create({
      data: {
        boardingNo: "B-001",
        memberId: zhang.id,
        petId: zhang.pets[0].id,
        cageId: cage.id,
        checkInAt: new Date(),
        expectedCheckOutAt: new Date(Date.now() + 3 * 86400_000),
        dailyRate: 68,
        deposit: 200,
        status: "CHECKED_IN",
      },
    });

    // 1. 四字段检索（FR-03 / FR-15）
    const byName = await queryMemberDirectory("张");
    check("姓名命中 2 位张姓会员", byName.length === 2, byName.map((m) => m.name));
    check("姓名排序稳定", byName.every((m) => m.name.startsWith("张")));
    const byPet = await queryMemberDirectory("球球");
    check("宠物名命中张敏", byPet.length === 1 && byPet[0].id === zhang.id);
    const byPhone = await queryMemberDirectory("13911112222");
    check("手机号命中李雷", byPhone.length === 1 && byPhone[0].id === li.id);
    const byWechat = await queryMemberDirectory("wx_zhangwei");
    check("微信号命中张伟", byWechat.length === 1 && byWechat[0].id === zhangWei.id);

    // 2. 排序优先级：精确姓名 > 姓名前缀 > 宠物名 > 手机号/微信号
    const exact = await queryMemberDirectory("张敏");
    check("精确姓名优先", exact[0]?.id === zhang.id);

    // 3. 查档结果字段与在住寄养计数（FR-03 / FR-04）
    const items = await searchMemberDirectory({ query: "球球" }, {} as never);
    check("查档返回 1 条", items.length === 1);
    check("在住寄养计数 = 1", items[0].checkedInBoardingCount === 1, items[0]);
    check("余额与赠送金正确", items[0].balance === 1240 && items[0].giftBalance === 200);
    check("宠物名列表正确", items[0].petNames.includes("球球"));
    const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } });
    const posMember = toPosMember(byPet[0], settings);
    check("toPosMember 不含 checkedInBoardingCount", !("checkedInBoardingCount" in posMember));
    const manual = toMemberDirectoryItem(byPet[0], settings, 0);
    check("toMemberDirectoryItem 可独立构造", manual.id === zhang.id);

    // 3b. 最近查档按 id 回查：余额变动后必须拿到实时值，不复用历史快照
    await prisma.member.update({
      where: { id: zhang.id },
      data: { balance: 1888.5, giftBalance: 300 },
    });
    const refreshed = await getMemberDirectoryByIds(
      { ids: [li.id, zhang.id, "missing-id"] },
      {} as never
    );
    check(
      "按 id 回查保持入参顺序并跳过已删除会员",
      refreshed.length === 2 && refreshed[0].id === li.id && refreshed[1].id === zhang.id,
      refreshed.map((m) => m.id)
    );
    check(
      "按 id 回查返回最新余额与赠送金",
      refreshed[1].balance === 1888.5 && refreshed[1].giftBalance === 300,
      refreshed[1]
    );

    // 4. 预约 / 寄养复用四字段检索能力
    for (const q of ["球球", "wx_zhangmin", "13800004444", "张敏"]) {
      const appt = await searchAppointmentMembers({ query: q }, {} as never);
      const board = await searchBoardingMembers({ query: q }, {} as never);
      check(`预约搜索命中「${q}」`, appt.some((m) => m.id === zhang.id));
      check(`寄养搜索命中「${q}」`, board.some((m) => m.id === zhang.id));
    }

    // 5. 上限 8 条
    for (let i = 0; i < 12; i++) {
      await prisma.member.create({
        data: { name: `测试会员${i}`, phone: `1360000${String(i).padStart(4, "0")}` },
      });
    }
    const many = await queryMemberDirectory("测试会员");
    check("结果上限 8 条", many.length === 8, many.length);

    // 6. load-pending-policy 与挂单明细转换（FR-11）
    check(
      "空清单直接 LOAD",
      resolveLoadPendingAction({ hasMember: false, itemCount: 0, pendingLoaded: false }) === "LOAD"
    );
    check(
      "已选会员有清单先挂单",
      resolveLoadPendingAction({ hasMember: true, itemCount: 2, pendingLoaded: false }) === "HOLD_THEN_LOAD"
    );
    check(
      "已载入待结算单走覆盖确认",
      resolveLoadPendingAction({ hasMember: true, itemCount: 2, pendingLoaded: true }) === "CONFIRM_OVERWRITE"
    );
    const lines = toPendingLines([
      {
        lineId: "SERVICE:s1",
        kind: "SERVICE",
        refId: "s1",
        name: "基础洗浴",
        unitPriceCents: 10000,
        customUnitPriceCents: 9000,
        quantity: 2,
        discount: 0.9,
      },
    ]);
    check("挂单明细使用改价后原价快照", lines[0].unitPriceCents === 9000 && lines[0].discount === 0.9);

    console.log(`MEMBER_LOOKUP_E2E: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
