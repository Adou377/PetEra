// 系统设置业务 handler（迁移自 src/app/(app)/settings/actions.ts 服务端函数体）
// 单店单老板形态：所有设置仅一个登录账号使用，不再区分角色 / 权限。
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { Ctx } from "../src/ipc";
import type {
  SettingsData,
  StoreInfoInput,
  UpdateBillingInput,
  UpdateMemberRulesInput,
  StaffView,
  CreateStaffInput,
  UpdateStaffInput,
  ToggleStaffInput,
  ResignStaffInput,
  ReinstateStaffInput,
  StaffResignPreview,
  ResignStaffResult,
  ActionResult,
} from "@/lib/contract/settings";
import {
  generateCommissionPeriod,
  loadCommissionSources,
  loadStaffMeta,
  monthRange,
} from "./commission";
import { computeCommission } from "@/lib/commission";
import { formatLocalDate } from "@/lib/staff";
import {
  getLevelByKey,
  resolveLevels,
  toLevelConfigs,
} from "@/lib/member-level";
import { validateAvatarDataUrl } from "@/lib/avatar";

// ============ 门店信息 / 计费规则 ============

export async function getSettings(_args: unknown, _ctx: Ctx): Promise<SettingsData> {
  const s = await prisma.storeSettings.findUnique({ where: { id: 1 } });
  return {
    store: {
      storeName: s?.storeName ?? "",
      phone: s?.phone ?? null,
    },
    billing: {
      boardingDefaultDeposit: Number(s?.boardingDefaultDeposit ?? 0),
      boardingSmallDailyRate: Number(s?.boardingSmallDailyRate ?? 0),
      boardingMediumDailyRate: Number(s?.boardingMediumDailyRate ?? 0),
      boardingLargeDailyRate: Number(s?.boardingLargeDailyRate ?? 0),
    },
    member: {
      memberValidMonths: s?.memberValidMonths ?? 12,
      suspendBenefitOnZeroBalance: s?.suspendBenefitOnZeroBalance ?? true,
      requireFullBalancePay: s?.requireFullBalancePay ?? false,
      renewRequireLevelThreshold: s?.renewRequireLevelThreshold ?? false,
      memberExpiryReminderDays: s?.memberExpiryReminderDays ?? 30,
      refundPrincipalOnly: s?.refundPrincipalOnly ?? true,
      refundDeductUsedDiscount: s?.refundDeductUsedDiscount ?? false,
      refundFeeRate: Number(s?.refundFeeRate ?? 0),
      levels: toLevelConfigs(resolveLevels(s?.memberLevelConfig)),
    },
  };
}

const storeSchema = z.object({
  storeName: z.string().min(1, "门店名称必填").max(50),
  phone: z.string().max(30).optional().nullable(),
  accountProfile: z
    .object({
      name: z.string().trim().min(1, "昵称必填").max(30, "昵称不超过 30 个字"),
      avatarDataUrl: z.string().nullable(),
    })
    .optional(),
});

export async function updateStoreInfo(args: StoreInfoInput, ctx: Ctx): Promise<ActionResult> {
  const parsed = storeSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const avatar = validateAvatarDataUrl(parsed.data.accountProfile?.avatarDataUrl);
  if (!avatar.ok) return { ok: false, error: avatar.error };
  if (parsed.data.accountProfile && !ctx.userId) {
    return { ok: false, error: "未登录或会话已过期" };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.storeSettings.upsert({
        where: { id: 1 },
        update: {
          storeName: parsed.data.storeName,
          phone: parsed.data.phone ?? undefined,
        },
        create: {
          id: 1,
          storeName: parsed.data.storeName,
          phone: parsed.data.phone ?? undefined,
        },
      });
      if (parsed.data.accountProfile) {
        await tx.user.update({
          where: { id: ctx.userId! },
          data: {
            name: parsed.data.accountProfile.name,
            image: avatar.dataUrl,
          },
        });
      }
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "保存失败，请重试" };
  }
}

const rateSchema = z.number().min(0, "预设日价不能为负").max(100000, "预设日价不能超过 100000 元");

