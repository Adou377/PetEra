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
  UpdatePrefsInput,
  UpdateMemberRulesInput,
  StaffView,
  CreateStaffInput,
  UpdateStaffInput,
  ToggleStaffInput,
  ActionResult,
} from "@/lib/contract/settings";
import {
  getLevelByKey,
  resolveLevels,
  toLevelConfigs,
} from "@/lib/member-level";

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
    prefs: {
      reminderEnabled: s?.reminderEnabled ?? true,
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
});

export async function updateStoreInfo(args: StoreInfoInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = storeSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  await prisma.storeSettings.upsert({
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
  return { ok: true };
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

// ============ 运营偏好（智能提醒总开关等） ============

const prefsSchema = z.object({
  reminderEnabled: z.boolean().optional(),
});

export async function updatePrefs(
  args: UpdatePrefsInput,
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = prefsSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const data: { reminderEnabled?: boolean } = {};
  if (parsed.data.reminderEnabled !== undefined)
    data.reminderEnabled = parsed.data.reminderEnabled;
  if (Object.keys(data).length === 0)
    return { ok: false, error: "没有需要更新的偏好" };
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      storeName: "宠物店",
      ...data,
    },
  });
  return { ok: true };
}

// ============ 会员体系规则（储值即会员） ============

const levelConfigSchema = z.object({
  // key 由前端创建时生成，创建后不可修改；兼容历史 NORMAL/SILVER/GOLD/DIAMOND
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
  note: string | null;
  createdAt: Date;
};

function toStaffView(s: StaffRecord): StaffView {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    position: s.position,
    hireDate: s.hireDate ? s.hireDate.toISOString() : null,
    baseSalary: Number(s.baseSalary),
    active: s.active,
    note: s.note,
    createdAt: s.createdAt.toISOString(),
  };
}

export async function listStaff(_args: unknown, _ctx: Ctx): Promise<StaffView[]> {
  const staff = await prisma.staff.findMany({
    orderBy: [{ active: "desc" }, { createdAt: "asc" }],
  });
  return staff.map(toStaffView);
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
