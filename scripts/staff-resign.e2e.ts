// 员工离职流程端到端验证（临时库，tsx 直跑）。
//
// 跑法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/staff-resign.e2e.ts
//
// 验证目标：
//   1) 离职日期校验：不能晚于今天、不能早于入职日期
//   2) 办理离职：落库离职日期 / 原因 / 备注，并自动停用（不再出现在员工选择中）
//   3) 离职月提成自动生成草稿结算单（金额与提成内核一致）
//   4) 重复离职被拒绝；离职预检统计未发放结算单
//   5) 撤销离职：恢复在职、清空离职信息，重新可被指派
//   6) 名册列表排序：在职 → 已停用 → 已离职

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "petera-staff-resign-"));
const dbPath = join(dir, "test.db").replace(/\\/g, "/");

// 建表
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

// 关键：让 @/lib/prisma 指向临时库
process.env.DATABASE_URL = `file:${dbPath}`;

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}
function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}
function close(actual: number, expected: number, label = ""): void {
  if (Math.abs(actual - expected) > 1e-6) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}
function ok(v: unknown, label: string): void {
  if (!v) throw new Error(`${label} 为空`);
}
const ctx = { userId: "u1", token: "t" } as never;

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { settleOrderTx } = await import("@/lib/ledger");
  const settings = await import("../electron/backend/settings");
  const pos = await import("../electron/backend/pos");

  try {
    // --- 准备数据 ---
    const category = await prisma.serviceCategory.create({
      data: { name: "洗护", sortOrder: 1 },
    });
    const svc = await prisma.service.create({
      data: {
        categoryId: category.id,
        name: "基础洗浴",
        standardPrice: 100,
        commissionType: "PERCENT",
        commissionRate: 30,
      },
    });

    const now = new Date();
    const hireDate = new Date(now.getFullYear() - 1, 0, 15);
    const chen = await prisma.staff.create({
      data: { name: "陈晓", position: "美容师", hireDate },
    });
    const lin = await prisma.staff.create({
      data: { name: "林悦", position: "洗护助理" },
    });

    // 本月一单服务：实收 80 → 提成 24
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: chen.id,
      lines: [
        {
          kind: "SERVICE",
          refId: svc.id,
          name: svc.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
          finalPriceCents: 8000,
          staffId: chen.id,
        },
      ],
      payments: [{ method: "CASH", cents: 8000 }],
    });

    const today = isoDate(now);
    const tomorrow = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const beforeHire = isoDate(new Date(hireDate.getFullYear(), hireDate.getMonth(), 1));

    // --- 1. 离职日期校验 ---
    const future = await settings.resignStaff(
      { id: chen.id, leaveDate: tomorrow, leaveReason: "主动离职" },
      ctx
    );
    check("离职日期不能晚于今天", () => {
      eq(future.ok, false, "结果");
      eq((future as { error: string }).error, "离职日期不能晚于今天", "错误文案");
    });

    const tooEarly = await settings.resignStaff(
      { id: chen.id, leaveDate: beforeHire, leaveReason: "主动离职" },
      ctx
    );
    check("离职日期不能早于入职日期", () => {
      eq(tooEarly.ok, false, "结果");
      eq((tooEarly as { error: string }).error, "离职日期不能早于入职日期", "错误文案");
    });

    const notExist = await settings.resignStaff(
      { id: "missing-staff", leaveDate: today },
      ctx
    );
    check("员工不存在时报错", () => {
      eq(notExist.ok, false, "结果");
      eq((notExist as { error: string }).error, "员工不存在", "错误文案");
    });

    // --- 2. 办理离职 ---
    const resigned = await settings.resignStaff(
      {
        id: chen.id,
        leaveDate: today,
        leaveReason: "主动离职",
        leaveNote: "客户交接给林悦",
      },
      ctx
    );
    check("办理离职成功", () => {
      eq(resigned.ok, true, "结果");
      const r = resigned as Extract<typeof resigned, { ok: true }>;
      eq(r.period, today.slice(0, 7), "离职月份");
      ok(r.periodId, "自动生成的结算单 id");
      eq(r.periodReused, false, "结算单为新建");
      close(r.periodCommission, 24, "离职月提成金额");
      eq(r.unpaidPeriods, 1, "未发放结算单数量");
      close(r.unpaidCommission, 24, "未发放提成金额");
    });

    const afterResign = await prisma.staff.findUnique({ where: { id: chen.id } });
    check("离职后落库离职日期 / 原因 / 备注并自动停用", () => {
      ok(afterResign, "员工记录");
      eq(afterResign?.active, false, "active");
      eq(afterResign?.leaveReason, "主动离职", "leaveReason");
      eq(afterResign?.leaveNote, "客户交接给林悦", "leaveNote");
      const y = afterResign?.leaveDate?.getFullYear();
      eq(y, now.getFullYear(), "leaveDate 年");
      eq(afterResign?.leaveDate?.getMonth(), now.getMonth(), "leaveDate 月");
      eq(afterResign?.leaveDate?.getDate(), now.getDate(), "leaveDate 日");
    });

    const period = await prisma.commissionPeriod.findFirst({
      where: { staffId: chen.id },
    });
    check("离职月生成草稿结算单", () => {
      eq(period?.status, "DRAFT", "状态");
      eq(period?.period, today.slice(0, 7), "结算月");
      close(Number(period?.commission ?? 0), 24, "结算单金额");
    });

    // --- 3. 离职后不再被指派 ---
    const posStaffAfterResign = await pos.listPosStaff(undefined, ctx);
    check("离职后不出现在开单 / 预约 / 寄养的员工选择中", () => {
      eq(
        posStaffAfterResign.some((s) => s.id === chen.id),
        false,
        "陈晓是否在列表"
      );
      eq(
        posStaffAfterResign.some((s) => s.id === lin.id),
        true,
        "林悦是否在列表"
      );
    });

    // --- 4. 重复离职被拒绝 ---
    const again = await settings.resignStaff({ id: chen.id, leaveDate: today }, ctx);
    check("重复办理离职被拒绝", () => {
      eq(again.ok, false, "结果");
      eq((again as { error: string }).error, "该员工已办理离职", "错误文案");
    });

    // --- 5. 离职预检 ---
    const preview = await settings.getStaffResignPreview({ id: chen.id }, ctx);
    check("离职预检统计未发放结算单", () => {
      eq(preview.unpaidPeriods, 1, "未发放张数");
      close(preview.unpaidCommission, 24, "未发放金额");
      eq(preview.activeBoardings, 0, "在住寄养");
      eq(preview.openAppointments, 0, "未完成预约");
    });

    // --- 6. 撤销离职 ---
    const reinstated = await settings.reinstateStaff({ id: chen.id }, ctx);
    check("撤销离职恢复在职", () => {
      eq(reinstated.ok, true, "结果");
    });
    const afterReinstate = await prisma.staff.findUnique({ where: { id: chen.id } });
    check("撤销后清空离职信息并恢复在职", () => {
      eq(afterReinstate?.active, true, "active");
      eq(afterReinstate?.leaveDate, null, "leaveDate");
      eq(afterReinstate?.leaveReason, null, "leaveReason");
      eq(afterReinstate?.leaveNote, null, "leaveNote");
    });

    const reinstateAgain = await settings.reinstateStaff({ id: chen.id }, ctx);
    check("未离职员工不可撤销离职", () => {
      eq(reinstateAgain.ok, false, "结果");
      eq((reinstateAgain as { error: string }).error, "该员工未办理离职", "错误文案");
    });

    const posStaffAfterReinstate = await pos.listPosStaff(undefined, ctx);
    check("恢复在职后重新出现在员工选择中", () => {
      eq(
        posStaffAfterReinstate.some((s) => s.id === chen.id),
        true,
        "陈晓是否在列表"
      );
    });

    // --- 7. 同月已有结算单时幂等复用 ---
    const commission = await import("../electron/backend/commission");
    await settleOrderTx(prisma as never, {
      memberId: null,
      staffId: lin.id,
      lines: [
        {
          kind: "SERVICE",
          refId: svc.id,
          name: svc.name,
          unitPriceCents: 10000,
          quantity: 1,
          discount: 1,
          finalPriceCents: 8000,
          staffId: lin.id,
        },
      ],
      payments: [{ method: "CASH", cents: 8000 }],
    });
    const preGenerated = await commission.generateCommissionPeriod(
      { staffId: lin.id, period: today.slice(0, 7) },
      ctx
    );
    check("同月结算单可预先生成", () => {
      eq(preGenerated.ok, true, "结果");
      ok(preGenerated.id, "结算单 id");
    });
    const linResigned = await settings.resignStaff({ id: lin.id, leaveDate: today }, ctx);
    check("离职时复用同月已有结算单（不重复生成）", () => {
      eq(linResigned.ok, true, "结果");
      const r = linResigned as Extract<typeof linResigned, { ok: true }>;
      eq(r.periodReused, true, "复用标记");
      eq(r.periodId, preGenerated.id, "复用同一张结算单");
      close(r.periodCommission, 24, "结算单金额");
    });

    // --- 8. 名册列表排序与状态 ---
    const wang = await prisma.staff.create({
      data: { name: "王芳", position: "前台" },
    });
    await prisma.staff.update({
      where: { id: chen.id },
      data: { active: false },
    });
    const list = await settings.listStaff(undefined, ctx);
    check("名册排序：在职 → 已停用 → 已离职", () => {
      eq(list.length, 3, "人数");
      eq(list[0].name, "王芳", "第一行（在职）");
      eq(list[1].name, "陈晓", "第二行（已停用）");
      eq(list[2].name, "林悦", "第三行（已离职）");
    });
    check("名册输出离职日期（本地自然日）", () => {
      eq(list[0].leaveDate, null, "在职员工的离职日期");
      eq(list[1].leaveDate, null, "停用员工的离职日期");
      eq(list[2].leaveDate, today, "离职员工的离职日期");
      eq(list[2].active, false, "离职后 active");
    });
    check("名册输出入职日期（本地自然日）", () => {
      eq(list[1].hireDate, isoDate(hireDate), "入职日期");
    });
    ok(wang.id, "王芳 id");

    // --- 9. 旧数据回填：离职信息此前只写在备注里 ---
    const legacy = await prisma.staff.create({
      data: { name: "旧档员工", active: false, note: "2026年8月离职" },
    });
    const legacyOff = await prisma.staff.create({
      data: { name: "临时停用员工", active: false, note: null },
    });
    const backfillSql = readFileSync(
      join(process.cwd(), "prisma", "migrations", "20261228140000_staff_resign_backfill", "migration.sql"),
      "utf-8"
    );
    await prisma.$executeRawUnsafe(backfillSql);
    const legacyAfter = await prisma.staff.findUnique({ where: { id: legacy.id } });
    check("旧数据回填：备注写了离职的补成正式离职记录", () => {
      ok(legacyAfter?.leaveDate, "leaveDate");
      eq(legacyAfter?.leaveReason, "其他", "leaveReason");
      const d = legacyAfter!.leaveDate!;
      eq(d.getFullYear(), 2026, "年");
      eq(d.getMonth(), 7, "月（8 月）");
      eq(d.getDate(), 31, "日（缺日按当月最后一天）");
    });
    const legacyOffAfter = await prisma.staff.findUnique({ where: { id: legacyOff.id } });
    check("普通停用记录不被回填", () => {
      eq(legacyOffAfter?.leaveDate, null, "leaveDate");
      eq(legacyOffAfter?.leaveReason, null, "leaveReason");
    });
    const legacyView = await settings.listStaff(undefined, ctx);
    check("回填后旧档员工状态为已离职且不再提供办理离职", () => {
      const row = legacyView.find((s) => s.id === legacy.id);
      ok(row, "旧档员工行");
      eq(row?.leaveDate, "2026-08-31", "名册离职日期");
    });

    console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
    if (failures.length > 0) {
      for (const f of failures) console.error(`  ✗ ${f}`);
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
    // 临时库文件可能仍被 libsql 句柄占用，清理失败不影响结论
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