const billingSchema = z.object({
  boardingDefaultDeposit: z.number().min(0).max(100000).optional(),
  boardingSmallDailyRate: rateSchema.optional(),
  boardingMediumDailyRate: rateSchema.optional(),
  boardingLargeDailyRate: rateSchema.optional(),
});

export async function updateBillingRules(args: UpdateBillingInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = billingSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const data: Prisma.StoreSettingsUpdateInput = {};
  for (const key of [
    "boardingDefaultDeposit",
    "boardingSmallDailyRate",
    "boardingMediumDailyRate",
    "boardingLargeDailyRate",
  ] as const) {
    const value = parsed.data[key];
    if (value !== undefined) data[key] = Math.round(value * 100) / 100;
  }
  if (Object.keys(data).length === 0) {
    return { ok: false, error: "没有需要更新的计费参数" };
  }
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      storeName: "宠物店",
      ...data,
    } as Prisma.StoreSettingsCreateInput,
  });
  return { ok: true };
}

// ============ 会员体系规则（储值即会员） ============

const levelConfigSchema = z.object({
  // key 由前端创建时生成，创建后不可修改；内置 NORMAL/SILVER/GOLD/PLATINUM/BLACK_GOLD（历史 DIAMOND 已迁移重命名）
  key: z
    .string()
    .trim()
    .min(1, "等级标识必填")
    .max(40, "等级标识最长 40 字符")
    .regex(/^[A-Za-z0-9_-]+$/, "等级标识只能包含字母、数字、下划线或短横线"),
  label: z.string().trim().min(1, "等级名称必填").max(20, "等级名称最长 20 字"),
  // 金额统一为分（整数）
  rechargeThreshold: z.number().int("充值门槛需为整数（分）").min(0).max(1000000000),
  renewThreshold: z.number().int("保级门槛需为整数（分）").min(0).max(1000000000),
  serviceDiscount: z.number().gt(0, "服务折扣率需大于 0").max(1, "折扣率不能大于 1"),
  productDiscount: z.number().gt(0, "商品折扣率需大于 0").max(1, "折扣率不能大于 1"),
  boardingDiscount: z.number().gt(0, "寄养折扣率需大于 0").max(1, "折扣率不能大于 1"),
});

// 等级数量不限（至少 1 个），按充值门槛升序严格递增；key / 名称不可重复
const levelsSchema = z
  .array(levelConfigSchema)
  .min(1, "至少保留 1 个会员等级")
  .max(50, "会员等级最多 50 个")
  .superRefine((arr, ctx) => {
    const keys = arr.map((level) => level.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", message: "等级标识不能重复" });
    }
    const labels = arr.map((level) => level.label.trim());
    if (new Set(labels).size !== labels.length) {
      ctx.addIssue({ code: "custom", message: "会员等级名称不能重复" });
    }

    const ordered = [...arr].sort(
      (a, b) => a.rechargeThreshold - b.rechargeThreshold
    );
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i]!;
      if (i === 0 && current.rechargeThreshold !== 0) {
        ctx.addIssue({
          code: "custom",
          path: [arr.indexOf(current), "rechargeThreshold"],
          message: "基础等级的充值门槛必须为 0",
        });
      }
      if (i > 0) {
        const prev = ordered[i - 1]!;
        if (current.rechargeThreshold <= prev.rechargeThreshold) {
          ctx.addIssue({
            code: "custom",
            path: [arr.indexOf(current), "rechargeThreshold"],
            message: `${current.label} 的充值门槛必须高于 ${prev.label}`,
          });
        }
      }
    }
  });

const memberRulesSchema = z.object({
  memberValidMonths: z.number().int().min(1).max(60).optional(),
  suspendBenefitOnZeroBalance: z.boolean().optional(),
  requireFullBalancePay: z.boolean().optional(),
  renewRequireLevelThreshold: z.boolean().optional(),
  memberExpiryReminderDays: z.number().int().min(1).max(180).optional(),
  refundPrincipalOnly: z.boolean().optional(),
  refundDeductUsedDiscount: z.boolean().optional(),
  refundFeeRate: z.number().min(0).max(0.2).optional(),
  levels: levelsSchema.optional(),
});

