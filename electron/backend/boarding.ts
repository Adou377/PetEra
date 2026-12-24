// 寄养业务 handler（迁移自 src/app/(app)/boarding/actions.ts 服务端函数体）
// requireAuth() 由 dispatcher 鉴权替代：checkIn/checkOut 的 staffId 改用 ctx.userId。
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  checkInBoarding as runCheckInBoarding,
  previewBoardingFee as runPreviewBoardingFee,
  registerBoardingCheckOut as runRegisterBoardingCheckOut,
} from "@/lib/boarding";
import type { Ctx } from "../src/ipc";
import type {
  CageView,
  BoardingListInput,
  BoardingListResult,
  BoardingSummary,
  CreateCageInput,
  UpdateCageInput,
  CageActionResult,
  CheckInFormData,
  BoardingMember,
  CheckInBoardingInput,
  CheckInBoardingResult,
  CheckOutDataResult,
  PreviewBoardingFeeInput,
  PreviewBoardingFeeResult,
  RegisterBoardingCheckOutInput,
  RegisterBoardingCheckOutResult,
  WeeklyBoardingEntry,
  WeeklyRangeInput,
} from "@/lib/contract/boarding";

// ============ 页面汇总数据（笼位 + 入住概览） ============

export async function getBoardingSummary(_args: unknown, _ctx: Ctx): Promise<BoardingSummary> {
  const [cages, checkedIn] = await Promise.all([
    prisma.cage.findMany({ select: { status: true } }),
    prisma.boarding.count({ where: { status: "CHECKED_IN" } }),
  ]);
  const occupied = cages.filter((c) => c.status === "OCCUPIED").length;
  const free = cages.filter((c) => c.status === "FREE").length;
  return {
    totalCages: cages.length,
    freeCages: free,
    occupiedCages: occupied,
    currentCheckedIn: checkedIn,
    occupancyRate: cages.length ? Math.round((occupied / cages.length) * 100) : 0,
  };
}

export async function listCages(_args: unknown, _ctx: Ctx): Promise<CageView[]> {
  const cages = await prisma.cage.findMany({
    orderBy: [{ size: "asc" }, { code: "asc" }],
    include: {
      boardings: {
        where: { status: "CHECKED_IN" },
        include: {
          member: { select: { name: true } },
          pet: { select: { name: true } },
        },
      },
    },
  });
  return cages.map((c) => ({
    id: c.id,
    code: c.code,
    size: c.size,
    status: c.status,
    dailyRateCents: Math.round(Number(c.dailyRate) * 100),
    occupant:
      c.boardings[0]
        ? {
            memberName: c.boardings[0].member.name,
            petName: c.boardings[0].pet.name,
            boardingId: c.boardings[0].id,
            expectedCheckOutAt: c.boardings[0].expectedCheckOutAt.toISOString(),
            dailyRateCents: Math.round(Number(c.boardings[0].dailyRate) * 100),
          }
        : null,
  }));
}

// ============ 笼位管理 ============

const cageRateSchema = z.number().int("日价需为整数分").min(1, "每日价格需大于 0").max(10000000);