export async function updateMemberRules(
  args: UpdateMemberRulesInput,
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = memberRulesSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const { levels, ...rules } = parsed.data;
  const data: Prisma.StoreSettingsUpdateInput = {};
  if (rules.memberValidMonths !== undefined) data.memberValidMonths = rules.memberValidMonths;
  if (rules.suspendBenefitOnZeroBalance !== undefined)
    data.suspendBenefitOnZeroBalance = rules.suspendBenefitOnZeroBalance;
  if (rules.requireFullBalancePay !== undefined)
    data.requireFullBalancePay = rules.requireFullBalancePay;
  if (rules.renewRequireLevelThreshold !== undefined)
    data.renewRequireLevelThreshold = rules.renewRequireLevelThreshold;
  if (rules.memberExpiryReminderDays !== undefined)
    data.memberExpiryReminderDays = rules.memberExpiryReminderDays;
  if (rules.refundPrincipalOnly !== undefined)
    data.refundPrincipalOnly = rules.refundPrincipalOnly;
  if (rules.refundDeductUsedDiscount !== undefined)
    data.refundDeductUsedDiscount = rules.refundDeductUsedDiscount;
  if (rules.refundFeeRate !== undefined) data.refundFeeRate = rules.refundFeeRate;
  if (levels) {
    // 删除仍被会员占用的等级：阻止保存并提示占用人数，避免产生悬空等级
    const existing = await prisma.storeSettings.findUnique({ where: { id: 1 } });
    const existingLevels = resolveLevels(existing?.memberLevelConfig);
    const removed = existingLevels.filter(
      (level) => !levels.some((next) => next.key === level.key)
    );
    if (removed.length > 0) {
      const counts = await prisma.member.groupBy({
        by: ["memberLevel"],
        where: { memberLevel: { in: removed.map((level) => level.key) } },
        _count: { _all: true },
      });
      const occupied = counts.filter((row) => row._count._all > 0);
      if (occupied.length > 0) {
        const detail = occupied
          .map(
            (row) =>
              `${getLevelByKey(row.memberLevel, existingLevels).label} ${row._count._all} 人`
          )
          .join("、");
        return {
          ok: false,
          error: `以下等级仍有会员占用，无法删除：${detail}。请先将这些会员迁移到其他等级后再删除`,
        };
      }
    }
    // 按充值门槛升序落库，读取端 resolveLevels 会再次排序与兜底
    data.memberLevelConfig = [...levels].sort(
      (a, b) => a.rechargeThreshold - b.rechargeThreshold
    );
  }
  if (Object.keys(data).length === 0) {
    return { ok: false, error: "没有需要更新的会员规则" };
  }
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      storeName: "宠物店",
      ...data,
    } as Prisma.StoreSettingsCreateInput,
  });
  return { ok: true };
}


// ============ 员工名册（非登录账号） ============

type StaffRecord = {
  id: string;
  name: string;
  phone: string | null;
  position: string | null;
  hireDate: Date | null;
  baseSalary: unknown;
  active: boolean;
  leaveDate: Date | null;
  leaveReason: string | null;
  leaveNote: string | null;
  note: string | null;
  createdAt: Date;
};

/**
 * 日期字段统一输出本地自然日 yyyy-MM-dd。
 * 不能用 toISOString()：本地零点转 UTC 会退一天（如 12-28 00:00 → 12-27T16:00Z），
 * 界面按 slice(0,10) 取值就会显示错日期。
 */
function toDateOnly(d: Date | null): string | null {
  return formatLocalDate(d);
}

function toStaffView(s: StaffRecord): StaffView {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    position: s.position,
    hireDate: toDateOnly(s.hireDate),
    baseSalary: Number(s.baseSalary),
    active: s.active,
    leaveDate: toDateOnly(s.leaveDate),
    leaveReason: s.leaveReason,
    leaveNote: s.leaveNote,
    note: s.note,
    createdAt: s.createdAt.toISOString(),
  };
}

/** 列表排序口径：在职 → 已停用 → 已离职；同组内按建档先后 */
function staffRank(s: StaffView): number {
  if (s.leaveDate) return 2;
  return s.active ? 0 : 1;
}

export async function listStaff(_args: unknown, _ctx: Ctx): Promise<StaffView[]> {
  const staff = await prisma.staff.findMany({
    orderBy: [{ createdAt: "asc" }],
  });
  return staff
    .map(toStaffView)
    .sort((a, b) => {
      const d = staffRank(a) - staffRank(b);
      if (d !== 0) return d;
      return a.createdAt.localeCompare(b.createdAt);
    });
}

const staffSchema = z.object({
  name: z.string().trim().min(1, "姓名必填").max(30, "姓名最长 30 字"),
  phone: z.string().trim().max(30).nullable().optional(),
  position: z.string().trim().max(30).nullable().optional(),
  hireDate: z.string().nullable().optional(),
  baseSalary: z.number().min(0, "底薪不能为负").max(1000000, "底薪过大").optional(),
  note: z.string().max(200).nullable().optional(),
  active: z.boolean().optional(),
});

function parseHireDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === "") return null;
  const d = new Date(`${value.trim()}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function createStaff(args: CreateStaffInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = staffSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const hireDate = parseHireDate(parsed.data.hireDate);
  if (hireDate === undefined) return { ok: false, error: "入职日期格式不正确" };
  try {
    await prisma.staff.create({
      data: {
        name: parsed.data.name,
        phone: parsed.data.phone || null,
        position: parsed.data.position || null,
        hireDate: hireDate ?? null,
        baseSalary: parsed.data.baseSalary ?? 0,
        note: parsed.data.note || null,
        active: parsed.data.active ?? true,
      },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "新增员工失败，请重试" };
  }
}

export async function updateStaff(args: UpdateStaffInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().min(1) }).and(staffSchema).safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const { id, ...rest } = parsed.data;
  const hireDate = parseHireDate(rest.hireDate);
  if (hireDate === undefined) return { ok: false, error: "入职日期格式不正确" };
  try {
    await prisma.staff.update({
      where: { id },
      data: {
        name: rest.name,
        phone: rest.phone || null,
        position: rest.position || null,
        hireDate: hireDate ?? null,
        ...(rest.baseSalary !== undefined ? { baseSalary: rest.baseSalary } : {}),
        note: rest.note || null,
        ...(rest.active !== undefined ? { active: rest.active } : {}),
      },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "保存员工失败，请重试" };
  }
}

export async function toggleStaffActive(args: ToggleStaffInput, _ctx: Ctx): Promise<ActionResult> {
  try {
    await prisma.staff.update({
      where: { id: args.id },
      data: { active: args.active },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新员工状态失败" };
  }
}

// ============ 办理离职 ============

const resignSchema = z.object({
  id: z.string().min(1, "请选择员工"),
  leaveDate: z.string().min(1, "请选择离职日期"),
  leaveReason: z.string().trim().max(30, "离职原因过长").nullable().optional(),
  leaveNote: z.string().trim().max(200, "备注过长").nullable().optional(),
});

/** 解析本地自然日（yyyy-MM-dd → 本地零点） */
function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function todayStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** 离职月结算单里未发放（草稿 / 已锁定）的张数与金额 */
async function loadUnpaidPeriods(staffId: string): Promise<{ count: number; amount: number }> {
  const rows = await prisma.commissionPeriod.findMany({
    where: { staffId, status: { in: ["DRAFT", "CONFIRMED"] } },
    select: { commission: true },
  });
  return {
    count: rows.length,
    amount: rows.reduce((sum, r) => sum + Number(r.commission), 0),
  };
}

/**
 * 办理离职：记录离职日期与原因，并停止该员工被指派（开单 / 预约 / 寄养）。
 * 历史订单、提成明细不受影响；离职月的提成自动生成草稿结算单，
 * 便于老板核对后发放（已存在同月结算单则幂等复用）。
 */
export async function resignStaff(
  args: ResignStaffInput,
  _ctx: Ctx
): Promise<ResignStaffResult> {
  const parsed = resignSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const { id } = parsed.data;

  const staff = await prisma.staff.findUnique({ where: { id } });
  if (!staff) return { ok: false, error: "员工不存在" };
  if (staff.leaveDate) return { ok: false, error: "该员工已办理离职" };

  const leaveDate = parseLocalDate(parsed.data.leaveDate);
  if (!leaveDate) return { ok: false, error: "离职日期格式不正确" };
  if (leaveDate.getTime() > todayStart().getTime()) {
    return { ok: false, error: "离职日期不能晚于今天" };
  }
  if (staff.hireDate) {
    const hire = new Date(
      staff.hireDate.getFullYear(),
      staff.hireDate.getMonth(),
      staff.hireDate.getDate()
    );
    if (leaveDate.getTime() < hire.getTime()) {
      return { ok: false, error: "离职日期不能早于入职日期" };
    }
  }

  try {
    await prisma.staff.update({
      where: { id },
      data: {
        active: false,
        leaveDate,
        leaveReason: parsed.data.leaveReason || null,
        leaveNote: parsed.data.leaveNote || null,
      },
    });
  } catch {
    return { ok: false, error: "办理离职失败，请重试" };
  }

  // 离职月提成结算单（草稿）：有提成才生成，避免留下空单
  const period = `${leaveDate.getFullYear()}-${String(leaveDate.getMonth() + 1).padStart(2, "0")}`;
  let periodId: string | null = null;
  let periodCommission = 0;
  let periodReused = false;
  try {
    const { start, end } = monthRange(period);
    const sources = await loadCommissionSources(start, end);
    const computed = computeCommission(sources, await loadStaffMeta());
    const mine = computed.details.filter((d) => d.staffId === id);
    periodCommission = mine.reduce((sum, d) => sum + d.commission, 0);
    if (periodCommission > 0) {
      const generated = await generateCommissionPeriod(
        {
          staffId: id,
          period,
          note: `离职结算（离职日期 ${toDateOnly(leaveDate)}）`,
        },
        _ctx
      );
      if (generated.ok && generated.id) {
        periodId = generated.id;
        periodReused = generated.reused === true;
        const record = await prisma.commissionPeriod.findUnique({
          where: { id: generated.id },
          select: { commission: true },
        });
        if (record) periodCommission = Number(record.commission);
      }
    }
  } catch {
    // 结算单生成失败不影响离职本身（老板仍可手动在「员工提成」页生成）
    periodId = null;
  }

  const unpaid = await loadUnpaidPeriods(id);
  return {
    ok: true,
    period,
    periodId,
    periodCommission,
    periodReused,
    unpaidPeriods: unpaid.count,
    unpaidCommission: unpaid.amount,
  };
}

/** 撤销离职：恢复在职并清空离职信息 */
export async function reinstateStaff(
  args: ReinstateStaffInput,
  _ctx: Ctx
): Promise<ActionResult> {
  const id = z.string().min(1, "请选择员工").safeParse(args?.id);
  if (!id.success) return { ok: false, error: id.error.issues[0]?.message };

  const staff = await prisma.staff.findUnique({ where: { id: id.data } });
  if (!staff) return { ok: false, error: "员工不存在" };
  if (!staff.leaveDate) return { ok: false, error: "该员工未办理离职" };

  try {
    await prisma.staff.update({
      where: { id: id.data },
      data: { active: true, leaveDate: null, leaveReason: null, leaveNote: null },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "撤销离职失败，请重试" };
  }
}

/**
 * 离职预检：办理前告知还有哪些未了结事项（不阻断，仅提示）。
 * - 未发放提成结算单：离职后仍可发放，但先结清更稳妥
 * - 在住寄养 / 未完成预约：离职后不能再指派，需提前改派
 */
export async function getStaffResignPreview(
  args: { id: string },
  _ctx: Ctx
): Promise<StaffResignPreview> {
  const id = typeof args?.id === "string" ? args.id : "";
  const [unpaid, activeBoardings, openAppointments] = await Promise.all([
    loadUnpaidPeriods(id),
    prisma.boarding.count({ where: { staffId: id, status: "CHECKED_IN" } }),
    prisma.appointment.count({
      where: {
        staffId: id,
        status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN"] },
        endAt: { gte: new Date() },
      },
    }),
  ]);
  return {
    staffId: id,
    unpaidPeriods: unpaid.count,
    unpaidCommission: unpaid.amount,
    activeBoardings,
    openAppointments,
  };
}