export async function createCage(
  args: CreateCageInput,
  _ctx: Ctx
): Promise<CageActionResult> {
  const code = args.code?.trim().toUpperCase() ?? "";
  if (!code) return { ok: false, error: "请输入笼位编号" };
  const rate = cageRateSchema.safeParse(args.dailyRateCents);
  if (!rate.success) return { ok: false, error: rate.error.issues[0]?.message ?? "请输入正确的每日价格" };
  try {
    await prisma.cage.create({
      data: { code, size: args.size, dailyRate: rate.data / 100 },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "笼位编号已存在或创建失败" };
  }
}

export async function updateCage(
  args: UpdateCageInput,
  _ctx: Ctx
): Promise<CageActionResult> {
  if (!args?.cageId) return { ok: false, error: "缺少笼位 ID" };
  const data: Prisma.CageUpdateInput = {};
  if (args.code !== undefined) {
    const code = args.code.trim().toUpperCase();
    if (!code) return { ok: false, error: "请输入笼位编号" };
    data.code = code;
  }
  if (args.size !== undefined) data.size = args.size;
  if (args.dailyRateCents !== undefined) {
    const rate = cageRateSchema.safeParse(args.dailyRateCents);
    if (!rate.success) return { ok: false, error: rate.error.issues[0]?.message ?? "请输入正确的每日价格" };
    data.dailyRate = rate.data / 100;
  }
  if (Object.keys(data).length === 0) return { ok: false, error: "没有需要更新的笼位信息" };
  try {
    await prisma.cage.update({ where: { id: args.cageId }, data });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新笼位失败，请检查编号是否重复" };
  }
}

export async function updateCageStatus(
  args: { cageId: string; status: "FREE" | "MAINTENANCE" },
  _ctx: Ctx
): Promise<CageActionResult> {
  try {
    const active = await prisma.boarding.findFirst({
      where: { cageId: args.cageId, status: "CHECKED_IN" },
    });
    if (active) return { ok: false, error: "笼位有在住宠物，不能变更状态" };
    await prisma.cage.update({ where: { id: args.cageId }, data: { status: args.status } });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新笼位状态失败" };
  }
}

// ============ 入住登记表单数据 ============

export async function getCheckInFormData(_args: unknown, _ctx: Ctx): Promise<CheckInFormData> {
  const [cages, staff, appointments, settings] = await Promise.all([
    prisma.cage.findMany({
      where: { status: "FREE" },
      orderBy: { code: "asc" },
      select: { id: true, code: true, size: true, dailyRate: true },
    }),
    prisma.staff.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.appointment.findMany({
      where: { kind: "BOARDING", status: "CHECKED_IN" },
      orderBy: { startAt: "asc" },
      include: {
        member: { select: { id: true, name: true } },
        pet: { select: { name: true } },
        cage: { select: { code: true } },
      },
    }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);
  return {
    cages: cages.map((c) => ({
      id: c.id,
      code: c.code,
      size: c.size,
      dailyRateCents: Math.round(Number(c.dailyRate) * 100),
    })),
    staff,
    boardingAppointments: appointments.map((a) => ({
      id: a.id,
      memberId: a.member?.id ?? "",
      memberName: a.member?.name ?? "散客",
      petId: a.petId,
      petName: a.pet?.name ?? null,
      cageId: a.cageId,
      cageCode: a.cage?.code ?? null,
      startAt: a.startAt.toISOString(),
      note: a.note,
    })),
    defaultDepositCents: Math.round(Number(settings?.boardingDefaultDeposit ?? 0) * 100),
  };
}

// 会员及其宠物搜索（入住登记选择）
export async function searchBoardingMembers(
  args: { query: string },
  _ctx: Ctx
): Promise<BoardingMember[]> {
  const q = args?.query.trim();
  if (!q) return [];
  const members = await prisma.member.findMany({
    where: {
      OR: [
        { name: { contains: q } },
        { phone: { contains: q } },
      ],
    },
    take: 6,
    include: { pets: { select: { id: true, name: true, breed: true } } },
  });
  return members.map((m) => ({ id: m.id, name: m.name, phone: m.phone, pets: m.pets }));
}

// ============ 入住登记 ============

const checkInSchema = z.object({
  memberId: z.string().min(1, "请选择会员"),
  petId: z.string().min(1, "请选择宠物"),
  cageId: z.string().min(1, "请选择笼位"),
  staffId: z.string().nullable().optional(),
  appointmentId: z.string().nullable().optional(),
  checkInAt: z.string().min(1),
  expectedCheckOutAt: z.string().min(1),
  dailyRateCents: z.number().int().nonnegative(),
  depositCents: z.number().int().nonnegative(),
  feedingNotes: z.string().max(300).nullable().optional(),
  emergencyContact: z.string().max(100).nullable().optional(),
});

export async function checkInBoarding(
  args: CheckInBoardingInput,
  _ctx: Ctx
): Promise<CheckInBoardingResult> {
  const parsed = checkInSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = parsed.data;
  const checkInAt = new Date(d.checkInAt);
  const expectedCheckOutAt = new Date(d.expectedCheckOutAt);
  if (Number.isNaN(checkInAt.getTime()) || Number.isNaN(expectedCheckOutAt.getTime())) {
    return { ok: false, error: "时间格式不正确" };
  }

  try {
    // 与 POS 结算口径一致：拒绝不存在或已停用的员工 id，避免脏 staffId 落库
    const staffId = d.staffId ?? null;
    if (staffId) {
      const staff = await prisma.staff.findUnique({
        where: { id: staffId },
        select: { id: true, active: true },
      });
      if (!staff || !staff.active) return { ok: false, error: "员工不存在或已停用" };
    }
    const r = await runCheckInBoarding({
      memberId: d.memberId,
      petId: d.petId,
      cageId: d.cageId,
      staffId,
      appointmentId: d.appointmentId ?? undefined,
      checkInAt,
      expectedCheckOutAt,
      dailyRateCents: d.dailyRateCents,
      depositCents: d.depositCents,
      feedingNotes: d.feedingNotes ?? undefined,
      emergencyContact: d.emergencyContact ?? undefined,
    });
    return { ok: true, boardingId: r.boardingId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "入住登记失败" };
  }
}

// ============ 寄养记录 ============

export async function listBoardings(
  args: BoardingListInput | undefined,
  _ctx: Ctx
): Promise<BoardingListResult> {
  const take = args?.take ?? 20;
  const skip = args?.skip ?? 0;
  const orderBy: Prisma.BoardingOrderByWithRelationInput[] = [
    { checkInAt: "desc" },
    { id: "desc" },
  ];

  let locatedPage: number | null = null;
  if (args?.locateBoardingId) {
    const ids = await prisma.boarding.findMany({ orderBy, select: { id: true } });
    const index = ids.findIndex((row) => row.id === args.locateBoardingId);
    locatedPage = index >= 0 ? Math.floor(index / take) + 1 : null;
  }

  const [list, total] = await Promise.all([
    prisma.boarding.findMany({
      orderBy,
      skip,
      take,
      include: {
        member: { select: { name: true, phone: true } },
        pet: { select: { name: true } },
        cage: { select: { code: true } },
        order: { select: { orderNo: true } },
      },
    }),
    prisma.boarding.count(),
  ]);
  const boardings = list.map((b) => ({
    id: b.id,
    boardingNo: b.boardingNo,
    status: b.status,
    memberName: b.member.name,
    memberPhone: b.member.phone,
    petName: b.pet.name,
    cageCode: b.cage.code,
    checkInAt: b.checkInAt.toISOString(),
    expectedCheckOutAt: b.expectedCheckOutAt.toISOString(),
    actualCheckOutAt: b.actualCheckOutAt?.toISOString() ?? null,
    dailyRate: Number(b.dailyRate),
    deposit: Number(b.deposit),
    totalFee: b.totalFee == null ? null : Number(b.totalFee),
    discountAmount: Number(b.discountAmount),
    extraFee: Number(b.extraFee),
    orderId: b.orderId,
    orderNo: b.order?.orderNo ?? null,
    appointmentId: b.appointmentId,
  }));
  return { boardings, total, locatedPage };
}

// ============ 离店结算 ============

export async function getCheckOutData(
  args: { boardingId: string },
  _ctx: Ctx
): Promise<CheckOutDataResult> {
  const b = await prisma.boarding.findUnique({
    where: { id: args.boardingId },
    include: {
      member: { select: { name: true, balance: true } },
      pet: { select: { name: true } },
      cage: { select: { code: true } },
    },
  });
  if (!b) return { ok: false, error: "寄养记录不存在" };
  if (b.status !== "CHECKED_IN") return { ok: false, error: "该记录已离店" };

  return {
    ok: true,
    data: {
      boardingId: b.id,
      boardingNo: b.boardingNo,
      memberId: b.memberId,
      memberName: b.member.name,
      memberBalanceCents: Math.round(Number(b.member.balance) * 100),
      petName: b.pet.name,
      cageCode: b.cage.code,
      checkInAt: b.checkInAt.toISOString(),
      expectedCheckOutAt: b.expectedCheckOutAt.toISOString(),
      dailyRate: Number(b.dailyRate),
      deposit: Number(b.deposit),
      feedingNotes: b.feedingNotes,
      emergencyContact: b.emergencyContact,
    },
  };
}

export async function previewBoardingFee(
  args: PreviewBoardingFeeInput,
  _ctx: Ctx
): Promise<PreviewBoardingFeeResult> {
  const parsed = previewSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = new Date(parsed.data.checkOutAt);
  if (Number.isNaN(d.getTime())) return { ok: false, error: "时间格式不正确" };
  try {
    const data = await runPreviewBoardingFee({
      boardingId: parsed.data.boardingId,
      checkOutAt: d,
      discountCents: parsed.data.discountCents,
      extraFeeCents: parsed.data.extraFeeCents,
      extraLines: parsed.data.extraLines,
    });
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "预览失败" };
  }
}

// 离店合并结算的附加消费行（服务 / 商品 / 套餐购买 / 套餐核销；由后端按 refId 取价）
const extraLineSchema = z.object({
  kind: z.enum(["SERVICE", "PRODUCT", "PACKAGE", "PACKAGE_REDEMPTION"]),
  refId: z.string().min(1),
  quantity: z.number().int().min(1, "数量必须大于 0"),
  skuId: z.string().min(1).optional(),
  // 套餐核销时被核销的套餐内项目类型
  redeemKind: z.enum(["SERVICE", "PRODUCT"]).optional(),
  // 服务类附加项销售员（员工名册 id；null / 不传 = 老板）
  staffId: z.string().nullable().optional(),
});

const previewSchema = z.object({
  boardingId: z.string().min(1),
  checkOutAt: z.string().min(1),
  discountCents: z.number().int().nonnegative().default(0),
  extraFeeCents: z.number().int().nonnegative().default(0),
  extraLines: z.array(extraLineSchema).max(50, "附加消费项过多").optional(),
});

// ============ 离店登记（两段式第一步：关单 + 放笼位 + 生成待结算单） ============

const registerCheckOutSchema = z.object({
  boardingId: z.string().min(1),
  actualCheckOutAt: z.string().min(1),
  discountCents: z.number().int().nonnegative().default(0),
  extraFeeCents: z.number().int().nonnegative().default(0),
});

export async function registerBoardingCheckOut(
  args: RegisterBoardingCheckOutInput,
  _ctx: Ctx
): Promise<RegisterBoardingCheckOutResult> {
  const parsed = registerCheckOutSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = parsed.data;
  const actualCheckOutAt = new Date(d.actualCheckOutAt);
  if (Number.isNaN(actualCheckOutAt.getTime())) {
    return { ok: false, error: "时间格式不正确" };
  }
  try {
    const r = await runRegisterBoardingCheckOut({
      boardingId: d.boardingId,
      actualCheckOutAt,
      discountCents: d.discountCents,
      extraFeeCents: d.extraFeeCents,
    });
    return { ok: true, data: r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "离店登记失败" };
  }
}

// ============ 周占用日历（笼位 × 日期） ============

export async function listWeeklyBoardings(
  args: WeeklyRangeInput | undefined,
  _ctx: Ctx
): Promise<WeeklyBoardingEntry[]> {
  const rangeStart = new Date(args?.rangeStart ?? new Date(Date.now() - 6 * 864e5).toISOString());
  const rangeEnd = new Date(args?.rangeEnd ?? new Date(Date.now() + 864e5).toISOString());
  const cages = await prisma.cage.findMany({
    orderBy: { code: "asc" },
    select: { id: true, code: true, size: true },
  });
  // 与本周有交集的寄养记录（入住 < rangeEnd 且 实际离店/预计离店 > rangeStart）
  const boardings = await prisma.boarding.findMany({
    where: {
      OR: [
        { status: "CHECKED_IN", checkInAt: { lt: rangeEnd } },
        {
          status: "CHECKED_OUT",
          checkInAt: { lt: rangeEnd },
          actualCheckOutAt: { gt: rangeStart },
        },
      ],
    },
    include: {
      member: { select: { name: true } },
      pet: { select: { name: true } },
    },
  });

  const byCage = new Map<string, typeof boardings>();
  for (const b of boardings) {
    const arr = byCage.get(b.cageId) ?? [];
    arr.push(b);
    byCage.set(b.cageId, arr);
  }

  return cages.map((c) => ({
    cage: { id: c.id, code: c.code, size: c.size },
    spans: (byCage.get(c.id) ?? []).map((b) => ({
      boardingId: b.id,
      memberName: b.member.name,
      petName: b.pet.name,
      startAt: b.checkInAt.toISOString(),
      endAt: (b.actualCheckOutAt ?? b.expectedCheckOutAt).toISOString(),
      status: b.status,
    })),
  }));
}